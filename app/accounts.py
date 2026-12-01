"""아이디·비밀번호로 하는 간단한 회원가입과 로그인.

- 회원가입: 아이디, 비밀번호, 이름, 성별, 나이대, 직업
- 비밀번호는 그대로 저장하지 않고 scrypt(파이썬 기본 기능)로 바꾼 값만 저장해요.
- 같은 아이디로 비밀번호를 계속 틀리면 잠깐(5분) 막아요.
"""

import base64
import hashlib
import hmac
import re
import secrets
import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import LocalAccount, User, get_db

router = APIRouter()

# 화면의 고르기 칸에 보이는 선택지 (여기만 바꾸면 화면도 같이 바뀌어요)
GENDERS = ["여성", "남성", "선택 안 함"]
AGE_GROUPS = ["10대", "20대", "30대", "40대", "50대", "60대 이상"]
TAKEN = "이미 있는 아이디예요. 다른 아이디를 써 주세요."
JOBS = ["학생", "직장인", "자영업", "프리랜서", "주부", "구직 중", "기타"]

USERNAME_RE = re.compile(r"[a-z0-9_]{4,20}")
PASSWORD_MIN = 8
NAME_MAX = 20

# 비밀번호 틀림 기록: 아이디 → (틀린 횟수, 처음 틀린 시각)
MAX_FAILS = 5
LOCK_SECONDS = 5 * 60
_fails: dict[str, tuple[int, float]] = {}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    b64 = base64.b64encode
    return f"scrypt$16384$8$1${b64(salt).decode()}${b64(digest).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, n, r, p, salt, digest = stored.split("$")
        if algo != "scrypt":
            return False
        expected = base64.b64decode(digest)
        actual = hashlib.scrypt(
            password.encode(),
            salt=base64.b64decode(salt),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(expected),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


class SignUp(BaseModel):
    username: str
    password: str
    name: str
    gender: str
    age_group: str
    job: str


class SignIn(BaseModel):
    username: str
    password: str


def _bad(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def _check_signup(form: SignUp) -> SignUp:
    username = form.username.strip().lower()
    name = form.name.strip()
    if not USERNAME_RE.fullmatch(username):
        raise _bad("아이디는 영어 소문자·숫자·밑줄(_)로 4~20자로 만들어 주세요.")
    if len(form.password) < PASSWORD_MIN:
        raise _bad(f"비밀번호는 {PASSWORD_MIN}자 이상으로 만들어 주세요.")
    if len(form.password) > 100:
        raise _bad("비밀번호가 너무 길어요 (100자까지).")
    if not name or len(name) > NAME_MAX:
        raise _bad(f"이름을 1~{NAME_MAX}자로 적어 주세요.")
    if form.gender not in GENDERS:
        raise _bad("성별을 골라 주세요.")
    if form.age_group not in AGE_GROUPS:
        raise _bad("나이대를 골라 주세요.")
    if form.job not in JOBS:
        raise _bad("직업을 골라 주세요.")
    return form.model_copy(update={"username": username, "name": name})


@router.get("/api/signup-options")
def signup_options():
    return {
        "genders": GENDERS,
        "age_groups": AGE_GROUPS,
        "jobs": JOBS,
        "password_min": PASSWORD_MIN,
    }


@router.post("/auth/signup")
def signup(form: SignUp, request: Request, db: Annotated[Session, Depends(get_db)]):
    form = _check_signup(form)
    if db.scalar(select(LocalAccount).where(LocalAccount.username == form.username)):
        raise HTTPException(
            status_code=409, detail="이미 있는 아이디예요. 다른 아이디를 써 주세요."
        )
    user = User(provider="local", provider_user_id=form.username, nickname=form.name)
    db.add(user)
    try:
        db.flush()
        db.add(
            LocalAccount(
                user_id=user.id,
                username=form.username,
                password_hash=hash_password(form.password),
                name=form.name,
                gender=form.gender,
                age_group=form.age_group,
                job=form.job,
            )
        )
        db.commit()
    except IntegrityError as exc:  # 거의 동시에 같은 아이디로 가입한 경우
        db.rollback()
        raise HTTPException(
            status_code=409, detail="이미 있는 아이디예요. 다른 아이디를 써 주세요."
        ) from exc
    request.session["uid"] = user.id
    return {"ok": True, "nickname": form.name}


@router.post("/auth/signin")
def signin(form: SignIn, request: Request, db: Annotated[Session, Depends(get_db)]):
    username = form.username.strip().lower()
    count, since = _fails.get(username, (0, 0.0))
    if count >= MAX_FAILS and time.monotonic() - since < LOCK_SECONDS:
        raise HTTPException(
            status_code=429, detail="비밀번호를 여러 번 틀렸어요. 5분 뒤에 다시 해 주세요."
        )
    account = db.scalar(select(LocalAccount).where(LocalAccount.username == username))
    if account is None or not verify_password(form.password, account.password_hash):
        if count >= MAX_FAILS:  # 잠금 시간이 지났으면 처음부터 다시 세요
            count = 0
        _fails[username] = (count + 1, since if count else time.monotonic())
        if len(_fails) > 10_000:
            _fails.clear()
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호가 맞지 않아요.")
    _fails.pop(username, None)
    request.session["uid"] = account.user_id
    return {"ok": True, "nickname": account.name}
