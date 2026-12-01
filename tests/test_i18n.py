"""영어 화면: 번역 빠짐 검사와 언어 고르기.

화면에 나오는 한국어 문장이 app/i18n/en.json 에 모두 있는지 확인해요.
새 문장을 추가했는데 이 테스트가 실패하면, en.json 에 "한국어": "English" 한 줄을 넣어 주세요.
"""

import json
import re
from pathlib import Path

from fastapi.testclient import TestClient

from app import accounts, places, shop, support
from app.avatar import catalog
from app.flights import catalog as flight_catalog
from app.i18n import browser_lang, dictionary, localize, tr
from app.main import app
from app.trains import catalog as train_catalog

APP = Path(__file__).resolve().parents[1] / "app"
HANGUL = re.compile(r"[가-힣]")
# 받침에 따라 붙이는 조사: 영어에서는 josa()가 빈칸을 돌려줘요
PARTICLES = {"이", "가", "과", "와", "은", "는", "을", "를"}
JS_FILES = ["app.js", "avatar.js", "pets.js", "sound.js", "ads.js", "support.js"]
DICT_TAG = re.compile(r'<script id="i18n-dict" type="application/json">(.*?)</script>', re.S)
TEMPLATES = ["index.html", "_about.html", "_support_body.html", "support.html"]


def js_strings(src: str) -> tuple[set[str], list[int]]:
    """JS 코드 속 한국어 문자열("…", '…')과, 한국어가 든 `템플릿 문자열`의 줄 번호."""
    found, templates = set(), []
    i, n, line = 0, len(src), 1
    stack, depth = ["code"], [0]
    while i < n:
        c = src[i]
        if stack[-1] == "code":
            if src.startswith("//", i):
                j = src.find("\n", i)
                i = n if j < 0 else j
                continue
            if src.startswith("/*", i):
                j = src.find("*/", i) + 2
                line += src[i:j].count("\n")
                i = j
                continue
            if c in "\"'":
                j = i + 1
                while src[j] != c:
                    j += 2 if src[j] == "\\" else 1
                body = src[i + 1 : j]
                if HANGUL.search(body) and body not in PARTICLES:
                    found.add(body.replace('\\"', '"').replace("\\'", "'"))
                i = j + 1
                continue
            if c == "`":
                stack.append("tpl")
            elif c == "{":
                depth[-1] += 1
            elif c == "}":
                if depth[-1] == 0 and len(stack) > 1:
                    stack.pop()
                    depth.pop()
                else:
                    depth[-1] -= 1
            elif c == "\n":
                line += 1
            i += 1
        else:
            if c == "\\":
                i += 2
                continue
            if c == "`":
                stack.pop()
            elif src.startswith("${", i):
                stack.append("code")
                depth.append(0)
                i += 2
                continue
            elif c == "\n":
                line += 1
            elif HANGUL.match(c) and (not templates or templates[-1] != line):
                templates.append(line)
            i += 1
    return found, templates


def template_strings(src: str) -> set[str]:
    return {m.group(2) for m in re.finditer(r"_\((['\"])(.*?)\1", src) if HANGUL.search(m.group(2))}


def data_strings(value) -> set[str]:
    if isinstance(value, str):
        return {value} if HANGUL.search(value) else set()
    if isinstance(value, dict):
        return set().union(*(data_strings(v) for v in value.values())) if value else set()
    if isinstance(value, list | tuple):
        return set().union(*(data_strings(v) for v in value)) if value else set()
    return set()


def python_details() -> set[str]:
    """서버가 화면에 돌려주는 오류 문구 (detail=…, _bad(…))."""
    found = set()
    for path in APP.glob("*.py"):
        src = path.read_text(encoding="utf-8")
        for m in re.finditer(r'(?:detail=|_bad\(|TAKEN = )f?"([^"]*[가-힣][^"]*)"', src):
            found.add(m.group(1))
    return found


def needed() -> set[str]:
    keys: set[str] = set()
    for name in JS_FILES:
        found, templates = js_strings((APP / "static" / name).read_text(encoding="utf-8"))
        assert not templates, f'{name} {templates}번째 줄: 한국어는 `…` 대신 T("…")로 써 주세요'
        keys |= found
    for name in TEMPLATES:
        keys |= template_strings((APP / "templates" / name).read_text(encoding="utf-8"))
    keys |= data_strings([catalog(), flight_catalog(), train_catalog()])
    keys |= data_strings([[t.name, t.note] for t in support.TIERS])
    keys |= {"카카오페이로 보내기", "토스로 보내기", "Ko-fi로 보내기", "금액이 미리 채워져요"}
    keys |= {"누르면 금액이 복사돼요 · 붙여 넣어 보내기", "해외 카드 · PayPal"}
    keys |= data_strings([list(places.KINDS.values()), list(places.ATTRACTIONS.values())])
    keys |= {"미지의 장소", "근처 장소", "이름 모를 장소", "이름 모를 골목 끝"}
    keys |= {"맑음", "구름 조금", "흐림", "안개", "눈", "뇌우", "비"}
    keys |= data_strings([[shop._product_json(p) for p in shop.PRODUCTS.values()]])
    keys |= data_strings([accounts.GENDERS, accounts.AGE_GROUPS, accounts.JOBS])
    keys |= {re.sub(r"\{[A-Z_]+\}", "", k) for k in python_details() if "{" not in k}
    keys |= {"비밀번호는 8자 이상으로 만들어 주세요.", "이름을 1~20자로 적어 주세요."}
    keys.discard("")
    return keys


def test_every_korean_text_has_english():
    en = dictionary("en")
    missing = sorted(k for k in needed() if k not in en)
    assert not missing, "en.json에 번역이 없어요:\n" + "\n".join(missing)


def test_english_keeps_placeholders():
    """{name} 같은 칸을 번역에서 빼먹으면 값이 안 보여요."""
    for ko, en in dictionary("en").items():
        assert set(re.findall(r"\{\w+\}", ko)) == set(re.findall(r"\{\w+\}", en)), ko
        assert not HANGUL.search(en), f"영어 번역에 한글이 남아 있어요: {en}"


def test_tr_and_localize():
    assert tr("집중 시작", "en") == "Start focus"
    assert tr("집중 시작", "ko") == "집중 시작"
    assert tr("{m}분", "en", m=25) == "25 min"
    assert tr("없는 문장", "en") == "없는 문장"
    city = localize({"id": "tokyo", "name": "도쿄", "country": "일본", "minutes": 150}, "en")
    assert city == {"id": "tokyo", "name": "Tokyo", "country": "Japan", "minutes": 150}


def test_browser_lang():
    assert browser_lang("en-US,en;q=0.9,ko;q=0.8") == "en"
    assert browser_lang("ko-KR,ko;q=0.9,en-US;q=0.8") == "ko"
    assert browser_lang("ja;q=0.5, ko;q=0.9") == "ko"
    assert browser_lang("") is None


def test_root_sends_foreign_browsers_to_english():
    client = TestClient(app)
    res = client.get("/", headers={"Accept-Language": "en-US,en;q=0.9"}, follow_redirects=False)
    assert res.status_code == 302 and res.headers["location"] == "/en"
    # 검색 로봇처럼 언어가 없으면 한국어 그대로
    assert client.get("/", follow_redirects=False).status_code == 200
    # 한국어 브라우저는 그대로
    res = client.get("/", headers={"Accept-Language": "ko-KR"}, follow_redirects=False)
    assert res.status_code == 200


def test_language_choice_wins_over_browser():
    client = TestClient(app)
    # 한/영 버튼의 한국어(/?lang=ko)는 영어 브라우저라도 한국어
    res = client.get("/?lang=ko", headers={"Accept-Language": "en"}, follow_redirects=False)
    assert res.status_code == 200 and '<html lang="ko">' in res.text
    # 지난번에 한국어를 골랐으면(쿠키) 영어 브라우저라도 한국어
    client.cookies.set("lang", "ko")
    assert (
        client.get("/", headers={"Accept-Language": "en"}, follow_redirects=False).status_code
        == 200
    )
    # 지난번에 영어를 골랐으면 한국어 브라우저라도 영어로
    client.cookies.set("lang", "en")
    res = client.get("/?login=1", headers={"Accept-Language": "ko"}, follow_redirects=False)
    assert res.status_code == 302 and res.headers["location"] == "/en?login=1"


def test_english_page():
    res = TestClient(app).get("/en")
    assert res.status_code == 200
    html = res.text
    assert '<html lang="en">' in html
    assert "Start focus" in html and "집중 시작</button>" not in html
    assert 'hreflang="ko"' in html and 'hreflang="en"' in html
    assert '<link rel="canonical" href="http://testserver/en">' in html
    # 화면 스크립트가 쓰는 번역 사전과 영어 목록
    dict_json = DICT_TAG.search(html)
    assert json.loads(dict_json.group(1))["집중 시작"] == "Start focus"
    assert '"Tokyo"' in html


def test_korean_page_has_about_and_no_dictionary():
    html = TestClient(app).get("/?lang=ko").text
    assert '<section id="about"' in html and "자주 묻는 질문" in html
    dict_json = DICT_TAG.search(html)
    assert json.loads(dict_json.group(1)) == {}


def test_api_errors_follow_language():
    client = TestClient(app)
    client.cookies.set("lang", "en")
    res = client.post("/auth/signin", json={"username": "nobody", "password": "wrongpass1"})
    assert res.status_code in (401, 429)
    assert not HANGUL.search(res.json()["detail"])
