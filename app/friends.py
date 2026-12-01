"""메인 캐릭터(새록이와 친구들), 성장 단계, 배경색, 발자국 코인 규칙.

예전의 사람 아바타와 옷 꾸미기 대신, 채소·열매 친구 5명 중 하나를 골라 같이 여행해요.
- 새록이는 처음부터 함께해요. 다른 친구는 발자국 코인으로 데려와요.
- 친구마다 같이 집중한 시간이 쌓이면 0~4단계로 자라요 (GROWTH_MINUTES).
- 배경색은 캐릭터 뒤 동그라미 색이에요. 코인·광고 선물·시즌 한정(원)으로 모아요.

그림은 app/static/friends.js가 그려요. 친구를 추가하려면 FRIENDS에 한 줄을 쓰고
friends.js에 같은 id로 0~4단계 그림을 그려 주면 돼요.
"""

from dataclasses import asdict, dataclass

METERS_PER_COIN = 100  # 100m 걸을 때마다 발자국 코인 1개
ARRIVAL_BONUS = 10  # 목적지에 도착하면 보너스
GIFT_COINS = 20  # 선물 배경을 다 모은 뒤 광고를 보면 대신 받는 코인

# 같이 집중한 시간(분)이 이만큼 쌓이면 다음 단계로 자라요.
# 0단계는 처음, 4단계는 다 자란 모습이에요. 25분 집중 기준 2번, 8번, 20번, 48번.
GROWTH_MINUTES = (0, 50, 200, 500, 1200)

# True면 코인 없이 모든 친구·코인 배경을 바로 쓸 수 있어요 (시즌 한정·선물은 따로).
# 지금은 모두 무료로 열어 뒀어요 (2026-12-01). 다시 코인으로 데려오게 하려면 False로 바꿔요.
ALL_ITEMS_FREE = True


@dataclass(frozen=True)
class Friend:
    id: str
    name: str
    emoji: str
    line: str  # 고를 때 보여주는 한마디
    price: int  # 발자국 코인 (0이면 처음부터 함께)
    stages: tuple[str, ...]  # 0~4단계 이름


FRIENDS: list[Friend] = [
    Friend(
        "saerok",
        "새록이",
        "🌱",
        "걸을수록 새싹이 자라요",
        0,
        ("씨앗", "새싹", "쑥쑥", "봉오리", "활짝 꽃"),
    ),
    Friend(
        "onion",
        "몽글이",
        "🧅",
        "몽글몽글 아기 양파, 보라 꽃을 피워요",
        60,
        ("아기 양파", "첫 싹", "파 머리", "쑥쑥 파 머리", "양파꽃"),
    ),
    Friend(
        "tomato",
        "방울이",
        "🍅",
        "초록에서 빨강으로 익어 가요",
        120,
        ("초록 방울", "연두 방울", "주황 방울", "빨강 방울", "반짝 방울"),
    ),
    Friend(
        "carrot",
        "당당이",
        "🥕",
        "잎이 무성해지면 하얀 꽃이 펴요",
        200,
        ("꼬마 당근", "잎 둘", "잎 셋", "무성한 잎", "당근꽃"),
    ),
    Friend(
        "acorn",
        "토리",
        "🌰",
        "도토리가 작은 참나무로 자라요",
        300,
        ("도토리", "싹 틔움", "첫 잎", "어린 나무", "작은 참나무"),
    ),
]
FRIENDS_BY_ID = {f.id: f for f in FRIENDS}


@dataclass(frozen=True)
class Background:
    id: str
    name: str
    color: str
    price: int = 0  # 발자국 코인
    krw: int = 0  # 0보다 크면 돈(원)으로 사는 시즌 한정 (app/shop.py)
    gift: bool = False  # 쉬는 시간에 광고를 보고 받는 선물
    season: str = ""
    pattern: str = ""  # 무늬 (snow 눈송이, dots 물방울). 스타일은 style.css의 [data-pattern]


BACKGROUNDS: list[Background] = [
    Background("color-mint", "민트", "#e2f5ea"),
    Background("color-cream", "크림", "#fff1d6"),
    Background("color-peach", "복숭아", "#ffd9c7", 20),
    Background("color-sky", "하늘", "#d8ecff", 20),
    Background("color-lavender", "라벤더", "#e6e0ff", 30),
    Background("color-pink", "벚꽃", "#ffe0ec", 30),
    Background("color-lemon", "레몬", "#fff6c2", 30),
    Background("color-sea", "바다", "#cdeef0", 30),
    # ---- 겨울 한정 (돈으로 사요) ----
    Background("color-snowfall", "첫눈", "#e4edf8", krw=500, season="winter", pattern="snow"),
    Background(
        "color-snownight", "눈 오는 밤", "#b9c4ec", krw=500, season="winter", pattern="snow"
    ),
    Background("color-holly", "호랑가시", "#f6dede", krw=500, season="winter", pattern="dots"),
    Background("color-pine", "겨울 숲", "#d0e9da", krw=500, season="winter", pattern="snow"),
    # ---- 쉬는 시간 선물 (광고를 보면 하나씩) ----
    Background("color-sunset", "노을", "#ffe1cc", gift=True),
    Background("color-dawn", "새벽", "#e9e2f6", gift=True),
    Background("color-spring", "봄날", "#eef7d6", gift=True),
]
BACKGROUNDS_BY_ID = {b.id: b for b in BACKGROUNDS}


def stage_for(minutes: float) -> int:
    """같이 집중한 시간(분)으로 성장 단계(0~4)를 구해요. 화면 코드와 같은 규칙."""
    return max(i for i, need in enumerate(GROWTH_MINUTES) if minutes >= need)


def catalog() -> dict:
    """화면에 넘겨줄 친구·배경 목록과 규칙."""
    return {
        "friends": [{**asdict(f), "stages": list(f.stages)} for f in FRIENDS],
        "backgrounds": [asdict(b) for b in BACKGROUNDS],
        "growth_minutes": list(GROWTH_MINUTES),
        "meters_per_coin": METERS_PER_COIN,
        "arrival_bonus": ARRIVAL_BONUS,
        "all_free": ALL_ITEMS_FREE,
        "gift_coins": GIFT_COINS,
    }


def coins_for(walked_m: float, arrived: bool) -> int:
    """한 번 집중을 마쳤을 때 받는 발자국 코인 (화면 코드와 같은 규칙)."""
    return int(walked_m // METERS_PER_COIN) + (ARRIVAL_BONUS if arrived else 0)
