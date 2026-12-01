from fastapi.testclient import TestClient

from app.config import Settings
from app.main import app

client = TestClient(app)


def test_legal_pages():
    for path, title in (("/privacy", "개인정보처리방침"), ("/terms", "이용약관")):
        res = client.get(path)
        assert res.status_code == 200
        assert title in res.text
    assert "계정 삭제" in client.get("/privacy").text


def test_contact_email_shows_when_set(monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "get_settings", lambda: Settings(contact_email="hello@example.com"))
    assert "hello@example.com" in client.get("/privacy").text


def test_inquiries_go_to_email_not_github():
    # 문의는 GitHub 이슈 대신 이메일로 받아요 (기본값 keemsub@gmail.com)
    for path in ("/privacy", "/terms", "/support", "/"):
        html = client.get(path).text
        assert 'href="mailto:keemsub@gmail.com' in html, path
        assert "/issues" not in html, path
    assert Settings(contact_email="  ").contact_email == "keemsub@gmail.com"


def test_service_worker_served_from_root():
    res = client.get("/sw.js")
    assert res.status_code == 200
    assert "javascript" in res.headers["content-type"]
    assert "walkmodoro" in res.text


def test_assetlinks_empty_until_configured():
    assert client.get("/.well-known/assetlinks.json").json() == []


def test_assetlinks_when_configured(monkeypatch):
    import app.main as main

    monkeypatch.setattr(
        main,
        "get_settings",
        lambda: Settings(android_package="app.walkmodoro", android_sha256="AA:BB, CC:DD"),
    )
    target = client.get("/.well-known/assetlinks.json").json()[0]["target"]
    assert target["package_name"] == "app.walkmodoro"
    assert target["sha256_cert_fingerprints"] == ["AA:BB", "CC:DD"]


def test_manifest_is_installable():
    m = client.get("/static/manifest.webmanifest").json()
    assert m["display"] == "standalone"
    assert any(i["sizes"] == "512x512" for i in m["icons"])


def test_preview_card_and_seo_tags():
    html = client.get("/").text
    assert 'property="og:image"' in html
    assert "/static/store/feature-graphic.png" in html
    assert 'name="description"' in html
    assert "goatcounter" not in html  # 코드가 없으면 통계 스크립트도 없어요


def test_analytics_and_verification_when_set(monkeypatch):
    import app.main as main

    fake = Settings(
        goatcounter_code="pomotrip",
        google_site_verification="g-abc",
        site_url="https://pomotrip.example/",
    )
    monkeypatch.setattr(main, "get_settings", lambda: fake)
    html = client.get("/").text
    assert "https://pomotrip.goatcounter.com/count" in html
    assert 'content="g-abc"' in html
    assert 'href="https://pomotrip.example/"' in html
    assert "GoatCounter" in client.get("/privacy").text


def test_bad_goatcounter_code_is_ignored(monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "get_settings", lambda: Settings(goatcounter_code='x"><script>'))
    assert "goatcounter.com" not in client.get("/").text


def test_ga4_off_by_default():
    assert "googletagmanager.com" not in client.get("/").text
    assert "Google 애널리틱스" not in client.get("/privacy").text


def test_ga4_when_set(monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "get_settings", lambda: Settings(ga_measurement_id=" g-abc123xyz "))
    html = client.get("/").text
    assert "https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ" in html
    assert 'gtag("config", "G-ABC123XYZ")' in html
    assert "Google 애널리틱스" in client.get("/privacy").text


def test_bad_ga4_id_is_ignored(monkeypatch):
    import app.main as main

    for bad in ('G-x"><script>', "UA-12345-1", "ABC"):
        monkeypatch.setattr(main, "get_settings", lambda bad=bad: Settings(ga_measurement_id=bad))
        assert "googletagmanager.com" not in client.get("/").text


def test_robots_and_sitemap():
    robots = client.get("/robots.txt").text
    assert "Disallow: /api/" in robots
    assert "Sitemap: http://testserver/sitemap.xml" in robots
    res = client.get("/sitemap.xml")
    assert res.headers["content-type"].startswith("application/xml")
    assert "<loc>http://testserver/privacy</loc>" in res.text


def test_health_accepts_head_for_uptime_monitors():
    assert client.head("/health").status_code == 200


def test_client_error_is_logged(caplog):
    with caplog.at_level("WARNING", logger="pomotrip"):
        res = client.post("/api/client-error", content="boom @ app.js:12")
    assert res.status_code == 204
    assert "boom @ app.js:12" in caplog.text
