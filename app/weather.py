"""지금 날씨: Open-Meteo (키 없이 무료). 같은 동네는 15분 동안 다시 묻지 않아요.

Open-Meteo가 막히면 (Render처럼 여러 서비스가 같은 IP를 쓰면 무료 한도에 걸리기도 해요)
노르웨이 기상청 MET Norway (역시 키 없이 무료)로 한 번 더 물어요.
"""

import logging
import time
from dataclasses import asdict, dataclass
from typing import Any

import httpx

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
MET_NO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"
# MET Norway 이용 규칙: 앱을 알아볼 수 있는 User-Agent가 꼭 있어야 해요
USER_AGENT = "pomotrip/1.0 (+https://github.com/keemsub/ppomo)"
log = logging.getLogger("pomotrip.weather")
CACHE_SECONDS = 15 * 60


@dataclass
class Weather:
    kind: str  # clear, cloudy, fog, rain, snow, storm
    label: str  # 화면에 보이는 말
    emoji: str
    temp: float
    is_day: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def describe(code: int) -> tuple[str, str, str]:
    """WMO 날씨 코드 → (종류, 한국어, 이모지)."""
    if code == 0:
        return "clear", "맑음", "☀️"
    if code in (1, 2):
        return "clear", "구름 조금", "🌤️"
    if code == 3:
        return "cloudy", "흐림", "☁️"
    if code in (45, 48):
        return "fog", "안개", "🌫️"
    if code in (71, 73, 75, 77, 85, 86):
        return "snow", "눈", "❄️"
    if code in (95, 96, 99):
        return "storm", "뇌우", "⛈️"
    if 51 <= code <= 82:
        return "rain", "비", "🌧️"
    return "cloudy", "흐림", "☁️"


def describe_met(symbol: str) -> tuple[str, str, str]:
    """MET Norway 날씨 기호 (예: partlycloudy_day, lightrain) → (종류, 한국어, 이모지)."""
    base = symbol.split("_")[0]
    if "thunder" in base:
        return "storm", "뇌우", "⛈️"
    if "snow" in base or "sleet" in base:
        return "snow", "눈", "❄️"
    if "rain" in base:
        return "rain", "비", "🌧️"
    if base == "fog":
        return "fog", "안개", "🌫️"
    if base == "clearsky":
        return "clear", "맑음", "☀️"
    if base in ("fair", "partlycloudy"):
        return "clear", "구름 조금", "🌤️"
    return "cloudy", "흐림", "☁️"


class OpenMeteoWeather:
    def __init__(self, client: httpx.Client | None = None) -> None:
        self.client = client or httpx.Client(timeout=8, headers={"User-Agent": USER_AGENT})
        self._cache: dict[tuple[float, float], tuple[float, Weather]] = {}

    def current(self, lat: float, lon: float) -> Weather:
        key = (round(lat, 1), round(lon, 1))  # 약 10km 단위로 같은 동네
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
            return hit[1]
        try:
            weather = self._open_meteo(key)
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
            # Render Logs에서 'weather' 로 찾으면 이유가 보여요 (예: 429 한도 초과)
            log.warning("open-meteo failed, trying met.no: %r", exc)
            weather = self._met_no(key)
        if len(self._cache) > 500:
            self._cache.clear()
        self._cache[key] = (time.monotonic(), weather)
        return weather

    def _open_meteo(self, key: tuple[float, float]) -> Weather:
        response = self.client.get(
            OPEN_METEO_URL,
            params={
                "latitude": key[0],
                "longitude": key[1],
                "current": "temperature_2m,weather_code,is_day",
                "timezone": "Asia/Seoul",
            },
        )
        response.raise_for_status()
        now = response.json()["current"]
        kind, label, emoji = describe(int(now["weather_code"]))
        if kind == "clear" and not now.get("is_day", 1):
            emoji = "🌙"
        return Weather(
            kind, label, emoji, round(float(now["temperature_2m"])), bool(now.get("is_day", 1))
        )

    def _met_no(self, key: tuple[float, float]) -> Weather:
        response = self.client.get(MET_NO_URL, params={"lat": key[0], "lon": key[1]})
        response.raise_for_status()
        first = response.json()["properties"]["timeseries"][0]["data"]
        temp = float(first["instant"]["details"]["air_temperature"])
        summary = (first.get("next_1_hours") or first.get("next_6_hours") or {}).get("summary", {})
        symbol = summary.get("symbol_code", "cloudy")
        if symbol.endswith("_night"):
            is_day = False
        elif symbol.endswith("_day"):
            is_day = True
        else:  # 기호에 낮·밤이 없으면 한국 시간 6시~18시를 낮으로 봐요
            is_day = 6 <= (time.gmtime().tm_hour + 9) % 24 < 18
        kind, label, emoji = describe_met(symbol)
        if kind == "clear" and not is_day:
            emoji = "🌙"
        return Weather(kind, label, emoji, round(temp), is_day)
