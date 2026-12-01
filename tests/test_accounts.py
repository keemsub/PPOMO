import pytest

from app import accounts
from app.accounts import hash_password, verify_password
from app.db import LocalAccount, User
from tests.test_auth import client  # noqa: F401  (pytest 고정 장치 재사용)

FORM = {
    "username": "walker_01",
    "password": "pomotrip123",
    "name": "뽀모",
    "gender": "여성",
    "age_group": "30대",
    "job": "직장인",
}


@pytest.fixture(autouse=True)
def clear_fails():
    accounts._fails.clear()
    yield
    accounts._fails.clear()


def test_password_hash_round_trip():
    stored = hash_password("비밀번호1234")
    assert "비밀번호1234" not in stored
    assert stored != hash_password("비밀번호1234")  # 소금(salt)이 달라 매번 달라요
    assert verify_password("비밀번호1234", stored)
    assert not verify_password("틀린비밀번호", stored)
    assert not verify_password("x", "망가진값")


def test_signup_logs_in_and_saves_profile(client):  # noqa: F811
    res = client.post("/auth/signup", json=FORM)
    assert res.status_code == 200
    me = client.get("/api/me").json()
    assert me["user"]["nickname"] == "뽀모" and me["user"]["provider"] == "local"

    db = client.Session()
    account = db.query(LocalAccount).one()
    assert (account.username, account.gender, account.age_group, account.job) == (
        "walker_01",
        "여성",
        "30대",
        "직장인",
    )
    assert account.password_hash.startswith("scrypt$")
    assert "pomotrip123" not in account.password_hash


def test_signin_after_logout(client):  # noqa: F811
    client.post("/auth/signup", json=FORM)
    client.post("/auth/logout")
    assert client.get("/api/me").json()["user"] is None

    bad = client.post("/auth/signin", json={"username": "walker_01", "password": "wrongpass"})
    assert bad.status_code == 401

    ok = client.post("/auth/signin", json={"username": "Walker_01 ", "password": "pomotrip123"})
    assert ok.status_code == 200
    assert client.get("/api/me").json()["user"]["nickname"] == "뽀모"


def test_duplicate_username_is_rejected(client):  # noqa: F811
    client.post("/auth/signup", json=FORM)
    client.cookies.clear()
    res = client.post("/auth/signup", json={**FORM, "name": "다른사람"})
    assert res.status_code == 409
    assert client.Session().query(User).count() == 1


@pytest.mark.parametrize(
    "field,value",
    [
        ("username", "ab"),
        ("username", "한글아이디"),
        ("password", "short"),
        ("name", ""),
        ("gender", "모름"),
        ("age_group", "100대"),
        ("job", "우주비행사"),
    ],
)
def test_signup_validation(client, field, value):  # noqa: F811
    res = client.post("/auth/signup", json={**FORM, field: value})
    assert res.status_code == 400
    assert res.json()["detail"]


def test_too_many_wrong_passwords_locks_briefly(client):  # noqa: F811
    client.post("/auth/signup", json=FORM)
    client.post("/auth/logout")
    wrong = {"username": "walker_01", "password": "wrongpass"}
    for _ in range(accounts.MAX_FAILS):
        assert client.post("/auth/signin", json=wrong).status_code == 401
    right = {"username": "walker_01", "password": "pomotrip123"}
    assert client.post("/auth/signin", json=right).status_code == 429


def test_delete_account_removes_local_account(client):  # noqa: F811
    client.post("/auth/signup", json=FORM)
    assert client.delete("/api/me").json() == {"ok": True}
    db = client.Session()
    assert db.query(LocalAccount).count() == 0
    assert db.query(User).count() == 0
    # 지운 아이디는 다시 쓸 수 있어요
    assert client.post("/auth/signup", json=FORM).status_code == 200


def test_signup_options_and_providers(client):  # noqa: F811
    options = client.get("/api/signup-options").json()
    assert "직장인" in options["jobs"] and "20대" in options["age_groups"]
    assert client.get("/api/me").json()["providers"][0] == "local"


def test_login_is_per_browser_and_never_cached(client):  # noqa: F811
    from fastapi.testclient import TestClient

    from app.main import app

    client.post("/auth/signup", json=FORM)
    mine = client.get("/api/me")
    assert mine.json()["user"]["nickname"] == "뽀모"
    assert "no-store" in mine.headers["cache-control"]
    assert "private" in mine.headers["cache-control"]
    assert mine.headers["vary"] == "Cookie"

    # 다른 사람(쿠키 없는 다른 브라우저)은 로그인되지 않은 상태로 보여요
    with TestClient(app) as other:
        assert other.get("/api/me").json()["user"] is None
