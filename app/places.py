"""'오늘의 여행지'를 고르는 곳.

도보 범위(아이소크론) 안에 있는 공원·카페·서점 같은 장소를 찾아서 하나를 골라줍니다.
장소 데이터는 OpenStreetMap(Overpass API, 무료)에서 가져옵니다.
"""

import math
import random
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass
from typing import Any, Protocol

import httpx

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# 기본 서버가 바쁘거나(429) 느리면 다른 무료 서버에 다시 물어봐요.
OVERPASS_MIRRORS = [
    OVERPASS_URL,
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

# OpenStreetMap 태그 → 화면에 보여줄 한국어 종류
KINDS: dict[tuple[str, str], str] = {
    ("leisure", "park"): "공원",
    ("leisure", "garden"): "정원",
    ("amenity", "cafe"): "카페",
    ("amenity", "library"): "도서관",
    ("shop", "books"): "서점",
    ("tourism", "viewpoint"): "전망 좋은 곳",
    ("tourism", "museum"): "박물관",
    ("tourism", "gallery"): "갤러리",
}

# '랜덤 명소'에서 찾는 볼거리 (동네 카페보다 일부러 찾아갈 만한 곳)
ATTRACTIONS: dict[tuple[str, str], str] = {
    ("tourism", "attraction"): "명소",
    ("tourism", "viewpoint"): "전망 좋은 곳",
    ("tourism", "museum"): "박물관",
    ("tourism", "gallery"): "갤러리",
    ("tourism", "zoo"): "동물원",
    ("tourism", "aquarium"): "아쿠아리움",
    ("tourism", "theme_park"): "놀이공원",
    ("historic", "castle"): "성곽·궁궐",
    ("historic", "monument"): "기념물",
    ("leisure", "park"): "공원",
    ("leisure", "garden"): "정원",
    ("natural", "peak"): "산봉우리",
}


@dataclass
class Place:
    name: str
    kind: str
    lat: float
    lon: float
    distance_m: int = 0
    name_en: str = ""  # 영어 화면에서 쓸 이름 (OSM name:en, 없으면 빈칸)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class PlaceProvider(Protocol):
    def find_places(self, ring: list[list[float]]) -> list[Place]: ...

    def find_around(self, lat: float, lon: float, radius_m: int) -> list[Place]: ...


class OverpassProvider:
    def __init__(self, client: httpx.Client | None = None, max_points: int = 40) -> None:
        self.client = client or httpx.Client(timeout=15)
        self.max_points = max_points

    def find_places(self, ring: list[list[float]]) -> list[Place]:
        poly = _poly_string(ring, self.max_points)
        filters = "".join(f'nwr["{k}"="{v}"]["name"](poly:"{poly}");' for k, v in KINDS)
        query = f"[out:json][timeout:10];({filters});out center 200;"
        response = self.client.post(OVERPASS_URL, data={"data": query})
        response.raise_for_status()
        return [p for el in response.json().get("elements", []) if (p := _to_place(el))]

    def find_around(self, lat: float, lon: float, radius_m: int) -> list[Place]:
        """내 위치에서 radius_m 안에 있는 명소들. 서버가 실패하면 다른 서버로 다시 시도해요."""
        around = f"around:{radius_m},{lat:.5f},{lon:.5f}"
        # 태그 종류(tourism, leisure...)마다 한 줄로 묶어 질문을 가볍게 해요
        groups: dict[str, list[str]] = {}
        for k, v in ATTRACTIONS:
            groups.setdefault(k, []).append(v)
        filters = "".join(
            f'nwr["{k}"~"^({"|".join(vs)})$"]["name"]({around});' for k, vs in groups.items()
        )
        # qt: 정렬을 건너뛰어 서버가 더 빨리 답해요. 200곳이면 뽑기에 충분해요.
        query = f"[out:json][timeout:8];({filters});out center qt 200;"
        return self._ask_fast(query)

    def _ask_one(self, url: str, query: str) -> list[Place]:
        response = self.client.post(url, data={"data": query}, timeout=9)
        response.raise_for_status()
        elements = response.json().get("elements", [])
        return [p for el in elements if (p := _to_place(el, ATTRACTIONS))]

    def _ask_fast(self, query: str, head_start: float = 1.2, deadline: float = 7.0) -> list[Place]:
        """먼저 기본 서버에 묻고, 1.2초 안에 답이 없거나 실패하면 다른 서버에도 같이 물어요.
        가장 먼저 온 답을 써요. (공용 무료 서버에 부담을 덜 주면서 빠르게)
        모두 합쳐 deadline초가 지나면 기다리지 않고 포기해요 → '이름 모를 장소'로 바로 떠나요."""
        give_up_at = time.monotonic() + deadline
        pool = ThreadPoolExecutor(max_workers=len(OVERPASS_MIRRORS))
        try:
            pending = {pool.submit(self._ask_one, OVERPASS_MIRRORS[0], query)}
            done, pending = wait(pending, timeout=head_start)
            failed = [f for f in done if f.exception()]
            for f in done:
                if not f.exception():
                    return f.result()
            pending |= {pool.submit(self._ask_one, url, query) for url in OVERPASS_MIRRORS[1:]}
            last_error: BaseException | None = failed[0].exception() if failed else None
            while pending:
                left = give_up_at - time.monotonic()
                if left <= 0:
                    raise httpx.TimeoutException("장소 서버들이 너무 느려요")
                done, pending = wait(pending, timeout=left, return_when=FIRST_COMPLETED)
                for f in done:
                    if f.exception() is None:
                        return f.result()
                    last_error = f.exception()
            raise httpx.HTTPError(f"모든 장소 서버가 실패했어요: {last_error}")
        finally:
            pool.shutdown(wait=False, cancel_futures=True)


WIKI_GEOSEARCH = "https://ko.wikipedia.org/w/api.php"
# 위키백과 근처 문서 중 동네·도로·노선 이름 같은 '가 볼 곳이 아닌' 것은 빼요
_NOT_A_SPOT = (
    "동",
    "구",
    "시",
    "군",
    "읍",
    "면",
    "리",
    "로",
    "길",
    "선",
    "대로",
    "고속도로",
    "나들목",
    "분기점",
)


class WikiNearbyProvider:
    """위키백과 '근처 문서'(geosearch)로 이름 있는 볼거리를 찾아요. 키 없이 무료, 반경 최대 10km.
    Overpass 서버가 바쁘거나 실패할 때 '이름 모를 장소' 대신 쓰는 예비 목록이에요."""

    def __init__(self, client: httpx.Client | None = None) -> None:
        self.client = client or httpx.Client(
            timeout=5, headers={"User-Agent": "pomotrip/1.0 (pomodoro walking app)"}
        )

    def find_places(self, ring: list[list[float]]) -> list[Place]:
        return []

    def find_around(self, lat: float, lon: float, radius_m: int) -> list[Place]:
        response = self.client.get(
            WIKI_GEOSEARCH,
            params={
                "action": "query",
                "list": "geosearch",
                "gscoord": f"{lat:.5f}|{lon:.5f}",
                "gsradius": max(10, min(radius_m, 10_000)),
                "gslimit": 200,
                "format": "json",
            },
        )
        response.raise_for_status()
        found = response.json().get("query", {}).get("geosearch", [])
        places = []
        for page in found:
            title = str(page.get("title", "")).split(" (")[0].strip()
            if len(title) < 2 or title.endswith(_NOT_A_SPOT):
                continue
            places.append(Place(title, "명소", page["lat"], page["lon"]))
        return places


class FallbackPlaces:
    """먼저 OpenStreetMap(Overpass)에서 찾고, 실패하거나 하나도 없으면 위키백과에서 찾아요."""

    def __init__(self, first: "PlaceProvider", backup: "PlaceProvider") -> None:
        self.first = first
        self.backup = backup

    def find_places(self, ring: list[list[float]]) -> list[Place]:
        return self.first.find_places(ring)

    def find_around(self, lat: float, lon: float, radius_m: int) -> list[Place]:
        try:
            found = self.first.find_around(lat, lon, radius_m)
        except httpx.HTTPError:
            found = []
        if found:
            return found
        return self.backup.find_around(lat, lon, radius_m)


def pick_destination(
    places: list[Place],
    origin_lat: float,
    origin_lon: float,
    ring: list[list[float]],
    rng: random.Random | None = None,
) -> Place:
    """범위 안 장소 중 '멀리 있는 편'에서 하나를 고릅니다. 없으면 범위 끝의 이름 없는 골목."""
    rng = rng or random.Random()
    for p in places:
        p.distance_m = round(haversine_m(origin_lat, origin_lon, p.lat, p.lon))
    if places:
        # 거리순으로 정렬한 뒤 먼 쪽 절반에서 고르면, 집중 시간을 꽉 채운 '여행' 느낌이 납니다.
        far_half = sorted(places, key=lambda p: p.distance_m)[len(places) // 2 :]
        return rng.choice(far_half)

    point = rng.choice(ring[:-1] or ring)
    lon, lat = point[0], point[1]
    # 범위 경계선 위는 애매하니 85% 지점으로 조금 당겨옵니다.
    lat = origin_lat + (lat - origin_lat) * 0.85
    lon = origin_lon + (lon - origin_lon) * 0.85
    distance = round(haversine_m(origin_lat, origin_lon, lat, lon))
    return Place("이름 모를 골목 끝", "미지의 장소", lat, lon, distance)


def pick_attraction(
    places: list[Place],
    origin_lat: float,
    origin_lon: float,
    radius_m: int,
    rng: random.Random | None = None,
) -> Place:
    """정한 거리 안의 명소 중 하나를 랜덤으로. 너무 가까운 곳(거리의 40% 미만)은 되도록 빼요.

    명소가 하나도 없으면 정한 거리의 70% 지점 아무 방향을 '이름 모를 장소'로 돌려줘요.
    """
    rng = rng or random.Random()
    for p in places:
        p.distance_m = round(haversine_m(origin_lat, origin_lon, p.lat, p.lon))
    inside = [p for p in places if 0 < p.distance_m <= radius_m]
    # 같은 이름(큰 공원의 여러 조각 등)은 한 번만
    unique = list({p.name: p for p in inside}.values())
    far = [p for p in unique if p.distance_m >= radius_m * 0.4]
    if far or unique:
        return rng.choice(far or unique)

    angle = rng.uniform(0, 2 * math.pi)
    dist = radius_m * 0.7
    lat = origin_lat + (dist * math.cos(angle)) / 111_320
    lon = origin_lon + (dist * math.sin(angle)) / (111_320 * math.cos(math.radians(origin_lat)))
    return Place("이름 모를 장소", "미지의 장소", lat, lon, round(dist))


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """두 좌표 사이의 직선 거리(미터)."""
    r = 6_371_000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def outer_ring(geojson: dict[str, Any]) -> list[list[float]]:
    """아이소크론 GeoJSON에서 바깥 경계선 좌표([경도, 위도] 목록)를 꺼냅니다."""
    geometry = geojson["features"][0]["geometry"]
    coords = geometry["coordinates"]
    if geometry["type"] == "MultiPolygon":
        coords = max(coords, key=lambda poly: len(poly[0]))
    return coords[0]


def _poly_string(ring: list[list[float]], max_points: int) -> str:
    # Overpass는 "위도 경도 위도 경도 ..." 형식. 점이 너무 많으면 요청이 길어지니 줄입니다.
    step = max(1, math.ceil(len(ring) / max_points))
    return " ".join(f"{pt[1]:.5f} {pt[0]:.5f}" for pt in ring[::step])


def _to_place(element: dict[str, Any], kinds: dict[tuple[str, str], str] = KINDS) -> Place | None:
    tags = element.get("tags", {})
    name = tags.get("name:ko") or tags.get("name")
    lat = element.get("lat") or element.get("center", {}).get("lat")
    lon = element.get("lon") or element.get("center", {}).get("lon")
    kind = next((label for (k, v), label in kinds.items() if tags.get(k) == v), None)
    if not (name and lat and lon and kind):
        return None
    return Place(name=name, kind=kind, lat=lat, lon=lon, name_en=tags.get("name:en", ""))
