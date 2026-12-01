"""서버의 시작점. `uv run uvicorn app.main:app --reload` 로 실행합니다."""

import logging
import re
import time
from dataclasses import replace
from functools import lru_cache
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    RedirectResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.sessions import SessionMiddleware

from app.accounts import router as accounts_router
from app.auth import router as auth_router
from app.config import get_settings
from app.db import is_persistent
from app.flights import catalog as flight_catalog
from app.friends import catalog
from app.i18n import COOKIE as LANG_COOKIE
from app.i18n import browser_lang, dictionary, jinja_tr, localize, request_lang, tr
from app.isochrone import CachedProvider, DemoProvider, IsochroneProvider, OrsProvider
from app.journey import (
    FallbackGeocoder,
    Geocoder,
    NominatimGeocoder,
    OrsRouter,
    OsmFootRouter,
    PhotonGeocoder,
    Router,
)
from app.places import (
    FallbackPlaces,
    OverpassProvider,
    Place,
    PlaceProvider,
    WikiNearbyProvider,
    outer_ring,
    pick_attraction,
    pick_destination,
)
from app.shop import router as shop_router
from app.support import router as support_router
from app.support import support_context
from app.trains import catalog as train_catalog
from app.weather import OpenMeteoWeather
from app.wiki import WikiGuide

BASE_DIR = Path(__file__).parent
log = logging.getLogger("pomotrip")

app = FastAPI(title="Pomotrip")
settings = get_settings()
# 로그인 상태를 서명된 쿠키에 저장해요 (60일 유지)
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.secret_key,
    https_only=settings.cookie_secure,
    same_site="lax",
    max_age=60 * 60 * 24 * 60,
)


@app.middleware("http")
async def no_shared_cache(request: Request, call_next):
    """회원마다 다른 응답(로그인 정보, 기록, 주문)은 어디에도 저장(캐시)되지 않게 해요.

    중간에 있는 캐시 서버(CDN·프록시)가 한 사람의 /api/me 응답을 저장했다가
    다른 사람에게 보여 주면, 남의 계정으로 로그인된 것처럼 보일 수 있어요.
    """
    response = await call_next(request)
    path = request.url.path
    if path.startswith(("/api/", "/auth/")):
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Vary"] = "Cookie"
    elif path in ("/", "/en"):
        response.headers.setdefault("Cache-Control", "private, no-cache")
        response.headers["Vary"] = "Cookie, Accept-Language"
    return response


@app.exception_handler(StarletteHTTPException)
async def translated_error(request: Request, exc: StarletteHTTPException):
    """오류 문구(detail)를 화면 말(lang 쿠키)에 맞춰 바꿔요. 번역이 없으면 한국어 그대로."""
    detail = exc.detail
    if isinstance(detail, str):
        detail = tr(detail, request_lang(request))
    return JSONResponse({"detail": detail}, status_code=exc.status_code, headers=exc.headers)


app.include_router(accounts_router)
app.include_router(auth_router)
app.include_router(shop_router)
app.include_router(support_router)


app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
templates = Jinja2Templates(directory=BASE_DIR / "templates")
templates.env.globals["_"] = jinja_tr  # {{ _("한국어 문장") }} → 고른 말 (app/i18n.py)


@lru_cache
def get_provider() -> IsochroneProvider:
    settings = get_settings()
    if settings.ors_api_key:
        return CachedProvider(OrsProvider(settings.ors_api_key))
    return CachedProvider(DemoProvider(settings.walking_speed_kmh))


@lru_cache
def get_place_provider() -> PlaceProvider:
    return FallbackPlaces(OverpassProvider(), WikiNearbyProvider())


@lru_cache
def get_geocoder() -> Geocoder:
    return FallbackGeocoder(NominatimGeocoder(), PhotonGeocoder())


@lru_cache
def get_router() -> Router:
    settings = get_settings()
    return OrsRouter(settings.ors_api_key) if settings.ors_api_key else OsmFootRouter()


def site_url(request: Request) -> str:
    """검색엔진·미리보기 카드에 쓸 사이트 대표 주소 (끝의 / 없이)."""
    return (get_settings().site_url or str(request.base_url)).rstrip("/")


@app.get("/", response_class=HTMLResponse)
def index(request: Request):
    # 어떤 말로 보여 줄지: ?lang=ko(한/영 버튼) > 지난번에 본 말(쿠키) > 브라우저 언어.
    # 검색 로봇처럼 Accept-Language가 없으면 한국어 그대로 보여 줘요.
    if request.query_params.get("lang") != "ko":
        wanted = request.cookies.get(LANG_COOKIE) or browser_lang(
            request.headers.get("accept-language", "")
        )
        if wanted and wanted != "ko":
            query = f"?{request.url.query}" if request.url.query else ""
            return RedirectResponse(f"/en{query}", status_code=302)
    return _index(request, "ko")


@app.get("/en", response_class=HTMLResponse)
def index_en(request: Request):
    return _index(request, "en")


def _index(request: Request, lang: str):
    settings = get_settings()
    goatcounter = settings.goatcounter_code
    return templates.TemplateResponse(
        request,
        "index.html",
        {
            "lang": lang,
            "i18n": dictionary(lang),
            "friends": localize(catalog(), lang),
            "flights": localize(flight_catalog(), lang),
            "trains": localize(train_catalog(), lang),
            "site_url": site_url(request),
            "goatcounter": goatcounter if re.fullmatch(r"[a-z0-9-]+", goatcounter) else "",
            "ga_id": settings.ga_id(),
            "google_verify": settings.google_site_verification,
            "naver_verify": settings.naver_site_verification,
            **support_context(in_sheet=True),
        },
    )


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots(request: Request):
    rules = "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\n"
    return f"{rules}\nSitemap: {site_url(request)}/sitemap.xml\n"


@app.get("/sitemap.xml")
def sitemap(request: Request):
    base = site_url(request)
    urls = "".join(
        f"<url><loc>{base}{path}</loc></url>"
        for path in ("/", "/en", "/support", "/privacy", "/terms")
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>'
    )
    return Response(xml, media_type="application/xml")


@app.get("/privacy", response_class=HTMLResponse)
def privacy(request: Request):
    return templates.TemplateResponse(request, "privacy.html", _legal_context())


@app.get("/terms", response_class=HTMLResponse)
def terms(request: Request):
    return templates.TemplateResponse(request, "terms.html", _legal_context())


def _legal_context() -> dict:
    settings = get_settings()
    return {
        "contact_email": settings.contact_email,
        "analytics": bool(settings.goatcounter_code),
        "ga": bool(settings.ga_id()),
        "updated": "2026년 11월 28일",
    }


@app.get("/sw.js")
def service_worker():
    """앱 설치(PWA)용 서비스 워커. 사이트 전체를 맡도록 맨 앞 주소에서 내보내요."""
    return FileResponse(
        BASE_DIR / "static" / "sw.js",
        media_type="text/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/.well-known/assetlinks.json")
def assetlinks():
    """구글 플레이 앱(TWA)이 이 사이트의 주인임을 확인하는 파일."""
    settings = get_settings()
    if not (settings.android_package and settings.android_sha256):
        return []
    return [
        {
            "relation": ["delegate_permission/common.handle_all_urls"],
            "target": {
                "namespace": "android_app",
                "package_name": settings.android_package,
                "sha256_cert_fingerprints": [
                    fp.strip() for fp in settings.android_sha256.split(",") if fp.strip()
                ],
            },
        }
    ]


@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    # 무료 서버가 잠들지 않게 UptimeRobot이 5분마다 여기를 불러요 (HEAD 요청도 받아요)
    # db가 "temporary"면 Render에 DATABASE_URL이 없어서 서버가 다시 켜지면 로그인이 풀려요
    return {"status": "ok", "db": "persistent" if is_persistent() else "temporary"}


_error_times: list[float] = []


@app.post("/api/client-error", status_code=204)
async def client_error(request: Request):
    """휴대폰 화면에서 난 오류를 Render 로그(Logs 탭)에 남겨요. 개인 정보는 받지 않아요."""
    now = time.monotonic()
    _error_times[:] = [t for t in _error_times if now - t < 60]
    if len(_error_times) >= 30:  # 1분에 30개까지만 (로그가 넘치지 않게)
        return Response(status_code=204)
    _error_times.append(now)
    body = (await request.body())[:2000].decode("utf-8", "replace")
    log.warning("client error: %s", body.replace("\n", " | "))
    return Response(status_code=204)


@app.get("/api/isochrone")
def isochrone(
    lat: Annotated[float, Query(ge=-90, le=90, description="위도")],
    lon: Annotated[float, Query(ge=-180, le=180, description="경도")],
    provider: Annotated[IsochroneProvider, Depends(get_provider)],
    minutes: Annotated[int, Query(ge=5, le=60, description="집중 시간(분)")] = 25,
):
    return {
        "provider": provider.name,
        "minutes": minutes,
        "geojson": _isochrone(provider, lat, lon, minutes),
    }


@app.get("/api/trip")
def trip(
    lat: Annotated[float, Query(ge=-90, le=90, description="위도")],
    lon: Annotated[float, Query(ge=-180, le=180, description="경도")],
    provider: Annotated[IsochroneProvider, Depends(get_provider)],
    places: Annotated[PlaceProvider, Depends(get_place_provider)],
    request: Request,
    minutes: Annotated[int, Query(ge=5, le=60, description="집중 시간(분)")] = 25,
):
    """집중을 시작할 때 부르는 곳: 도보 범위 + 거북이가 도착할 '오늘의 여행지'."""
    geojson = _isochrone(provider, lat, lon, minutes)
    ring = outer_ring(geojson)
    try:
        candidates = places.find_places(ring)
    except httpx.HTTPError:
        candidates = []  # 장소 검색이 실패해도 여행은 계속됩니다.
    destination = pick_destination(candidates, lat, lon, ring)
    if request_lang(request) == "en" and destination.name_en:
        destination.name = destination.name_en
    return {
        "provider": provider.name,
        "minutes": minutes,
        "geojson": geojson,
        "destination": destination.to_dict(),
        "candidates": len(candidates),
    }


_ATTRACTION_CACHE: dict[tuple, tuple[float, list]] = {}
_ATTRACTION_TTL = 6 * 3600


def _cached_attractions(key: tuple) -> list[Place] | None:
    """같은 동네에서 찾아 둔 명소 목록. 같은 거리가 없으면 더 넓게 찾아 둔 목록을 빌려 써요.
    (예: 5km로 찾아 둔 게 있으면 3km 뽑기는 서버에 묻지 않고 바로. 고를 때 3km 밖은 빠져요.)"""
    now = time.monotonic()
    lat, lon, radius = key
    best = None
    for (c_lat, c_lon, c_radius), (at, places) in _ATTRACTION_CACHE.items():
        if (c_lat, c_lon) != (lat, lon) or c_radius < radius or now - at >= _ATTRACTION_TTL:
            continue
        if best is None or c_radius < best[0]:
            best = (c_radius, places)
    if best is None:
        return None
    return [replace(p, distance_m=0) for p in best[1]]


@app.get("/api/attraction")
def attraction(
    request: Request,
    lat: Annotated[float, Query(ge=-90, le=90, description="위도")],
    lon: Annotated[float, Query(ge=-180, le=180, description="경도")],
    places: Annotated[PlaceProvider, Depends(get_place_provider)],
    geocoder: Annotated[Geocoder, Depends(get_geocoder)],
    km: Annotated[float, Query(ge=0.5, le=30, description="이 거리 안에서 고를게요(km)")] = 3,
):
    """🎲 랜덤 명소: 지금 위치에서 정한 거리 안의 볼거리 하나."""
    lang = request_lang(request)
    radius = round(km * 1000)
    # 같은 동네(약 1km)·같은 거리면 6시간 동안 찾아 둔 명소 목록을 다시 써요 → 두 번째부터는 즉시
    key = (round(lat, 2), round(lon, 2), radius)
    cached = _cached_attractions(key)
    if cached is not None:
        candidates = cached
    else:
        try:
            candidates = places.find_around(lat, lon, radius)
            if candidates:
                if len(_ATTRACTION_CACHE) > 300:
                    _ATTRACTION_CACHE.clear()
                _ATTRACTION_CACHE[key] = (time.monotonic(), candidates)
                candidates = [replace(p, distance_m=0) for p in candidates]
        except httpx.HTTPError:
            candidates = []  # 장소 검색이 실패해도 어딘가로는 떠나요.
    destination = pick_attraction(candidates, lat, lon, radius)
    # 명소를 못 찾았으면 그 지점의 실제 지명(공원·건물·동네+길 이름)을 붙여요.
    # 바다·산 한가운데라 이름이 없으면 다른 방향으로 두 번 더 찾아봐요.
    for _ in range(3):
        if destination.kind != "미지의 장소":
            break
        try:
            name = geocoder.reverse(destination.lat, destination.lon, lang=lang)
        except (httpx.HTTPError, AttributeError, ValueError):
            name = None
        if name:
            destination.name = name
            destination.kind = "근처 장소"
        else:
            destination = pick_attraction([], lat, lon, radius)
    if lang == "en" and destination.name_en:
        destination.name = destination.name_en
    return {"destination": destination.to_dict(), "candidates": len(candidates), "km": km}


def _isochrone(provider: IsochroneProvider, lat: float, lon: float, minutes: int):
    try:
        return provider.get_isochrone(lat, lon, minutes)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="지도 API 호출에 실패했어요.") from exc


@app.get("/api/search")
def search(
    request: Request,
    q: Annotated[str, Query(min_length=1, max_length=100, description="찾을 장소 이름")],
    geocoder: Annotated[Geocoder, Depends(get_geocoder)],
):
    """목적지 검색. 예: 제주도, 남산타워, 집 근처 공원 이름"""
    lang = request_lang(request)
    try:
        results = geocoder.search(q, lang=lang)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="장소 검색에 실패했어요.") from exc
    return {"results": [r.to_dict() for r in results]}


@app.get("/api/route")
def route(
    from_lat: Annotated[float, Query(ge=-90, le=90)],
    from_lon: Annotated[float, Query(ge=-180, le=180)],
    to_lat: Annotated[float, Query(ge=-90, le=90)],
    to_lon: Annotated[float, Query(ge=-180, le=180)],
    router: Annotated[Router, Depends(get_router)],
):
    """출발지에서 목적지까지 가는 길. 먼 곳이어도 길 전체를 주고, 얼마나 갈지는 화면이 정해요."""
    return router.route((from_lat, from_lon), (to_lat, to_lon)).to_dict()


@lru_cache
def get_weather() -> OpenMeteoWeather:
    return OpenMeteoWeather()


@app.get("/api/weather")
def weather(
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
    source: Annotated[OpenMeteoWeather, Depends(get_weather)],
):
    """지금 날씨 (낮·밤과 함께 화면 분위기를 바꿔요)."""
    try:
        return source.current(lat, lon).to_dict()
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="날씨를 가져오지 못했어요.") from exc


@lru_cache
def get_wiki() -> WikiGuide:
    return WikiGuide()


@app.get("/api/place-info")
def place_info(
    request: Request,
    name: Annotated[str, Query(min_length=1, max_length=80)],
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
    guide: Annotated[WikiGuide, Depends(get_wiki)],
    wide: bool = False,
):
    """도착한 곳의 사진과 짧은 소개 (위키백과). 못 찾으면 info가 null이에요."""
    lang = request_lang(request)
    try:
        info = guide.lookup(name, lat, lon, wide, lang=lang)
    except (httpx.HTTPError, KeyError, ValueError):
        info = None
    return {"info": info.to_dict() if info else None}


@app.get("/api/friends")
def friends_catalog():
    """메인 캐릭터·배경 목록, 성장 단계, 발자국 코인 규칙."""
    return catalog()


@app.get("/api/config")
def config():
    """화면이 알아야 하는 설정값."""
    return {"walking_speed_kmh": get_settings().walking_speed_kmh}
