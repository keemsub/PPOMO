import re
from pathlib import Path

from fastapi.testclient import TestClient

from app.friends import (
    BACKGROUNDS,
    FRIENDS,
    GROWTH_MINUTES,
    catalog,
    coins_for,
    stage_for,
)
from app.main import app

client = TestClient(app)
STATIC = Path(__file__).parent.parent / "app/static"


def test_five_friends_and_saerok_is_free_default():
    assert len(FRIENDS) == 5
    assert FRIENDS[0].id == "saerok" and FRIENDS[0].price == 0
    assert len({f.id for f in FRIENDS}) == 5
    assert all(f.price > 0 for f in FRIENDS[1:]), "새록이 말고는 코인 가격이 있어요"
    # 토마토는 대표 캐릭터가 아니에요
    assert FRIENDS[0].id != "tomato"


def test_every_friend_has_five_stages_and_a_drawing():
    drawing = (STATIC / "friends.js").read_text()
    for f in FRIENDS:
        assert len(f.stages) == len(GROWTH_MINUTES) == 5
        assert re.search(rf"function {f.id}\(stage\)", drawing), (
            f"{f.id} 그림이 friends.js에 없어요"
        )
        assert re.search(rf"\b{f.id}\b\s*[,}}]", drawing.split("const DRAW")[1].split(";")[0])


def test_growth_stages():
    assert GROWTH_MINUTES[0] == 0
    assert list(GROWTH_MINUTES) == sorted(GROWTH_MINUTES)
    assert stage_for(0) == 0
    assert stage_for(49) == 0
    assert stage_for(50) == 1
    assert stage_for(199) == 1
    assert stage_for(500) == 3
    assert stage_for(99999) == 4


def test_backgrounds_are_well_formed():
    ids = [b.id for b in BACKGROUNDS]
    assert len(ids) == len(set(ids))
    for b in BACKGROUNDS:
        assert re.fullmatch(r"#[0-9a-f]{6}", b.color)
        assert b.price >= 0
        if b.krw or b.gift:
            assert b.price == 0
    mint = next(b for b in BACKGROUNDS if b.id == "color-mint")
    assert mint.price == 0 and not mint.krw and not mint.gift
    assert any(b.gift for b in BACKGROUNDS) and any(b.krw for b in BACKGROUNDS)


def test_coin_rule():
    assert coins_for(1875, arrived=False) == 18  # 25분 집중
    assert coins_for(99, arrived=False) == 0
    assert coins_for(250, arrived=True) == 12


def test_catalog_api_and_page():
    body = client.get("/api/friends").json()
    assert body == catalog()
    assert [f["id"] for f in body["friends"]] == [f.id for f in FRIENDS]
    page = client.get("/?lang=ko").text
    assert 'id="friends-catalog"' in page
    assert "/static/friends.js" in page
    assert "avatar.js" not in page and "pets.js" not in page


def test_no_clothing_left():
    """사람 아바타와 옷·모자 아이템은 없어졌어요."""
    assert not (STATIC / "avatar.js").exists()
    app_js = (STATIC / "app.js").read_text()
    assert "Avatar." not in app_js and "outfit =" not in app_js


def test_all_friends_are_open_for_now():
    """지금은 모든 친구를 무료로 열어 뒀어요 (ALL_ITEMS_FREE)."""
    assert catalog()["all_free"] is True
