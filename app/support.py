"""☕ 후원하기 페이지 (/support).

사업자 등록 없이 개인이 무료로 받을 수 있는 송금 링크로 연결만 해요.
돈은 우리 서버를 거치지 않고, 카카오페이·Ko-fi(·토스) 화면에서 바로 오가요.
링크는 Render → Environment 에 붙여 넣으면 바로 켜져요 (docs/support-guide.md).
"""

import re
from dataclasses import dataclass

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from app.config import Settings, get_settings
from app.i18n import dictionary, request_lang


@dataclass(frozen=True)
class Tier:
    key: str
    emoji: str
    name: str
    price: int  # 원
    note: str


TIERS = [
    Tier("americano", "☕", "아메리카노 한 잔", 3000, "오늘 하루 코딩할 힘이 나요"),
    Tier("latte", "🥐", "라떼와 크루아상", 6000, "새 여행지 하나를 지도에 더할게요"),
    Tier("lunch", "🍱", "든든한 점심 한 끼", 10000, "서버가 잠들지 않게 한 달 지켜 줘요"),
    Tier("trip", "🧳", "함께 떠나는 여행", 30000, "새 모드와 캐릭터를 만드는 데 써요"),
]
DEFAULT_TIER = "americano"


@dataclass(frozen=True)
class Method:
    key: str
    label: str
    hint: str
    url: str  # 금액 없이 여는 주소
    amount_in_url: bool  # True면 주소 끝에 /금액 을 붙여 금액이 미리 채워져요


def _https(value: str, host_pattern: str) -> str:
    """붙여 넣은 값을 https 주소로 다듬어요. 엉뚱한 사이트 주소면 빈 값."""
    value = value.strip().rstrip("/")
    if not value:
        return ""
    if not value.startswith(("http://", "https://")):
        value = "https://" + value
    value = "https://" + value.split("://", 1)[1]
    host = value[len("https://") :].split("/", 1)[0].lower()
    return value if re.fullmatch(host_pattern, host) else ""


def toss_url(raw: str) -> str:
    """토스아이디: 'toss.me/아이디' 링크나 아이디만 넣어도 돼요."""
    raw = raw.strip()
    if raw and "/" not in raw and "." not in raw:  # 아이디만 넣은 경우
        raw = "toss.me/" + raw
    url = _https(raw, r"(www\.)?toss\.me")
    if not url:
        return ""
    # toss.me/아이디 까지만 남겨요 (금액은 버튼마다 붙여요)
    parts = url.split("/")
    return "/".join(parts[:4]) if len(parts) >= 4 else ""


def kakaopay_url(raw: str) -> str:
    """카카오페이 송금코드 링크 (qr.kakaopay.com/...)."""
    return _https(raw, r"qr\.kakaopay\.com")


def kofi_url(raw: str) -> str:
    """Ko-fi 페이지 (ko-fi.com/이름). 이름만 넣어도 돼요."""
    raw = raw.strip()
    if raw and "/" not in raw and "." not in raw:
        raw = "ko-fi.com/" + raw
    return _https(raw, r"(www\.)?ko-fi\.com")


def methods(settings: Settings) -> list[Method]:
    """환경 변수에 링크가 들어 있는 송금 방법만 보여 줘요."""
    found = []
    if url := kakaopay_url(settings.support_kakaopay):
        hint = "누르면 금액이 복사돼요 · 붙여 넣어 보내기"
        found.append(Method("kakaopay", "카카오페이로 보내기", hint, url, False))
    if url := toss_url(
        settings.support_toss
    ):  # 토스아이디는 신규 가입이 끝났어요. 이미 있는 사람만
        found.append(Method("toss", "토스로 보내기", "금액이 미리 채워져요", url, True))
    if url := kofi_url(settings.support_kofi):
        found.append(Method("kofi", "Ko-fi로 보내기", "해외 카드 · PayPal", url, False))
    return found


router = APIRouter()


def _templates(request: Request):
    from app.main import templates  # 순환 import를 피해요

    return templates


def support_context(in_sheet: bool = False) -> dict:
    """후원 내용에 필요한 값들. /support 페이지와 앱 안 후원 시트가 같이 써요."""
    settings = get_settings()
    return {
        "tiers": TIERS,
        "default_tier": DEFAULT_TIER,
        "methods": methods(settings),
        "message": settings.support_message.strip(),
        "contact_email": settings.contact_email,
        "in_sheet": in_sheet,
    }


@router.get("/support", response_class=HTMLResponse)
def support_page(request: Request):
    lang = request_lang(request)
    context = {**support_context(), "lang": lang, "i18n": dictionary(lang)}
    return _templates(request).TemplateResponse(request, "support.html", context)
