"""여러 나라 말 지원 (지금은 한국어 + 영어).

원칙: 코드에는 한국어 문장을 그대로 쓰고, 영어 번역은 app/i18n/en.json 한 파일에 모아요.
  - 키: 화면에 쓰인 한국어 문장 그대로 ("집중 시작")
  - 값: 영어 번역 ("Start focus")
  - {name} 같은 칸은 그대로 두면 나중에 값이 들어가요.
번역이 없는 문장은 한국어로 그대로 보여요 (tests/test_i18n.py 가 빠진 번역을 찾아 줘요).

어떤 말로 보여 줄지:
  1. 주소가 /en 이면 영어, / 이면 한국어
  2. / 로 들어왔는데 고른 적이 없으면(쿠키 lang 없음) 브라우저 언어를 보고,
     한국어가 아니면 /en 으로 보내요.
"""

import json
from functools import lru_cache
from pathlib import Path

from jinja2 import pass_context

LANGS = ("ko", "en")
DEFAULT = "ko"
COOKIE = "lang"
I18N_DIR = Path(__file__).parent / "i18n"


@lru_cache
def dictionary(lang: str) -> dict[str, str]:
    if lang == DEFAULT:
        return {}
    path = I18N_DIR / f"{lang}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def tr(text: str, lang: str, **values) -> str:
    """한국어 문장 → 고른 말. 없으면 한국어 그대로."""
    out = dictionary(lang).get(text, text) if lang != DEFAULT else text
    return out.format(**values) if values else out


def normalize(lang: str | None) -> str:
    return lang if lang in LANGS else DEFAULT


def browser_lang(accept_language: str) -> str | None:
    """Accept-Language 헤더에서 가장 원하는 말을 골라요. 헤더가 없으면 None (검색 로봇 등)."""
    best, best_q = None, -1.0
    for part in accept_language.split(","):
        bits = part.strip().split(";")
        code = bits[0].strip().lower()
        if not code or code == "*":
            continue
        q = 1.0
        for b in bits[1:]:
            if b.strip().startswith("q="):
                try:
                    q = float(b.strip()[2:])
                except ValueError:
                    q = 0.0
        if q > best_q:
            best, best_q = code.split("-")[0], q
    return best


def request_lang(request) -> str:
    """API 응답(오류 문구, 장소 이름)에 쓸 말. 화면이 lang 쿠키로 알려 줘요."""
    return normalize(request.cookies.get(COOKIE))


@pass_context
def jinja_tr(context, text: str, **values) -> str:
    """템플릿에서 {{ _("한국어 문장") }} 으로 써요."""
    return tr(text, context.get("lang", DEFAULT), **values)


def localize(value, lang: str):
    """목록(JSON) 안의 글자 중 번역이 있는 것만 바꿔요. id·숫자는 그대로."""
    if lang == DEFAULT:
        return value
    words = dictionary(lang)
    if isinstance(value, str):
        return words.get(value, value)
    if isinstance(value, list):
        return [localize(v, lang) for v in value]
    if isinstance(value, dict):
        return {
            k: (v if k in ("id", "slot", "kind_id") else localize(v, lang))
            for k, v in value.items()
        }
    return value
