from app.config import get_settings
from app.friends import BACKGROUNDS, BACKGROUNDS_BY_ID, catalog
from app.shop import PRODUCTS, get_payments
from tests.test_auth import client, login  # noqa: F401  (pytest 고정 장치 재사용)


def test_paid_and_gift_backgrounds_are_not_coin_items():
    paid = [i for i in BACKGROUNDS if i.krw > 0]
    gifts = [i for i in BACKGROUNDS if i.gift]
    assert paid and gifts
    for item in paid + gifts:
        assert item.price == 0
    assert all(100 <= i.krw <= 1000 for i in paid)
    assert catalog()["gift_coins"] > 0


def test_products_have_server_side_prices_and_a_bundle():
    bundle = PRODUCTS["bundle:winter"]
    singles = [p for p in PRODUCTS.values() if p.id.startswith("item:")]
    assert len(bundle.items) == len(singles)
    assert bundle.krw < sum(p.krw for p in singles)
    for p in singles:
        assert p.krw == BACKGROUNDS_BY_ID[p.items[0]].krw


def test_unknown_provider_falls_back_to_test(monkeypatch):
    monkeypatch.setattr(get_settings(), "payment_provider", "toss")
    assert get_payments().name == "test"


def test_shop_logged_out(client):  # noqa: F811
    body = client.get("/api/shop").json()
    assert body["payments"] == {"provider": "test", "test_mode": True}
    assert body["ads"]["provider"] == "mock"
    assert body["ads"]["daily_limit"] == 3
    assert body["logged_in"] is False and body["owned"] == []
    assert body["products"][0]["id"] == "bundle:winter"
    assert body["products"][0]["season_name"] == "겨울 한정"
    assert body["products"][0]["name"] == "겨울 배경 세트"


def test_buying_requires_login(client):  # noqa: F811
    res = client.post("/api/shop/orders", json={"product_id": "item:color-snowfall"})
    assert res.status_code == 401


def test_test_purchase_flow(client):  # noqa: F811
    login(client)
    order = client.post("/api/shop/orders", json={"product_id": "item:color-snowfall"}).json()
    assert order["amount"] == 500 and order["test_mode"] is True
    assert client.get("/api/shop").json()["owned"] == []  # 아직 결제 전

    done = client.post(
        f"/api/shop/orders/{order['order_id']}/confirm", json={"payment_key": "test"}
    )
    assert done.json() == {"ok": True, "owned": ["color-snowfall"]}
    assert client.get("/api/shop").json()["owned"] == ["color-snowfall"]

    # 같은 걸 또 사려고 하면 막아요. 묶음은 아직 안 가진 게 있으니 살 수 있어요.
    assert (
        client.post("/api/shop/orders", json={"product_id": "item:color-snowfall"}).status_code
        == 409
    )
    bundle = client.post("/api/shop/orders", json={"product_id": "bundle:winter"}).json()
    owned = client.post(f"/api/shop/orders/{bundle['order_id']}/confirm", json={}).json()["owned"]
    assert set(owned) == set(PRODUCTS["bundle:winter"].items)


def test_unknown_product_and_order(client):  # noqa: F811
    login(client)
    assert client.post("/api/shop/orders", json={"product_id": "item:nope"}).status_code == 404
    assert client.post("/api/shop/orders/pt-nope/confirm", json={}).status_code == 404


def test_deleting_account_removes_orders(client):  # noqa: F811
    login(client)
    order = client.post("/api/shop/orders", json={"product_id": "item:color-pine"}).json()
    client.post(f"/api/shop/orders/{order['order_id']}/confirm", json={})
    assert client.delete("/api/me").status_code == 200
    login(client)
    assert client.get("/api/shop").json()["owned"] == []
