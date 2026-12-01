"""카카오·구글 간편 로그인과 회원별 기록 저장.

흐름: /auth/kakao/login → 카카오 로그인 화면 → /auth/kakao/callback → 회원 찾기/만들기
     → 로그인 쿠키(세션)에 회원 번호 저장 → 첫 화면으로 돌아가기
"""

import json
import logging
import re
from functools import lru_cache
from typing import Annotated, Any

from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import User, delete_user, get_db, is_persistent, load_state, save_state, upsert_user

router = APIRouter()
log = logging.getLogger("pomotrip.auth")

# 가장 최근 로그인 시도 결과 (서버 전체에서 하나). /api/me 로 볼 수 있어서
# 로그인이 안 될 때 '서버에서 실패했는지' 아니면 '성공했는데 쿠키가 안 남았는지' 가를 수 있어요.
# 개인정보는 넣지 않아요 (로그인 방식, 결과, 이유 코드, 시각만).
last_login: dict[str, str] = {}


def _remember(provider: str, result: str, why: str = "") -> None:
    from datetime import datetime, timezone

    last_login.clear()
    last_login.update(
        provider=provider,
        result=result,
        why=why,
        at=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
    )
MAX_STATE_BYTES = 1_000_000  # 회원 한 명의 저장 상태는 1MB까지


@lru_cache
def get_oauth() -> OAuth:
    settings = get_settings()
    oauth = OAuth()
    if settings.kakao_client_id:
        oauth.register(
            "kakao",
            client_id=settings.kakao_client_id,
            client_secret=settings.kakao_client_secret or None,
            authorize_url="https://kauth.kakao.com/oauth/authorize",
            access_token_url="https://kauth.kakao.com/oauth/token",
            api_base_url="https://kapi.kakao.com/",
            client_kwargs={
                "token_endpoint_auth_method": (
                    "client_secret_post" if settings.kakao_client_secret else "none"
                )
            },
        )
    if settings.google_client_id and settings.google_client_secret:
        oauth.register(
            "google",
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
            client_kwargs={"scope": "openid profile"},
        )
    return oauth


def _client(oauth: OAuth, provider: str):
    client = oauth.create_client(provider) if provider in ("kakao", "google") else None
    if client is None:
        raise HTTPException(status_code=404, detail="지원하지 않는 로그인이에요.")
    return client


@router.get("/auth/{provider}/login")
async def login(provider: str, request: Request, oauth: Annotated[OAuth, Depends(get_oauth)]):
    client = _client(oauth, provider)
    redirect_uri = str(request.url_for("auth_callback", provider=provider))
    return await client.authorize_redirect(request, redirect_uri)


@router.get("/auth/{provider}/callback", name="auth_callback")
async def callback(
    provider: str,
    request: Request,
    oauth: Annotated[OAuth, Depends(get_oauth)],
    db: Annotated[Session, Depends(get_db)],
):
    client = _client(oauth, provider)
    try:
        token = await client.authorize_access_token(request)
        provider_user_id, nickname = await _fetch_profile(provider, client, token)
        user = upsert_user(db, provider, provider_user_id, nickname)
    except Exception as exc:  # noqa: BLE001 - 어떤 이유든 사용자에게는 '실패'와 이유 코드를 보여 줘요
        reason = _fail_reason(exc)
        # Render 대시보드 → Logs 에서 'login failed' 로 찾으면 자세한 이유가 보여요
        log.warning("login failed provider=%s reason=%s detail=%r", provider, reason, exc)
        _remember(provider, "fail", reason)
        return RedirectResponse(f"/?login=fail&why={reason}", status_code=303)
    request.session["uid"] = user.id
    _remember(provider, "ok")
    return RedirectResponse("/?login=1", status_code=303)


def _fail_reason(exc: Exception) -> str:
    """로그인 실패 이유를 짧은 영어 코드로 (주소창에 붙여 보여 줘요).

    예: mismatching_state (로그인 시작한 곳과 돌아온 곳의 쿠키가 다름),
    invalid_client (Client Secret 문제), invalid_grant (Redirect URI·인가 코드 문제),
    access_denied (사용자가 동의 화면에서 취소), db (데이터베이스 저장 실패)
    """
    if isinstance(exc, OAuthError):
        code = exc.error or "oauth"
    elif exc.__class__.__module__.startswith("sqlalchemy"):
        code = "db"
    else:
        code = exc.__class__.__name__
    return re.sub(r"[^A-Za-z0-9_.-]", "", code)[:40] or "unknown"


async def _fetch_profile(provider: str, client: Any, token: dict[str, Any]) -> tuple[str, str]:
    if provider == "google":
        info = token.get("userinfo") or await client.userinfo(token=token)
        return str(info["sub"]), info.get("name") or info.get("given_name") or ""
    response = await client.get("v2/user/me", token=token)
    data = response.json()
    profile = data.get("kakao_account", {}).get("profile", {})
    nickname = profile.get("nickname") or data.get("properties", {}).get("nickname") or ""
    return str(data["id"]), nickname


@router.post("/auth/logout")
def logout(request: Request):
    request.session.clear()
    return {"ok": True}


def get_current_user(request: Request, db: Annotated[Session, Depends(get_db)]) -> User | None:
    uid = request.session.get("uid")
    if not uid:
        return None
    user = db.get(User, uid)
    if user is None:
        # 쿠키에는 로그인 기록이 있는데 데이터베이스에 그 사람이 없어요
        # (데이터베이스가 초기화됐거나 계정을 지웠을 때). 쿠키를 비워요.
        request.session.pop("uid", None)
    return user


@router.get("/api/me")
def me(
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
):
    providers = get_settings().login_providers()
    persistent = is_persistent()
    if user is None:
        return {
            "user": None,
            "providers": providers,
            "state": None,
            "rev": 0,
            "persistent": persistent,
            "last_login": last_login or None,
        }
    state, rev = load_state(db, user.id)
    return {
        "user": {"nickname": user.nickname, "provider": user.provider},
        "providers": providers,
        "state": state,
        "rev": rev,
        "persistent": persistent,
    }


@router.delete("/api/me")
def delete_me(
    request: Request,
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
):
    """회원 탈퇴. 계정과 저장된 기록을 바로 지우고 로그아웃해요."""
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요해요.")
    delete_user(db, user.id)
    request.session.clear()
    return {"ok": True}


@router.put("/api/me/state")
def put_state(
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    data: Annotated[dict[str, Any], Body(embed=True)],
):
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요해요.")
    if len(json.dumps(data, ensure_ascii=False).encode()) > MAX_STATE_BYTES:
        raise HTTPException(status_code=413, detail="저장할 내용이 너무 커요.")
    return {"rev": save_state(db, user.id, data)}
