"""상점: 시즌 한정 아이템을 돈(원)으로 팔고, 쉬는 시간 광고 설정을 알려줘요.

흐름 (결제)
1. 화면이 POST /api/shop/orders 로 "이 상품 살래요"라고 해요 → 주문 번호를 받아요 (아직 결제 전)
2. 결제 회사 화면에서 결제해요. 지금은 test 결제라 돈이 안 나가고 바로 넘어가요.
3. 화면이 POST /api/shop/orders/{주문 번호}/confirm 으로 "결제했어요"라고 하면
   서버가 결제 회사에 한 번 더 확인하고(test는 바로 통과), 주문을 paid로 바꿔요.
4. 산 아이템은 계정(데이터베이스)에 남아서, 휴대폰을 바꿔도 그대로예요. 그래서 로그인이 필요해요.

결제 회사를 바꾸고 싶으면 PaymentProvider를 하나 더 만들어 PROVIDERS에 넣으면 돼요.
"""

import logging
import secrets
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Annotated, Protocol

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.avatar import ITEMS, ITEMS_BY_ID
from app.config import get_settings
from app.db import Order, User, get_db

log = logging.getLogger("pomotrip.shop")
router = APIRouter()

SEASON_NAMES = {"winter": "겨울 한정"}


@dataclass(frozen=True)
class Product:
    id: str
    name: str
    icon: str
    krw: int
    items: tuple[str, ...]  # 사면 갖게 되는 아이템들
    season: str = ""
    note: str = ""  # 상품 설명 한 줄 ({n} 같은 칸은 note_vars 값으로 채워요)
    note_vars: tuple[tuple[str, str], ...] = ()


def _build_products() -> list[Product]:
    paid = [i for i in ITEMS if i.krw > 0]
    products = [
        Product(
            f"item:{i.id}", i.name, "🎨" if i.slot == "color" else i.icon, i.krw, (i.id,), i.season
        )
        for i in paid
    ]
    winter = tuple(i.id for i in paid if i.season == "winter")
    if winter:
        full = sum(ITEMS_BY_ID[i].krw for i in winter)
        products.insert(
            0,
            Product(
                "bundle:winter",
                "겨울 세트",
                "🎁",
                2900,
                winter,
                "winter",
                "{n}개 모두 · 따로 사면 {full}원",
                (("n", str(len(winter))), ("full", f"{full:,}")),
            ),
        )
    return products


PRODUCTS: dict[str, Product] = {p.id: p for p in _build_products()}


# ---------- 결제 회사 ----------
class PaymentProvider(Protocol):
    name: str
    test_mode: bool

    def confirm(self, order: Order, payment_key: str) -> bool:
        """결제 회사에 '이 주문 정말 결제됐나요?' 확인. 됐으면 True."""
        ...


class TestPayments:
    """돈이 안 나가는 테스트 결제. 확인 버튼만 누르면 바로 결제된 걸로 쳐요."""

    name = "test"
    test_mode = True

    def confirm(self, order: Order, payment_key: str) -> bool:
        return True


PROVIDERS: dict[str, PaymentProvider] = {"test": TestPayments()}


def get_payments() -> PaymentProvider:
    wanted = get_settings().payment_provider
    provider = PROVIDERS.get(wanted)
    if provider is None:
        # 아직 연결 안 한 결제 회사 이름이면, 실수로 돈이 오가지 않게 테스트 결제를 써요.
        log.warning("payment provider %r is not set up yet, using test payments", wanted)
        return PROVIDERS["test"]
    return provider


def paid_items(db: Session, user_id: int) -> list[str]:
    """이 회원이 결제를 마친 아이템들."""
    owned: list[str] = []
    for order in db.scalars(select(Order).where(Order.user_id == user_id, Order.status == "paid")):
        product = PRODUCTS.get(order.product_id)
        for item_id in product.items if product else ():
            if item_id not in owned:
                owned.append(item_id)
    return owned


def _product_json(p: Product) -> dict:
    data = asdict(p)
    data["items"] = list(p.items)
    data["season_name"] = SEASON_NAMES.get(p.season, "")
    data["note_vars"] = dict(p.note_vars)
    return data


@router.get("/api/shop")
def shop(
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    payments: Annotated[PaymentProvider, Depends(get_payments)],
):
    """상품 목록, 결제·광고 방식, 내가 이미 산 아이템."""
    settings = get_settings()
    return {
        "payments": {"provider": payments.name, "test_mode": payments.test_mode},
        "ads": {
            "provider": settings.ad_provider,
            "daily_limit": settings.ad_daily_limit,
            "seconds": settings.ad_seconds,
            "client": settings.adsense_client,
        },
        "products": [_product_json(p) for p in PRODUCTS.values()],
        "logged_in": user is not None,
        "owned": paid_items(db, user.id) if user else [],
    }


def _require_user(user: User | None) -> User:
    if user is None:
        raise HTTPException(status_code=401, detail="로그인하면 살 수 있어요.")
    return user


@router.post("/api/shop/orders")
def create_order(
    product_id: Annotated[str, Body(embed=True)],
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    payments: Annotated[PaymentProvider, Depends(get_payments)],
):
    """주문서 만들기 (아직 결제 전). 가격은 서버가 정해요."""
    user = _require_user(user)
    product = PRODUCTS.get(product_id)
    if product is None:
        raise HTTPException(status_code=404, detail="없는 상품이에요.")
    if all(i in paid_items(db, user.id) for i in product.items):
        raise HTTPException(status_code=409, detail="이미 가지고 있어요.")
    order = Order(
        id=f"pt-{secrets.token_urlsafe(12)}",
        user_id=user.id,
        product_id=product.id,
        amount=product.krw,
        provider=payments.name,
    )
    db.add(order)
    db.commit()
    log.info(
        "shop: order created product=%s amount=%s provider=%s",
        product.id,
        product.krw,
        payments.name,
    )
    return {
        "order_id": order.id,
        "amount": order.amount,
        "name": product.name,
        "provider": payments.name,
        "test_mode": payments.test_mode,
    }


@router.post("/api/shop/orders/{order_id}/confirm")
def confirm_order(
    order_id: str,
    user: Annotated[User | None, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    payments: Annotated[PaymentProvider, Depends(get_payments)],
    payment_key: Annotated[str, Body(embed=True)] = "",
):
    """결제를 마쳤다고 알려주면, 결제 회사에 확인하고 아이템을 줘요."""
    user = _require_user(user)
    order = db.get(Order, order_id)
    if order is None or order.user_id != user.id:
        raise HTTPException(status_code=404, detail="주문을 찾을 수 없어요.")
    if order.status != "paid":
        if order.provider != payments.name or not payments.confirm(order, payment_key):
            order.status = "failed"
            db.commit()
            raise HTTPException(status_code=402, detail="결제가 확인되지 않았어요.")
        order.status = "paid"
        order.payment_key = payment_key[:200]
        order.paid_at = datetime.now(UTC)
        db.commit()
        log.info(
            "shop: order paid product=%s amount=%s provider=%s",
            order.product_id,
            order.amount,
            order.provider,
        )
    return {"ok": True, "owned": paid_items(db, user.id)}
