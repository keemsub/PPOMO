from fastapi.testclient import TestClient

import app.support as support
from app.config import Settings
from app.main import app
from app.support import kakaopay_url, kofi_url, methods, toss_url

client = TestClient(app)


def test_link_cleanup():
    assert toss_url("pomotrip") == "https://toss.me/pomotrip"
    assert toss_url("https://toss.me/pomotrip/3000") == "https://toss.me/pomotrip"
    assert toss_url("toss.me/pomotrip/") == "https://toss.me/pomotrip"
    assert toss_url("https://evil.example/pomotrip") == ""
    assert kakaopay_url("https://qr.kakaopay.com/Ej8abc") == "https://qr.kakaopay.com/Ej8abc"
    assert kakaopay_url("https://kakaopay.evil.com/x") == ""
    assert kofi_url("pomotrip") == "https://ko-fi.com/pomotrip"
    assert kofi_url("") == ""


def test_only_configured_methods_show():
    assert methods(Settings()) == []
    found = methods(Settings(support_toss="pomotrip", support_kofi="ko-fi.com/pomo"))
    assert [m.key for m in found] == ["toss", "kofi"]


def test_page_without_links_says_preparing(monkeypatch):
    monkeypatch.setattr(support, "get_settings", lambda: Settings())
    html = client.get("/support").text
    assert "아메리카노 한 잔" in html and "3,000원" in html
    assert "준비하고 있어요" in html


def test_page_with_toss_prefills_amount(monkeypatch):
    monkeypatch.setattr(support, "get_settings", lambda: Settings(support_toss="pomotrip"))
    html = client.get("/support").text
    assert 'href="https://toss.me/pomotrip/3000"' in html
    assert "준비하고 있어요" not in html


def test_settings_links_to_support():
    assert 'href="/support"' in client.get("/").text
    assert "/support" in client.get("/sitemap.xml").text
