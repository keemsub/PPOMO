// Pomotrip 화면 코드
// 흐름: 목적지 정하기 → 집중 시작 → 캐릭터가 길을 따라 걸어감 → 집중이 끝나면 거기까지 기록
// 목적지가 멀면(예: 제주도) 여러 번 집중해서 조금씩 이어 걸어가요.

const FALLBACK = { lat: 37.5665, lon: 126.978 }; // 위치 권한이 없을 때: 서울시청
// 주소 끝에 ?fast=1 을 붙이면 1분이 1초로 줄어요 (테스트용)
const MS_PER_MINUTE = new URLSearchParams(location.search).has("fast") ? 1000 : 60000;
let WALK_KMH = 4.5; // 서버 설정(/api/config)으로 덮어써요

// 'cute'는 직접 만든 단순한 지도예요 (app/static/map/cute.json): 파스텔 색, 큰 길만, 도시 이름만.
const MAP_STYLES = [
  { id: "cute", name: T("귀여운"), url: "/static/map/cute.json", pitch: 40 },
  { id: "liberty", name: T("3D 거리"), url: "https://tiles.openfreemap.org/styles/liberty", pitch: 55 },
  { id: "positron", name: T("파스텔"), url: "https://tiles.openfreemap.org/styles/positron", pitch: 45 },
  { id: "bright", name: T("선명"), url: "https://tiles.openfreemap.org/styles/bright", pitch: 50 },
];

const $ = (id) => document.getElementById(id);
// 받침에 따라 조사를 골라요: josa("펭귄", "이", "가") → "이"
const josa = (word, withBatchim, without) => {
  if (LANG !== "ko") return ""; // 영어에는 조사가 없어요
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? withBatchim : without;
};
const iga = (w) => `${w}${josa(w, "이", "가")}`;
const wagwa = (w) => `${w}${josa(w, "과", "와")}`;
const RING = 2 * Math.PI * 92;

// ---------- 저장 (브라우저 localStorage) ----------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`walkmodoro:${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value, { sync = true } = {}) {
    try {
      localStorage.setItem(`walkmodoro:${key}`, JSON.stringify(value));
    } catch {
      // 시크릿 모드 등 저장이 막힌 곳에서는 조용히 넘어가요.
    }
    // 로그인 중이면 서버에도 저장해요 (잠깐 모았다가 한 번에)
    if (sync && key !== "syncedRev") scheduleSync();
  },
  keys(prefix) {
    try {
      return Object.keys(localStorage)
        .filter((k) => k.startsWith(`walkmodoro:${prefix}`))
        .map((k) => k.slice("walkmodoro:".length));
    } catch {
      return [];
    }
  },
};

let styleIndex = Math.max(0, MAP_STYLES.findIndex((s) => s.id === store.get("mapLook", "cute")));
// 걷기(walk)·비행기(fly)·기차(train)는 여정을 따로 저장해요. 바꿔도 다른 쪽 진행은 그대로예요.
const FLIGHTS = JSON.parse($("flight-catalog").textContent);
const TRAINS = JSON.parse($("train-catalog").textContent);
const TRAVEL_MODES = ["walk", "fly", "train"];
let travelMode = TRAVEL_MODES.includes(store.get("travelMode", "walk")) ? store.get("travelMode", "walk") : "walk";
const JOURNEY_KEYS = { walk: "journey", fly: "flight", train: "train" };
const journeyKey = () => JOURNEY_KEYS[travelMode];
let journey = store.get(journeyKey(), null);
const flying = () => travelMode === "fly";
// 비행기·기차처럼 '정해진 소요시간'만큼 타고 가는 모드
const riding = () => travelMode !== "walk";
const RIDES = {
  fly: { icon: "✈️", arrive: "🛬", noun: T("비행"), go: T("이륙"), origin: FLIGHTS.origin, modal: "fly-modal" },
  train: { icon: "🚄", arrive: "🚉", noun: T("기차"), go: T("출발"), origin: TRAINS.origin, modal: "train-modal" },
};
const ride = () => RIDES[travelMode];
// "어디까지 이어서 걸어요/날아요/달려요" (영어는 동사 위치가 달라서 문장째로 번역해요)
const keepGoingText = () =>
  T({ walk: "{name}까지 이어서 걸어요", fly: "{name}까지 이어서 날아요", train: "{name}까지 이어서 달려요" }[travelMode], { name: journey.name });
const PRESET_MINUTES = [25, 50];
const clampMinutes = (m) => Math.min(180, Math.max(1, Math.round(Number(m) || 25)));
let minutes = clampMinutes(store.get("minutes", 25));
// ---------- 내 친구: 메인 캐릭터와 성장 (목록·규칙은 서버의 app/friends.py, 그림은 friends.js) ----------
const CATALOG = JSON.parse($("friends-catalog").textContent);
const CHARACTERS = CATALOG.friends;
const BACKGROUNDS = Object.fromEntries(CATALOG.backgrounds.map((b) => [b.id, b]));
const GROWTH = CATALOG.growth_minutes; // 이만큼(분) 같이 집중하면 다음 단계
const SLOTS = [
  { id: "friends", name: T("친구") },
  { id: "color", name: T("배경") },
  { id: "shop", name: T("❄️ 한정") },
];
// 데려온 친구들 (새록이는 처음부터 함께)
let friendsOwned = store.get("friendsOwned", ["saerok"]);
if (!friendsOwned.includes("saerok")) friendsOwned = ["saerok", ...friendsOwned];
// 코인·선물로 모은 배경
let owned = store.get("owned", []);
// 돈으로 산 배경 (진짜 목록은 서버에 있고, 여기는 빨리 보여주려고 기억해 둔 것)
let paidOwned = store.get("paidItems", []);
const hasFriend = (f) => CATALOG.all_free || f.price === 0 || friendsOwned.includes(f.id);
let character = CHARACTERS.find((c) => c.id === store.get("character", "saerok") && hasFriend(c)) || CHARACTERS[0];
// 예전 아바타의 배경색(outfit.color)을 이어받아요
let background = store.get("background", store.get("outfit", {})?.color || "color-mint");
if (!BACKGROUNDS[background] || !hasItem(BACKGROUNDS[background])) background = "color-mint";
let coins = store.get("coins", null);
if (coins === null) {
  // 처음 만난 날: 지금까지 걸은 거리만큼 코인을 선물해요.
  const meters = store.keys("day:").reduce((sum, k) => sum + (store.get(k, {}).meters || 0), 0);
  coins = Math.floor(meters / CATALOG.meters_per_coin);
  store.set("coins", coins, { sync: false });
}
// 친구마다 같이 집중한 시간(분)과 걸은 거리(m). 처음이면 지금까지의 기록을 새록이에게 줘요.
let growth = store.get("growth", null);
if (growth === null) {
  const days = store.keys("day:").map((k) => store.get(k, {}));
  growth = {
    saerok: {
      minutes: days.reduce((sum, d) => sum + (d.minutes || 0), 0),
      meters: days.reduce((sum, d) => sum + (d.meters || 0), 0),
    },
  };
  store.set("growth", growth, { sync: false });
}
const growthOf = (id) => growth[id] || { minutes: 0, meters: 0 };
const stageFor = (min) => GROWTH.reduce((st, need, i) => (min >= need ? i : st), 0);
const stageOf = (id) => stageFor(growthOf(id).minutes);
let closetSlot = "friends";

let me = null; // 로그인 정보 (/api/me)
let syncTimer = null;

// ---------- 거리 계산 도우미 ----------
function haversine([lon1, lat1], [lon2, lat2]) {
  const r = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

// 경로를 '앞에서부터 몇 m 지점'으로 다룰 수 있게 누적 거리를 미리 계산해요.
function buildPath(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  const total = cum[cum.length - 1] || 0;
  return { coords, cum, total };
}

function pointAt(path, d) {
  const { coords, cum, total } = path;
  if (d <= 0 || coords.length < 2) return { point: coords[0], index: 0 };
  if (d >= total) return { point: coords[coords.length - 1], index: coords.length - 2 };
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (d - cum[lo]) / seg;
  const [a, b] = [coords[lo], coords[hi]];
  return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], index: lo };
}

function sliceTo(path, d) {
  const { point, index } = pointAt(path, d);
  return [...path.coords.slice(0, index + 1), point];
}

const formatDistance = (m) =>
  m >= 10000 ? `${(m / 1000).toFixed(0)}km` : m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`;

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const pad = (n) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(total % 60)}` : `${pad(m)}:${pad(total % 60)}`;
}

function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ ...FALLBACK, fallback: true });
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => resolve({ ...FALLBACK, fallback: true }),
      { timeout: 8000, maximumAge: 60000 },
    );
  });
}

async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return res.json();
}

// ---------- 지도 ----------
const map = new maplibregl.Map({
  container: "map",
  style: MAP_STYLES[styleIndex].url,
  center: [FALLBACK.lon, FALLBACK.lat],
  zoom: 15,
  pitch: MAP_STYLES[styleIndex].pitch,
  bearing: -12,
  attributionControl: { compact: true },
  maxPitch: 85,
});

const EMPTY_LINE = { type: "Feature", geometry: { type: "LineString", coordinates: [] } };
let path = journey ? buildPath(journey.route.coordinates) : null;

function addOverlays() {
  // 3D 건물: 스타일에 없으면 직접 추가해요.
  const style = map.getStyle();
  const has3d = style.layers.some((l) => l.type === "fill-extrusion");
  if (!has3d && style.sources.openmaptiles) {
    const firstLabel = style.layers.find((l) => l.type === "symbol")?.id;
    const cute = MAP_STYLES[styleIndex].id === "cute";
    map.addLayer(
      {
        id: "wm-buildings-3d",
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: cute ? 15.5 : 14,
        paint: {
          "fill-extrusion-color": cute ? "#f8e6d4" : "#efe7da",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.85,
        },
      },
      firstLabel,
    );
  }

  map.addSource("wm-route", { type: "geojson", data: EMPTY_LINE });
  map.addSource("wm-walked", { type: "geojson", data: EMPTY_LINE });
  map.addLayer({
    id: "wm-route",
    type: "line",
    source: "wm-route",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#3fae7c", "line-width": 5, "line-opacity": 0.35, "line-dasharray": [1, 1.6] },
  });
  map.addLayer({
    id: "wm-walked-glow",
    type: "line",
    source: "wm-walked",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffffff", "line-width": 11, "line-opacity": 0.9 },
  });
  map.addLayer({
    id: "wm-walked",
    type: "line",
    source: "wm-walked",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#3fae7c", "line-width": 6 },
  });
  drawJourney();
}
map.on("style.load", () => {
  for (const k of Object.keys(buildingOpacity)) delete buildingOpacity[k];
  for (const k of Object.keys(savedPaint)) delete savedPaint[k];
  try {
    addLandmarks();
  } catch {
    // 이 지도 모양에 명소 정보가 없으면 그냥 넘어가요
  }
  applyLabels();
  applyNightMap();
  applyProjection();
  addOverlays();
  applySky();
  if (streetOn()) setStreetBuildings(true);
});

// 지명 줄이기: '간단히'면 나라·도시 이름과 명소(공원·조형물·박물관 등)만 남기고 동네·가게·도로 이름은 숨겨요.
let labelMode = store.get("labels", "simple");
// 시·도는 늘 보여요 (state 도, city 시, town 작은 시·읍)
const KEEP_LABEL = /(country|continent|state|province|city|capital|town)/;
function applyLabels() {
  const style = map.getStyle?.();
  if (!style) return;
  for (const layer of style.layers) {
    if (layer.type !== "symbol" || layer.id.startsWith("wm-")) continue;
    const keep = labelMode === "all" || KEEP_LABEL.test(layer.id);
    map.setLayoutProperty(layer.id, "visibility", keep ? "visible" : "none");
  }
}

// ---------- 지도 꾸미기: 나무와 명소 아이콘 ----------
// 이모지를 그림으로 만들어 지도에 올려요. 공원 둘레엔 나무, 명소엔 아이콘과 이름이 보여요.
const LANDMARK_EMOJI = {
  tree: "🌳",
  monument: "🗿",
  museum: "🏛️",
  castle: "🏯",
  attraction: "🎡",
  zoo: "🦁",
  gallery: "🖼️",
  viewpoint: "🔭",
  fountain: "⛲",
  temple: "⛩️",
  stadium: "🏟️",
  park: "🌲",
};

function emojiImage(emoji, size = 64) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  g.font = `${size * 0.8}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(emoji, size / 2, size / 2 + size * 0.05);
  return g.getImageData(0, 0, size, size);
}

function addLandmarks() {
  const style = map.getStyle();
  const src = Object.entries(style.sources).find(([, v]) => v.type === "vector")?.[0];
  if (!src) return;
  const font = style.layers.find((l) => l.layout?.["text-font"])?.layout["text-font"] ?? ["Noto Sans Regular"];
  for (const [key, emoji] of Object.entries(LANDMARK_EMOJI)) {
    if (!map.hasImage(`wm-e-${key}`)) map.addImage(`wm-e-${key}`, emojiImage(emoji), { pixelRatio: 2 });
  }
  const before = style.layers.find((l) => l.type === "symbol")?.id;
  // 공원·숲 둘레를 따라 나무를 심어요 (가까이 볼 때만)
  map.addLayer(
    {
      id: "wm-trees",
      type: "symbol",
      source: src,
      "source-layer": "park",
      minzoom: 14,
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 70,
        "icon-image": "wm-e-tree",
        "icon-size": ["interpolate", ["linear"], ["zoom"], 14, 0.55, 18, 1.1],
        "icon-allow-overlap": false,
        "icon-padding": 4,
      },
    },
    before,
  );
  // 명소: 아이콘 + 이름 (OpenStreetMap의 poi 정보)
  const kind = [
    "match",
    ["get", "subclass"],
    ["monument", "memorial", "statue", "artwork", "sculpture"], "wm-e-monument",
    "viewpoint", "wm-e-viewpoint",
    "fountain", "wm-e-fountain",
    [
      "match",
      ["get", "class"],
      "museum", "wm-e-museum",
      "castle", "wm-e-castle",
      "attraction", "wm-e-attraction",
      "zoo", "wm-e-zoo",
      "art_gallery", "wm-e-gallery",
      "place_of_worship", "wm-e-temple",
      "stadium", "wm-e-stadium",
      "park", "wm-e-park",
      "",
    ],
  ];
  map.addLayer({
    id: "wm-landmarks",
    type: "symbol",
    source: src,
    "source-layer": "poi",
    minzoom: 13,
    filter: ["any",
      ["in", ["get", "class"], ["literal", ["museum", "castle", "attraction", "zoo", "art_gallery", "place_of_worship", "stadium", "park", "monument"]]],
      ["in", ["get", "subclass"], ["literal", ["monument", "memorial", "statue", "artwork", "sculpture", "viewpoint", "fountain"]]],
    ],
    layout: {
      "icon-image": kind,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 13, 0.7, 18, 1.15],
      "text-field": ["coalesce", ["get", "name:ko"], ["get", "name"]],
      "text-font": font,
      "text-size": 12,
      "text-offset": [0, 1.3],
      "text-anchor": "top",
      "text-max-width": 8,
      "text-optional": true,
      "symbol-sort-key": ["match", ["get", "class"], "attraction", 0, "museum", 1, "castle", 1, 5],
    },
    paint: {
      "text-color": "#4a3f35",
      "text-halo-color": "rgba(255,255,255,0.95)",
      "text-halo-width": 1.6,
    },
  });
}

// ---------- 선명한 밤 지도 ----------
// 어둡게 덮지 않고 지도 색 자체를 밤 색으로 바꿔요. 낮이 되면 원래 색으로 돌아가요.
const NIGHT = {
  background: "#141a3c",
  water: "#0d2552",
  green: "#16343a",
  land: "#1a2046",
  building: "#2c3266",
  road: "#384077",
  major: "#e2b25a",
  rail: "#4a5290",
  text: "#eef0ff",
  halo: "#0b1030",
};
const savedPaint = {};
function nightColorFor(layer) {
  const id = layer.id;
  if (layer.type === "background") return NIGHT.background;
  if (/water|ocean|river|lake/.test(id)) return NIGHT.water;
  if (/park|grass|wood|forest|landcover|scrub|wetland|green|pitch|golf/.test(id)) return NIGHT.green;
  if (/building/.test(id)) return NIGHT.building;
  if (/rail|transit|boundary/.test(id)) return NIGHT.rail;
  if (/motorway|trunk|primary/.test(id)) return NIGHT.major;
  if (/road|street|highway|path|bridge|tunnel|minor|service|track|secondary|tertiary/.test(id)) return NIGHT.road;
  return NIGHT.land;
}
const PAINT_PROP = { background: "background-color", fill: "fill-color", line: "line-color", "fill-extrusion": "fill-extrusion-color" };

function applyNightMap() {
  const style = map.getStyle?.();
  if (!style) return;
  const night = phase === "night";
  for (const layer of style.layers) {
    if (layer.id.startsWith("wm-") && layer.type !== "symbol") continue;
    const props = layer.type === "symbol" ? ["text-color", "text-halo-color"] : [PAINT_PROP[layer.type]].filter(Boolean);
    for (const prop of props) {
      const key = `${layer.id}|${prop}`;
      try {
        if (night) {
          if (!(key in savedPaint)) savedPaint[key] = map.getPaintProperty(layer.id, prop) ?? null;
          const color = layer.type === "symbol" ? (prop === "text-color" ? NIGHT.text : NIGHT.halo) : nightColorFor(layer);
          map.setPaintProperty(layer.id, prop, color);
        } else if (key in savedPaint) {
          map.setPaintProperty(layer.id, prop, savedPaint[key] ?? undefined);
          delete savedPaint[key];
        }
      } catch {
        // 바꿀 수 없는 층은 그대로 둬요
      }
    }
  }
}

// 하늘과 지평선 안개: 땅 가까이 기울였을 때 수평선이 자연스럽게 보여요.
function applySky() {
  if (!map.setSky) return;
  try {
    const p = PHASES[phase];
    const gloomy = ["cloudy", "rain", "storm", "fog", "snow"].includes(weatherNow?.kind);
    map.setSky({
      "sky-color": gloomy && phase === "day" ? "#cdd6df" : p.sky,
      "sky-horizon-blend": 0.6,
      "horizon-color": p.horizon,
      "horizon-fog-blend": weatherNow?.kind === "fog" ? 0.95 : 0.7,
      "fog-color": p.fog,
      "fog-ground-blend": weatherNow?.kind === "fog" ? 0.75 : 0.35,
      // 여행 모드에서 멀리 올라가면 지구 둘레에 푸른 대기가 보여요
      "atmosphere-blend": flying() ? ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 8, 0] : 0,
    });
  } catch {
    // 하늘을 지원하지 않는 환경이면 그냥 넘어가요.
  }
}

// 아래 카드에 가리지 않도록 지도의 '가운데'를 카드 위쪽으로 올려요.
function updatePadding() {
  // 지도 크게 보기에서는 아래 카드만큼 비워 두고, 집중 화면에서는 가운데 그대로
  const card = document.querySelector(".map-card");
  const mapView = document.body.classList.contains("view-map");
  const tabbar = document.querySelector(".tabbar").offsetHeight;
  const bottom = mapView ? card.offsetHeight + tabbar + 14 : 0;
  // 거리 시점에서는 캐릭터가 화면 아래쪽에 서고 앞길이 넓게 보이도록 위를 더 비워요.
  const top = streetOn() ? Math.round(innerHeight * 0.38) : 70;
  map.setPadding({ top, bottom, left: 0, right: 0 });
}
addEventListener("resize", updatePadding);

function setLine(id, coords) {
  const src = map.getSource(id);
  if (src) src.setData({ type: "Feature", geometry: { type: "LineString", coordinates: coords } });
}

// HTML로 만드는 지도 위 표시들
function walkerElement() {
  const el = document.createElement("div");
  el.className = "walker";
  el.innerHTML = '<div class="walker-body"></div><div class="walker-shadow"></div>';
  return el;
}
function pinElement(emoji, label) {
  const el = document.createElement("div");
  el.className = "pin";
  el.innerHTML = '<div class="pin-bubble"></div><div class="pin-emoji"></div>';
  el.querySelector(".pin-bubble").textContent = label;
  el.querySelector(".pin-emoji").textContent = emoji;
  return el;
}

const walkerEl = walkerElement();
const walker = new maplibregl.Marker({ element: walkerEl, anchor: "bottom" });
// 지도를 확대하면 길과 건물이 커지니 캐릭터도 같이 커져서 크기 비율이 비슷하게 보여요.
// 너무 작아지거나 화면을 덮지 않게 0.8배~2.2배 사이로 막아요. (거리 시점은 따로 크게)
function scaleWalker() {
  const k = Math.min(2.2, Math.max(0.8, 1 + (map.getZoom() - 15) * 0.3));
  walkerEl.style.setProperty("--walker-scale", k.toFixed(3));
}
map.on("zoom", scaleWalker);
scaleWalker();
const originEl = document.createElement("div");
originEl.className = "origin-dot";
const originMarker = new maplibregl.Marker({ element: originEl });
let destMarker = null;
let walkerShown = false;

function setWalker(lngLat, nextLngLat) {
  walker.setLngLat(lngLat);
  if (!walkerShown) {
    walker.addTo(map);
    walkerShown = true;
  }
  const body = walkerEl.querySelector(".walker-body");
  if (!body.firstChild) paintFigure(body);
  if (flying()) {
    // 비행기(와 뒤로 흐르는 구름)를 가는 방향으로 돌려요.
    if (nextLngLat) {
      const deg = bearingBetween(lngLat, nextLngLat) - map.getBearing();
      body.querySelector(".plane-wrap")?.style.setProperty("transform", `rotate(${deg}deg)`);
      $("fly-clouds").style.setProperty("--heading", `${deg}deg`);
    }
    return;
  }
  // 거리 시점에서는 늘 진행 방향을 보고 있으니 뒤집지 않아요.
  if (streetOn()) body.classList.remove("flip");
  // 위에서 볼 때는 오른쪽(동쪽)으로 갈 때 뒤집어서 가는 방향을 보게 해요.
  else if (nextLngLat) body.classList.toggle("flip", nextLngLat[0] > lngLat[0]);
}

function drawJourney() {
  if (!journey || !path) {
    setLine("wm-route", []);
    setLine("wm-walked", []);
    originMarker.remove();
    destMarker?.remove();
    walker.remove();
    walkerShown = false;
    return;
  }
  setLine("wm-route", path.coords);
  setLine("wm-walked", sliceTo(path, journey.walked_m));
  originMarker.setLngLat(path.coords[0]).addTo(map);
  destMarker?.remove();
  destMarker = new maplibregl.Marker({ element: pinElement(riding() ? ride().arrive : "🏁", journey.name), anchor: "bottom" })
    .setLngLat(path.coords[path.coords.length - 1])
    .addTo(map);
  const here = pointAt(path, journey.walked_m).point;
  const ahead = pointAt(path, journey.walked_m + 30).point;
  setWalker(here, ahead);
}

function focusWalker(animate = true) {
  if (!journey || !path || streetOn()) return;
  const here = pointAt(path, session ? liveMeters() : journey.walked_m).point;
  const s = MAP_STYLES[styleIndex];
  if (riding()) return flyCamera(animate);
  lastFollow = Date.now() + 1300; // 이 이동이 끝날 때까지 따라가기를 잠시 멈춰요
  map.easeTo({ center: here, zoom: 16.2, pitch: s.pitch, bearing: -12, duration: animate ? 1200 : 0 });
}

function overview() {
  if (!path) return;
  const bounds = path.coords.reduce(
    (b, c) => b.extend(c),
    new maplibregl.LngLatBounds(path.coords[0], path.coords[0]),
  );
  map.fitBounds(bounds, { padding: 40, pitch: 0, bearing: 0, maxZoom: 16 });
}

// ---------- 걷기 / 비행기 여행 ----------
function speedPerMin() {
  // 1분에 몇 m 가는지: 걷기는 걷는 속도, 비행은 실제 비행시간에 맞춘 속도
  if (riding() && journey?.flight_min) return journey.route.distance_m / journey.flight_min;
  return (WALK_KMH * 1000) / 60;
}

function saveJourney() {
  store.set(journeyKey(), journey);
}

// 비행 카메라: 출발 전엔 공항 활주로, 나는 중엔 지구본 위, 도착하면 도착 도시
const CRUISE_ZOOM = 2.3; // 지구가 둥글게 보이는 높이
const TRAIN_ZOOM = 9.2; // 기차는 창밖으로 도시와 산이 보이는 높이
const cruiseZoom = () => (flying() ? CRUISE_ZOOM : TRAIN_ZOOM);
let takeoffUntil = 0;
function flyCamera(animate = true) {
  if (!journey || !path || Date.now() < takeoffUntil) return;
  const d = session ? liveMeters() : journey.walked_m;
  const duration = animate ? 1600 : 0;
  lastFollow = Date.now() + duration + 100;
  if (d <= 0) {
    map.easeTo({ center: path.coords[0], zoom: flying() ? 12.6 : 14, pitch: 50, bearing: bearingBetween(path.coords[0], path.coords[Math.min(4, path.coords.length - 1)]), duration });
  } else if (d >= journey.route.distance_m - 1) {
    map.easeTo({ center: path.coords.at(-1), zoom: 10.5, pitch: 40, bearing: 0, duration });
  } else {
    map.easeTo({ center: pointAt(path, d).point, zoom: cruiseZoom(), pitch: flying() ? 0 : 35, bearing: 0, duration });
  }
}

// 활주로에서 출발해 하늘로 올라가며 지구가 보일 때까지 멀어져요.
// 시작 버튼을 누르는 순간 바로 떠올라요: 공항에서 점점 높이 올라가며 지구가 보일 때까지.
function takeOff() {
  $("status").textContent = flying()
    ? T("🛫 이륙! {name}까지 지구 위를 날아가요", { name: journey.name })
    : T("🚄 출발! {line} 타고 {name}까지 달려요", { line: journey.line, name: journey.name });
  lastFollow = Date.now() + 7000;
  takeoffUntil = Date.now() + 7000;
  document.body.classList.remove("takeoff");
  void document.body.offsetWidth; // 애니메이션을 처음부터 다시
  document.body.classList.add("takeoff");
  setTimeout(() => document.body.classList.remove("takeoff"), 6500);
  map.jumpTo({ center: path.coords[0], zoom: flying() ? 12.6 : 14, pitch: 45, bearing: 0 });
  map.flyTo({ center: pointAt(path, liveMeters() + speedPerMin() * 0.1).point, zoom: cruiseZoom(), pitch: flying() ? 0 : 35, bearing: 0, duration: flying() ? 6000 : 4000, curve: 1.3, essential: true });
}

function applyProjection() {
  try {
    map.setProjection({ type: flying() ? "globe" : "mercator" });
  } catch {
    // 오래된 브라우저에서는 평평한 지도로 그대로 보여요.
  }
}

function openDestPicker() {
  renderRandomKm();
  if (flying()) {
    renderFlights();
    return openModal("fly-modal");
  }
  if (riding()) {
    renderTrains();
    return openModal("train-modal");
  }
  openModal("dest-modal");
  if (!pickIsFresh()) prefetchAttraction(); // 고르는 동안 🎲 명소를 미리 찾아 둬요
}

// 인천에서 도시까지 지구 곡면을 따라 그린 하늘길. 날짜변경선을 넘어도 끊기지 않게 경도를 이어 붙여요.
function flightPath(from, to, steps = 256) {
  const rad = Math.PI / 180;
  const [lat1, lon1, lat2, lon2] = [from.lat * rad, from.lon * rad, to.lat * rad, to.lon * rad];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2));
  const coords = [];
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const a = Math.sin((1 - f) * d) / Math.sin(d);
    const b = Math.sin(f * d) / Math.sin(d);
    const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
    const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
    const z = a * Math.sin(lat1) + b * Math.sin(lat2);
    let lon = Math.atan2(y, x) / rad;
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) / rad;
    if (prev !== null) while (lon - prev > 180) lon -= 360;
    if (prev !== null) while (prev - lon > 180) lon += 360;
    prev = lon;
    coords.push([lon, lat]);
  }
  return coords;
}

function renderFlights() {
  const list = $("fly-list");
  list.innerHTML = "";
  for (const c of FLIGHTS.cities) {
    const li = document.createElement("li");
    const sessions = Math.max(1, Math.ceil(c.minutes / minutes));
    li.innerHTML =
      '<button type="button"><span class="fly-flag"></span><span class="fly-main"><b></b><span class="addr"></span></span><span class="fly-time"></span></button>';
    li.querySelector(".fly-flag").textContent = c.flag;
    li.querySelector("b").textContent = c.name;
    li.querySelector(".addr").textContent = `${c.country} · ${c.code} · ${T("{m}분 집중 {n}번", { m: minutes, n: sessions })}`;
    li.querySelector(".fly-time").textContent = formatMinutes(c.minutes);
    li.querySelector("button").addEventListener("click", () => setFlight(c));
    list.appendChild(li);
  }
}

function setFlight(city) {
  closeModal("fly-modal");
  const coords = flightPath(FLIGHTS.origin, city);
  const built = buildPath(coords);
  journey = {
    kind: "fly",
    name: city.name,
    country: city.country,
    flag: city.flag,
    code: city.code,
    flight_min: city.minutes,
    route: { coordinates: coords, distance_m: Math.round(built.total), mode: "flight" },
    walked_m: 0,
    createdAt: Date.now(),
  };
  path = built;
  saveJourney();
  drawJourney();
  fitTimerToJourney();
  renderJourney();
  setView("map", false);
  // 하늘길 전체를 먼저 보여주고, 출발할 공항으로 내려가요.
  setTimeout(overview, 450);
  setTimeout(() => !session && flyCamera(), 3200);
  const sessions = Math.ceil(city.minutes / minutes);
  $("status").textContent =
    sessions > 1
      ? T("✈️ {city}까지 {time} 비행! {m} 집중을 {n}번 하면 도착해요", { city: city.name, time: formatMinutes(city.minutes), m: formatMinutes(minutes), n: sessions })
      : T("✈️ {city}까지 {time} 비행! 시작 버튼을 누르면 이륙해요", { city: city.name, time: formatMinutes(city.minutes) });
}

function renderTrains() {
  const list = $("train-list");
  list.innerHTML = "";
  for (const r of TRAINS.routes) {
    const li = document.createElement("li");
    const sessions = Math.max(1, Math.ceil(r.minutes / minutes));
    li.innerHTML =
      '<button type="button"><span class="fly-flag">🚄</span><span class="fly-main"><b></b><span class="addr"></span></span><span class="fly-time"></span></button>';
    li.querySelector("b").textContent = r.name;
    li.querySelector(".addr").textContent = `${r.line} · ${r.stops.length - 2 > 0 ? T("{stops} 지나서", { stops: r.stops.slice(1, -1).join("·") }) : T("직행")}`;
    li.querySelector(".fly-time").textContent = formatMinutes(r.minutes);
    li.title = T("{m}분 집중 {n}번", { m: minutes, n: sessions });
    li.querySelector("button").addEventListener("click", () => setTrain(r));
    list.appendChild(li);
  }
}

function setTrain(r) {
  closeModal("train-modal");
  const built = buildPath(r.coords);
  journey = {
    kind: "train",
    name: r.name,
    line: r.line,
    flag: "🚄",
    code: r.stops.at(-1),
    stops: r.stops,
    flight_min: r.minutes,
    route: { coordinates: r.coords, distance_m: Math.round(built.total), mode: "rail" },
    walked_m: 0,
    createdAt: Date.now(),
  };
  path = built;
  saveJourney();
  drawJourney();
  fitTimerToJourney();
  renderJourney();
  setView("map", false);
  setTimeout(overview, 450);
  setTimeout(() => !session && flyCamera(), 3000);
  $("status").textContent = T("🚄 {line} 타고 {name}까지 {time}! 시작 버튼을 누르면 출발해요", { line: r.line, name: r.name, time: formatMinutes(r.minutes) });
}

// 목적지를 정하면 '도착까지 걸리는 시간'으로 타이머를 맞춰요 (최대 3시간, 넘으면 여러 번에 나눠 가요)
function fitTimerToJourney() {
  if (!journey || session) return;
  const left = journey.route.distance_m - journey.walked_m;
  if (left <= 0) return;
  setMinutes(Math.ceil(left / speedPerMin() - 0.01)); // 0.01은 소수점 오차로 1분 늘어나는 걸 막아요
}

function setTravelMode(mode) {
  if (session || mode === travelMode) return;
  saveJourney();
  travelMode = mode;
  store.set("travelMode", mode, { sync: false });
  journey = store.get(journeyKey(), null);
  path = journey ? buildPath(journey.route.coordinates) : null;
  if (riding() && streetMode) setStreetMode(false, false);
  document.body.classList.toggle("fly", flying());
  document.body.classList.toggle("train", travelMode === "train");
  document.body.classList.toggle("ride", riding());
  applyProjection();
  applySky();
  renderModeSwitch();
  if (walkerShown) paintFigure(walkerEl.querySelector(".walker-body"));
  drawJourney();
  renderJourney();
  resetClock();
  if (journey) {
    focusWalker();
    fitTimerToJourney();
  } else if (riding()) {
    const o = ride().origin;
    map.easeTo({ center: [o.lon, o.lat], zoom: flying() ? 11.5 : 13.5, pitch: 40, bearing: 0, duration: 1000 });
  }
  const empty = { walk: T("목적지를 정하고 집중을 시작해요"), fly: T("✈️ 어느 나라로 날아갈까요? 목적지를 골라 주세요"), train: T("🚄 서울역에서 어디로 갈까요? 목적지를 골라 주세요") };
  $("status").textContent = journey ? keepGoingText() : empty[travelMode];
  $("dest-flag").textContent = riding() ? ride().icon : "🏁";
}

function renderModeSwitch() {
  for (const b of document.querySelectorAll("#mode-switch .mode-card")) {
    const on = b.dataset.mode === travelMode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
    b.disabled = !!session;
  }
}

// 모드 카드를 누르면 그 모드로 바뀌고 지도에서 바로 보여줘요. 목적지가 없으면 고르는 창을 열어요.
function onModeTap(mode) {
  if (session) return;
  setTravelMode(mode);
  setView("map", false);
  if (!journey) setTimeout(openDestPicker, 350);
  else setTimeout(() => focusWalker(), 50);
}

// ---------- 🎧 배경 소리 ----------
let soundId = store.get("sound", null);
let soundVolume = store.get("soundVolume", 0.4);
Sound.setVolume(soundVolume);

function renderSound() {
  const on = Sound.playing();
  const info = Sound.SOUNDS.find((x) => x.id === on);
  $("sound-icon").textContent = info ? info.icon : "🎧";
  $("sound-label").textContent = info ? T("켜짐") : T("소리");
  $("sound-btn").classList.toggle("on", !!info);
  const box = $("sound-options");
  box.innerHTML = "";
  for (const opt of [{ id: null, icon: "🔇", name: T("끄기") }, ...Sound.SOUNDS]) {
    const b = document.createElement("button");
    b.className = `sound-option${opt.id === on ? " active" : ""}`;
    b.innerHTML = '<span class="sound-emoji"></span><span></span>';
    b.firstChild.textContent = opt.icon;
    b.lastChild.textContent = opt.name;
    b.addEventListener("click", () => chooseSound(opt.id));
    box.appendChild(b);
  }
  $("sound-volume").value = soundVolume;
}

function chooseSound(id) {
  soundId = id;
  store.set("sound", id, { sync: false });
  if (id) Sound.play(id);
  else Sound.stop();
  renderSound();
}

$("sound-btn").addEventListener("click", () => {
  renderSound();
  openModal("sound-modal");
});
$("sound-volume").addEventListener("input", (e) => {
  soundVolume = Number(e.target.value);
  store.set("soundVolume", soundVolume, { sync: false });
  Sound.setVolume(soundVolume);
});

// ---------- 🎲 랜덤 목적지 ----------
const RANDOM_KMS = [1, 3, 5, 10, 20];
let randomKm = store.get("randomKm", 3);
function renderRandomKm() {
  const box = $("random-km");
  box.innerHTML = "";
  for (const km of RANDOM_KMS) {
    const b = document.createElement("button");
    b.className = `chip${km === randomKm ? " active" : ""}`;
    b.textContent = `${km}km`;
    b.addEventListener("click", () => {
      randomKm = km;
      store.set("randomKm", km, { sync: false });
      prefetchAttraction();
      renderRandomKm();
    });
    box.appendChild(b);
  }
  const walkMin = Math.round((randomKm / WALK_KMH) * 60);
  $("btn-random").textContent = T("{km}km 안의 명소 뽑기 · 걸어서 최대 {time}", { km: randomKm, time: formatMinutes(walkMin) });
}

function rollDice() {
  if (session) return;
  if (flying()) {
    const choices = FLIGHTS.cities.filter((c) => c.name !== journey?.name);
    return setFlight(choices[Math.floor(Math.random() * choices.length)]);
  }
  if (riding()) {
    const choices = TRAINS.routes.filter((r) => r.name !== journey?.name);
    return setTrain(choices[Math.floor(Math.random() * choices.length)]);
  }
  randomDestination();
}

// ---------- 거리 걷기 시점 (3인칭) ----------
// 카메라를 땅 가까이 눕혀 캐릭터 뒤를 따라가고, 길이 꺾이면 카메라도 같이 돌아요.
let streetMode = store.get("streetMode", false);
let streetFrame = null;
let camBearing = null;
const STREET = { pitch: 78, zoom: 18.4 };
const streetOn = () => streetMode && document.body.classList.contains("view-map") && !!path;

// 두 지점 사이 방향(북쪽 0°, 시계 방향)
function bearingBetween([lon1, lat1], [lon2, lat2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// 지금 이 순간 걸은 거리 (타이머 틱보다 촘촘하게, 화면이 부드럽도록)
function liveMeters() {
  if (!session) return journey.walked_m;
  const remaining = ticker ? Math.max(0, session.endAt - Date.now()) : session.remainingMs;
  const elapsed = session.durationMs - remaining;
  return Math.min(session.targetM, session.startM + elapsed * session.speed);
}

// 걷는 중이거나 거리 시점이면 매 프레임 캐릭터(와 카메라)를 옮겨서 부드럽게 보여요.
const walkingNow = () => !!(session && ticker && path);
let userMovedAt = 0;
map.on("dragstart", () => (userMovedAt = Date.now()));
map.on("zoomstart", (e) => {
  if (e.originalEvent) userMovedAt = Date.now();
});
function ensureFrames() {
  if (!streetFrame && (streetOn() || walkingNow())) streetFrame = requestAnimationFrame(streetStep);
}

function streetStep() {
  streetFrame = null;
  if (!streetOn()) {
    if (!walkingNow()) return;
    const d = liveMeters();
    const here = pointAt(path, d).point;
    setWalker(here, pointAt(path, d + 30).point);
    setLine("wm-walked", sliceTo(path, d));
    // 위에서 볼 때도 카메라가 캐릭터를 살살 따라가요. 지도를 직접 움직였다면 4초 동안은 그대로 둬요.
    if ((riding() || document.body.classList.contains("view-map")) && Date.now() > Math.max(lastFollow, takeoffUntil) && Date.now() - userMovedAt > 4000) {
      const c = map.getCenter();
      map.jumpTo({ center: [c.lng + (here[0] - c.lng) * 0.06, c.lat + (here[1] - c.lat) * 0.06] });
    }
    streetFrame = requestAnimationFrame(streetStep);
    return;
  }
  const d = liveMeters();
  const here = pointAt(path, d).point;
  // 30m 앞을 보고 방향을 정하면 작은 꺾임에 카메라가 흔들리지 않아요.
  const ahead = pointAt(path, Math.min(path.total, d + 30)).point;
  const target = here[0] === ahead[0] && here[1] === ahead[1] ? camBearing ?? 0 : bearingBetween(here, ahead);
  if (camBearing === null) camBearing = target;
  const diff = ((target - camBearing + 540) % 360) - 180; // 가장 짧은 쪽으로 돌기
  camBearing = (camBearing + diff * 0.06 + 360) % 360;
  setWalker(here);
  if (session) setLine("wm-walked", sliceTo(path, d));
  map.jumpTo({ center: here, bearing: camBearing, pitch: STREET.pitch, zoom: STREET.zoom });
  streetFrame = requestAnimationFrame(streetStep);
}

function syncStreet() {
  const wasStreet = document.body.classList.contains("street");
  document.body.classList.toggle("street", streetOn());
  renderTabs();
  if (wasStreet !== streetOn()) {
    setStreetBuildings(streetOn());
    if (walkerShown) paintFigure(walkerEl.querySelector(".walker-body"));
  }
  if (streetOn() && !streetFrame) {
    camBearing = null;
    // 처음 들어갈 때는 부드럽게 내려앉고, 그다음부터 매 프레임 따라가요.
    const d = liveMeters();
    const here = pointAt(path, d).point;
    const ahead = pointAt(path, Math.min(path.total, d + 30)).point;
    camBearing = bearingBetween(here, ahead);
    updatePadding();
    map.easeTo({ center: here, bearing: camBearing, pitch: STREET.pitch, zoom: STREET.zoom, duration: 1400 });
    map.once("moveend", () => {
      if (streetOn() && !streetFrame) streetFrame = requestAnimationFrame(streetStep);
    });
  } else if (!streetOn()) {
    ensureFrames();
  }
}

// 거리 시점에서는 건물을 반투명하게 해서 캐릭터 뒤 건물이 시야를 가리지 않게 해요.
const buildingOpacity = {};
function setStreetBuildings(on) {
  const style = map.getStyle?.();
  if (!style) return;
  for (const layer of style.layers.filter((l) => l.type === "fill-extrusion")) {
    if (!(layer.id in buildingOpacity)) {
      buildingOpacity[layer.id] = map.getPaintProperty(layer.id, "fill-extrusion-opacity") ?? 1;
    }
    map.setPaintProperty(layer.id, "fill-extrusion-opacity", on ? 0.32 : buildingOpacity[layer.id]);
  }
}

function setStreetMode(on, refocus = true) {
  streetMode = on;
  store.set("streetMode", on, { sync: false });
  syncStreet();
  updatePadding();
  if (!on && refocus) focusWalker();
}

// ---------- 여정 표시 ----------
// 지도에서 목적지를 고르면 지도 카드에 '집중 시작' 버튼이 켜져요. 눌러야 타이머가 시작돼요.
function renderMapStart() {
  const btn = $("map-start");
  const ready = !!journey && journey.walked_m < journey.route.distance_m - 1;
  btn.hidden = !!session;
  btn.disabled = !ready;
  btn.textContent = ready
    ? `▶ ${T("{time} 집중 시작", { time: formatMinutes(minutes) })}${riding() ? ` · ${ride().go}` : ""}`
    : journey ? T("도착했어요! 새 목적지를 골라 주세요") : T("목적지를 먼저 골라 주세요");
}

function renderJourney(liveMeters) {
  renderMapStart();
  $("journey-flag").textContent = riding() ? ride().icon : "🏁";
  if (!journey) {
    $("dest-name").textContent = T("목적지를 정해 주세요");
    $("dest-pct").textContent = "";
    $("journey-name").textContent = T("목적지 없음");
    $("journey-mode").textContent = "";
    $("journey-text").textContent = T("돌아가서 목적지를 정해 주세요");
    $("journey-bar").style.width = "0";
    if (!running()) $("clock-sub").textContent = T("집중 준비");
    return;
  }
  const walkedM = liveMeters ?? journey.walked_m;
  const pct = Math.min(100, (walkedM / journey.route.distance_m) * 100 || 0);
  const pctText = `${pct.toFixed(pct < 1 ? 1 : 0)}%`;
  const left = Math.max(0, journey.route.distance_m - walkedM);
  $("dest-name").textContent = journey.name;
  $("dest-pct").textContent = left <= 0 ? T("도착") : pctText;
  if (riding()) {
    const total = journey.flight_min;
    const done = walkedM / speedPerMin();
    $("journey-name").textContent = flying() ? `${journey.name} (${journey.code})` : T("{name}역", { name: journey.name });
    $("journey-flag").textContent = journey.flag;
    $("journey-bar").style.width = `${pct}%`;
    $("journey-mode").textContent = flying()
      ? `✈️ ${FLIGHTS.origin.name} → ${journey.flag} ${journey.name}`
      : `🚄 ${journey.line} · ${TRAINS.origin.name} → ${journey.name}`;
    $("journey-text").textContent =
      left <= 0 ? T("도착했어요! 다음 여행지를 골라 볼까요?") : T("{noun} {total} 중 {done} · {pct}", { noun: ride().noun, total: formatMinutes(total), done: formatMinutes(Math.floor(done)), pct: pctText });
    if (!running()) {
      const leftMin = Math.ceil(left / speedPerMin());
      $("clock-sub").textContent = left > 0 ? T("이번 집중으로 {time} {noun}", { time: formatMinutes(Math.min(minutes, leftMin)), noun: ride().noun }) : T("도착 완료");
    }
    return;
  }
  $("journey-name").textContent = journey.name;
  $("journey-bar").style.width = `${pct}%`;
  $("journey-text").textContent =
    left <= 0
      ? T("도착했어요! 새 목적지를 정해 볼까요?")
      : T("{total} 중 {done} · {pct}", { total: formatDistance(journey.route.distance_m), done: formatDistance(walkedM), pct: pctText });
  $("journey-mode").textContent =
    journey.route.mode === "road" ? T("{who} 가는 길", { who: wagwa(character.name) }) : T("{who} 가는 길 · 직선", { who: wagwa(character.name) });
  const sessionM = speedPerMin() * minutes;
  if (!running()) {
    $("clock-sub").textContent = left > 0 ? T("이번 집중으로 {dist}", { dist: formatDistance(Math.min(sessionM, left)) }) : T("도착 완료");
  }
}

function todayRecord() {
  return store.get(`day:${new Date().toLocaleDateString("sv-SE")}`, { minutes: 0, meters: 0, sessions: 0 });
}

function renderToday() {
  const today = todayRecord();
  $("stat-minutes").textContent = T("{m}분", { m: today.minutes });
  $("stat-meters").textContent = formatDistance(today.meters);
  $("stat-sessions").textContent = T("{n}번", { n: today.sessions ?? Math.round(today.minutes / 25) });
}

// 배경: 코인 배경은 코인으로, 시즌 한정(원으로 사는 것)과 쉬는 시간 선물은 따로 가져야 써요.
// app/friends.py의 ALL_ITEMS_FREE를 켜면 코인 배경과 친구를 모두 무료로 쓸 수 있어요.
function hasItem(item) {
  if (item.krw > 0) return paidOwned.includes(item.id);
  if (item.gift) return owned.includes(item.id);
  return CATALOG.all_free || item.price === 0 || owned.includes(item.id);
}

const friendArt = (id, stage = stageOf(id)) => Friends.svg(id, stage);
const stageName = (f, stage = stageOf(f.id)) => f.stages[stage];

// 메인 캐릭터를 그려요. 크기는 글자 크기(em)를 따라가요.
function paintFigure(el) {
  el.classList.add("figure");
  if (el.classList.contains("walker-body") && flying()) {
    el.innerHTML = '<span class="plane-wrap"><span class="trail"></span><span class="plane">✈️</span></span>';
    return;
  }
  if (el.classList.contains("walker-body") && riding()) {
    el.innerHTML = '<span class="train-car">🚄</span>';
    return;
  }
  el.innerHTML = friendArt(character.id);
}

function renderCharacter() {
  for (const id of ["hero-avatar", "closet-preview"]) {
    const box = $(id);
    paintBackground(box, background);
    box.innerHTML = '<span class="hero-char"></span>';
    paintFigure(box.firstChild);
  }
  if (walkerShown) paintFigure(walkerEl.querySelector(".walker-body"));
  $("coin-count").textContent = coins.toLocaleString();
}

// 배경색과 무늬(눈송이 등)를 칠해요
function paintBackground(el, id) {
  const bg = BACKGROUNDS[id] || BACKGROUNDS["color-mint"];
  el.style.setProperty("--av-color", bg.color);
  el.classList.add("pattern-host");
  if (bg.pattern) el.dataset.pattern = bg.pattern;
  else delete el.dataset.pattern;
}
const swatchHTML = (id) => `<span class="swatch"${BACKGROUNDS[id]?.pattern ? ` data-pattern="${BACKGROUNDS[id].pattern}"` : ""} style="--av-color:${BACKGROUNDS[id]?.color}"></span>`;

// 다음 단계까지 얼마나 왔는지 (0~1)와 남은 분
function growthProgress(id) {
  const min = growthOf(id).minutes;
  const stage = stageFor(min);
  if (stage >= GROWTH.length - 1) return { stage, pct: 1, left: 0 };
  const from = GROWTH[stage];
  const to = GROWTH[stage + 1];
  return { stage, pct: (min - from) / (to - from), left: Math.ceil(to - min) };
}

function renderGrowth() {
  const f = character;
  const g = growthOf(f.id);
  const { stage, pct, left } = growthProgress(f.id);
  $("grow-name").textContent = f.name;
  $("grow-stage").textContent = T("{n}단계 · {stage}", { n: stage + 1, stage: stageName(f, stage) });
  $("grow-fill").style.width = `${Math.round(pct * 100)}%`;
  $("grow-next").textContent =
    stage >= GROWTH.length - 1
      ? T("다 자랐어요! 앞으로도 함께 걸어요")
      : T("다음 단계 '{next}'까지 {time}", { next: stageName(f, stage + 1), time: formatMinutes(left) });
  $("grow-total").textContent = T("같이 집중 {time} · 걸은 거리 {dist}", { time: formatMinutes(Math.round(g.minutes)), dist: formatDistance(g.meters) });
  // 자라는 단계 미리보기: 아직 안 된 단계는 흐리게
  const steps = $("grow-steps");
  steps.innerHTML = "";
  GROWTH.forEach((need, i) => {
    const step = document.createElement("div");
    step.className = `grow-step${i <= stage ? " reached" : ""}${i === stage ? " now" : ""}`;
    step.innerHTML = `<span class="grow-step-art">${friendArt(f.id, i)}</span><span class="grow-step-name"></span><span class="grow-step-need"></span>`;
    step.querySelector(".grow-step-name").textContent = stageName(f, i);
    step.querySelector(".grow-step-need").textContent = i === 0 ? T("처음") : formatMinutes(need);
    steps.appendChild(step);
  });
}

function renderCloset() {
  renderGrowth();
  $("closet-coins").textContent = coins.toLocaleString();
  $("closet-free").hidden = !CATALOG.all_free;
  const tabs = $("slot-tabs");
  tabs.innerHTML = "";
  for (const slot of SLOTS) {
    const btn = document.createElement("button");
    btn.className = `chip${slot.id === closetSlot ? " active" : ""}${slot.id === "shop" ? " season" : ""}`;
    btn.textContent = slot.name;
    btn.addEventListener("click", () => {
      closetSlot = slot.id;
      renderCloset();
    });
    tabs.appendChild(btn);
  }
  $("closet-hint").textContent = {
    friends: T("친구마다 같이 집중한 시간만큼 따로 자라요. 새 친구는 🐾 코인으로 데려와요."),
    color: T("캐릭터 뒤 동그라미 색이에요."),
    shop: T("겨울에만 만나는 배경이에요. 한 번 사면 계속 써요."),
  }[closetSlot];

  const grid = $("item-grid");
  grid.innerHTML = "";
  grid.classList.toggle("friends", closetSlot === "friends");
  $("shop-banner").hidden = closetSlot !== "shop";
  if (closetSlot === "shop") renderShopBanner();
  if (closetSlot === "friends") {
    for (const f of CHARACTERS) {
      const mine = hasFriend(f);
      const now = f.id === character.id;
      const btn = document.createElement("button");
      btn.dataset.id = f.id;
      btn.className = `item friend${now ? " active" : ""}${mine ? "" : " locked"}`;
      btn.innerHTML = '<span class="item-icon friend-art"></span><span class="name"></span><span class="tag"></span>';
      btn.querySelector(".item-icon").innerHTML = friendArt(f.id, mine ? stageOf(f.id) : 0);
      btn.querySelector(".name").textContent = f.name;
      btn.querySelector(".tag").textContent = now
        ? T("함께해요")
        : mine
          ? T("{n}단계", { n: stageOf(f.id) + 1 })
          : `🐾 ${f.price}`;
      btn.addEventListener("click", () => chooseFriend(f, mine));
      grid.appendChild(btn);
    }
    return;
  }
  const items = CATALOG.backgrounds.filter((b) => (closetSlot === "shop" ? b.krw > 0 : !b.krw));
  for (const item of items) {
    const btn = document.createElement("button");
    btn.dataset.id = item.id;
    const worn = background === item.id;
    const mine = hasItem(item);
    btn.className = `item${worn ? " active" : ""}${mine ? "" : " locked"}${item.krw ? " paid" : ""}${item.gift ? " gift" : ""}`;
    btn.innerHTML = '<span class="item-icon swatch"></span><span class="name"></span><span class="tag"></span>';
    paintBackground(btn.querySelector(".item-icon"), item.id);
    btn.querySelector(".name").textContent = item.name;
    btn.querySelector(".tag").textContent = worn
      ? T("쓰는 중")
      : mine
        ? T("고르기")
        : item.krw
          ? won(item.krw)
          : item.gift
            ? T("🎁 선물")
            : `🐾 ${item.price}`;
    btn.addEventListener("click", () => chooseItem(item, mine));
    grid.appendChild(btn);
  }
}

function chooseFriend(f, mine) {
  if (!mine) {
    if (coins < f.price) return flash(f.id, T("🐾 {n}개 더", { n: f.price - coins }));
    coins -= f.price;
    friendsOwned = [...friendsOwned, f.id];
    store.set("coins", coins);
    store.set("friendsOwned", friendsOwned);
    confetti([f.emoji, "✨", "🐾"]);
    track(`friend-join/${f.id}`);
  }
  character = f;
  store.set("character", f.id);
  renderCharacter();
  renderCloset();
  renderJourney();
  $("status").textContent = `${f.emoji} ${f.line}`;
}

function chooseItem(item, mine) {
  if (!mine) {
    if (item.krw) return openBuy(`item:${item.id}`);
    if (item.gift) {
      $("status").textContent = T("🎨 {name} 집중을 마친 뒤 쉬는 시간에 받을 수 있는 선물이에요", { name: item.name + josa(item.name, "은", "는") });
      return flash(item.id, T("쉬는 시간에 🎁"));
    }
    if (coins < item.price) {
      return flash(item.id, T("🐾 {n}개 더", { n: item.price - coins }));
    }
    coins -= item.price;
    owned = [...owned, item.id];
    store.set("coins", coins);
    store.set("owned", owned);
    confetti(["🎨", "✨", "🐾"]);
  }
  setBackground(item.id);
  renderCloset();
}

function setBackground(id) {
  background = id;
  store.set("background", id);
  renderCharacter();
}

// ---------- 상점 (시즌 한정 배경) ----------
// 상품과 가격은 서버(app/shop.py)가 정해요. 결제를 마치면 배경이 계정에 남아요.
let shop = null;
let buying = null; // 지금 사려는 상품
const won = (n) => T("{n}원", { n: n.toLocaleString() });

// 방문 통계(GoatCounter, 구글 애널리틱스)를 켜 두었다면 주요 행동 횟수를 세요. 개인 정보는 안 보내요.
// 이름은 "buy-done/상품" 처럼 써요. GA4에는 buy_done 이벤트 + item=상품 으로 가요.
function track(name, params = {}) {
  try {
    window.goatcounter?.count?.({ path: `event/${name}`, title: name, event: true });
  } catch {
    // 통계가 꺼져 있으면 그냥 넘어가요
  }
  try {
    if (typeof window.gtag !== "function") return;
    const [event, ...rest] = name.split("/");
    const extra = rest.length ? { item: rest.join("/") } : {};
    window.gtag("event", event.replaceAll("-", "_"), { ...extra, ...params });
  } catch {
    // 통계가 꺼져 있으면 그냥 넘어가요
  }
}

async function postJSON(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.detail || `${path} → ${res.status}`), { status: res.status });
  return data;
}

function setPaidOwned(list) {
  paidOwned = list;
  store.set("paidItems", list, { sync: false });
}

async function loadShop() {
  try {
    shop = await api("/api/shop");
  } catch {
    return;
  }
  if (shop.logged_in) setPaidOwned(shop.owned);
  if (!$("closet-modal").hidden) renderCloset();
}

function renderShopBanner() {
  const box = $("shop-banner");
  const bundle = shop?.products.find((p) => p.id.startsWith("bundle:"));
  box.hidden = !bundle;
  if (!bundle) return;
  const mine = bundle.items.every((id) => paidOwned.includes(id));
  box.innerHTML =
    '<div class="bundle-art"></div><div class="bundle-body"><p class="bundle-name"></p><p class="bundle-note"></p></div><button class="bundle-buy"></button>';
  box.querySelector(".bundle-art").innerHTML = bundle.items.map(swatchHTML).join("");
  box.querySelector(".bundle-name").textContent = `${bundle.icon} ${T(bundle.name)}`;
  box.querySelector(".bundle-note").textContent = T(bundle.note, bundle.note_vars);
  const btn = box.querySelector(".bundle-buy");
  btn.textContent = mine ? T("모두 가졌어요") : won(bundle.krw);
  btn.disabled = mine;
  btn.addEventListener("click", () => openBuy(bundle.id));
}

function openBuy(productId) {
  const product = shop?.products.find((p) => p.id === productId);
  if (!product) {
    $("status").textContent = T("상점을 불러오는 중이에요. 잠시 뒤에 다시 눌러 주세요.");
    loadShop();
    return;
  }
  buying = product;
  track(`shop-view/${product.id}`);
  // 산 배경 위에 지금 친구를 올려 미리 보여줘요
  const art = $("buy-art");
  paintBackground(art, product.items[0]);
  art.innerHTML = friendArt(character.id);
  $("buy-season").textContent = product.season_name ? `❄️ ${T(product.season_name)}` : "";
  $("buy-name").textContent = `${product.icon} ${T(product.name)}`;
  $("buy-note").textContent =
    (product.note && T(product.note, product.note_vars)) || T("한 번 사면 계속 쓸 수 있어요. 휴대폰을 바꿔도 계정에 남아요.");
  $("buy-items").innerHTML =
    product.items.length > 1 ? product.items.map(swatchHTML).join("") : "";
  $("buy-test").hidden = !shop.payments.test_mode;
  $("buy-error").hidden = true;
  const loggedIn = Boolean(me?.user);
  $("buy-login").hidden = loggedIn;
  $("buy-ok").hidden = !loggedIn;
  $("buy-ok").disabled = false;
  $("buy-ok").textContent = T("{price} 결제하기", { price: won(product.krw) });
  if (!loggedIn) {
    const links = $("buy-login-links");
    links.innerHTML = "";
    for (const id of me?.providers || []) {
      const button = loginButton(id);
      if (button) links.appendChild(button);
    }
    $("buy-login-text").textContent = me?.providers?.length
      ? T("산 배경은 계정에 저장돼요. 먼저 로그인해 주세요.")
      : T("로그인이 아직 준비되지 않아 지금은 살 수 없어요.");
  }
  openModal("buy-modal");
}

async function confirmBuy() {
  if (!buying) return;
  const product = buying;
  $("buy-ok").disabled = true;
  $("buy-ok").textContent = T("결제하는 중...");
  track(`buy-start/${product.id}`);
  try {
    const order = await postJSON("/api/shop/orders", { product_id: product.id });
    // 결제 회사 화면이 들어갈 자리예요. test 결제는 돈이 안 나가서 바로 확인으로 넘어가요.
    const done = await postJSON(`/api/shop/orders/${order.order_id}/confirm`, { payment_key: "test" });
    setPaidOwned(done.owned);
  } catch (err) {
    $("buy-error").textContent = err.status === 409 ? T("이미 가지고 있어요.") : err.message || T("결제가 안 됐어요. 잠시 뒤에 다시 해 주세요.");
    $("buy-error").hidden = false;
    $("buy-ok").disabled = false;
    $("buy-ok").textContent = T("{price} 결제하기", { price: won(product.krw) });
    return;
  }
  track(`buy-done/${product.id}`);
  setBackground(product.items[0]);
  closeModal("buy-modal");
  renderCloset();
  confetti([product.icon, "❄️", "✨"]);
  $("status").textContent = T("{name} 갖게 됐어요. 고마워요!", { name: T(product.name) + josa(product.name, "을", "를") });
}
$("buy-ok").addEventListener("click", confirmBuy);

// ---------- 쉬는 시간 선물 (보상형 광고) ----------
// 집중을 마친 뒤 쉬는 화면에서만 보여요. 집중하는 동안에는 절대 광고가 안 나와요.
const todayKey = () => new Date().toLocaleDateString("sv-SE");
function adsWatchedToday() {
  const rec = store.get("adDay", null);
  return rec && rec.date === todayKey() ? rec.count : 0;
}

function renderGiftCard() {
  const card = $("done-gift");
  const ads = shop?.ads;
  const limit = ads?.daily_limit ?? 0;
  const left = limit - adsWatchedToday();
  card.hidden = !ads || limit <= 0 || ads.provider === "off";
  if (card.hidden) return;
  card.classList.remove("opened");
  $("gift-art").textContent = "🎁";
  $("gift-wear").hidden = true;
  if (left <= 0) {
    $("gift-title").textContent = T("오늘의 선물은 다 받았어요");
    $("gift-text").textContent = T("내일 쉬는 시간에 또 만나요.");
    $("gift-watch").hidden = true;
    return;
  }
  $("gift-title").textContent = T("쉬는 동안 선물 상자 열기");
  $("gift-text").textContent = T("짧은 광고를 보면 배경 선물을 하나 받아요 · 오늘 {n}번 남았어요", { n: left });
  $("gift-watch").hidden = false;
  $("gift-watch").disabled = false;
}

async function watchGiftAd() {
  $("gift-watch").disabled = true;
  track("ad-start");
  const watched = await Ads.showRewarded(shop.ads);
  if (!watched) {
    $("gift-watch").disabled = false;
    $("gift-text").textContent = T("끝까지 보면 선물을 받을 수 있어요. 언제든 다시 눌러요.");
    return;
  }
  track("ad-done");
  store.set("adDay", { date: todayKey(), count: adsWatchedToday() + 1 }, { sync: false });
  const pool = CATALOG.backgrounds.filter((i) => i.gift && !owned.includes(i.id));
  const card = $("done-gift");
  card.classList.add("opened");
  $("gift-watch").hidden = true;
  if (pool.length) {
    const item = pool[Math.floor(Math.random() * pool.length)];
    owned = [...owned, item.id];
    store.set("owned", owned);
    $("gift-art").innerHTML = swatchHTML(item.id);
    $("gift-title").textContent = T("🎨 {name} 배경을 받았어요!", { name: item.name });
    $("gift-text").textContent = T("내 친구 → 배경에서 언제든 바꿀 수 있어요.");
    $("gift-wear").hidden = false;
    $("gift-wear").onclick = () => {
      setBackground(item.id);
      $("gift-wear").hidden = true;
      $("gift-text").textContent = T("바꿨어요. 잘 어울려요!");
    };
    confetti(["🎨", "🎁", "✨"]);
  } else {
    coins += CATALOG.gift_coins;
    store.set("coins", coins);
    renderCharacter();
    $("gift-title").textContent = T("🐾 발자국 코인 +{n}", { n: CATALOG.gift_coins });
    $("gift-text").textContent = T("선물 배경을 모두 모아서 코인으로 드렸어요.");
    confetti(["🐾", "🎁", "✨"]);
  }
}
$("gift-watch").addEventListener("click", watchGiftAd);

// ---------- 도착한 곳 소개 ----------
// 도착하면 그곳의 사진과 짧은 소개를 보여줘요 (위키백과). 못 찾으면 귀여운 그림과 한마디만 보여줘요.
async function showPlaceCard(place, end) {
  const card = $("done-place");
  card.hidden = !place;
  if (!place) return;
  const img = $("place-img");
  const link = $("place-link");
  const emoji = place.kind === "train" ? "🚉" : place.flag || "📍";
  img.hidden = true;
  link.hidden = true;
  card.classList.add("loading");
  $("place-emoji").textContent = emoji;
  $("place-title").textContent = place.name;
  $("place-text").textContent = T("이곳의 이야기를 찾고 있어요...");
  const wide = riding() ? "&wide=true" : "";
  let info = null;
  // 지도에서 직접 찍은 곳("내가 고른 곳")은 이름이 없어서 찾지 않아요
  if (place.name !== T("내가 고른 곳")) {
    try {
      const q = `name=${encodeURIComponent(place.name)}&lat=${end[1]}&lon=${end[0]}${wide}`;
      info = (await api(`/api/place-info?${q}`)).info;
    } catch {
      // 인터넷이 안 되면 그림과 한마디만 보여줘요
    }
  }
  card.classList.remove("loading");
  if (!info) {
    const about = place.address ? `${place.address} · ` : "";
    $("place-text").textContent = about + T("아직 사진과 소개가 없는 곳이에요. 언젠가 진짜로 와 볼까요? 🌿");
    return;
  }
  $("place-title").textContent = info.title;
  $("place-text").textContent = info.text;
  link.href = info.url;
  link.hidden = false;
  if (info.image) {
    img.onload = () => (img.hidden = false);
    img.onerror = () => (img.hidden = true);
    img.src = info.image;
    img.alt = T("{title} 사진 (위키백과)", { title: info.title });
  }
}

// 살 수 없는 아이템을 누르면 잠깐 흔들고 이유를 보여줘요.
function flash(id, text) {
  renderCloset();
  const target = $("item-grid").querySelector(`[data-id="${id}"]`);
  if (!target) return;
  target.querySelector(".tag").textContent = text;
  target.classList.add("shake");
}

function setView(view, follow = true) {
  // focus: 캐릭터와 타이머 중심(지도는 흐리게) / map: 지도 크게 보기
  document.body.classList.toggle("view-focus", view === "focus");
  document.body.classList.toggle("view-map", view === "map");
  syncStreet();
  requestAnimationFrame(() => {
    updatePadding();
    if (follow && journey) focusWalker();
  });
}

// ---------- 목적지 정하기 ----------
const routeUrl = (origin, dest) =>
  `/api/route?from_lat=${origin.lat}&from_lon=${origin.lon}&to_lat=${dest.lat}&to_lon=${dest.lon}`;

// ready: 🎲 뽑기처럼 길을 미리 찾아 둔 경우 { origin, route }
async function setJourney(name, address, dest, ready = null) {
  closeModal("dest-modal");
  $("status").textContent = T("가는 길을 찾는 중...");
  const origin = ready?.origin || (await getPosition());
  try {
    const route = ready?.route || (await api(routeUrl(origin, dest)));
    journey = { name, address, route, walked_m: 0, createdAt: Date.now() };
    path = buildPath(route.coordinates);
    saveJourney();
    drawJourney();
    fitTimerToJourney();
    renderJourney();
    setView("map", false);
    setTimeout(() => {
      if (!streetMode) overview(); // 거리 시점이면 바로 캐릭터 뒤에서 출발해요
    }, 450);
    const where = origin.fallback ? T("서울시청에서 출발해요 (위치 권한이 없어요). ") : "";
    const needMin = Math.ceil(route.distance_m / speedPerMin());
    const sessions = Math.ceil(needMin / minutes);
    $("status").textContent =
      where +
      (sessions > 1
        ? T("걸어서 {need}! {m} 집중을 {n}번 하면 도착해요", { need: formatMinutes(needMin), m: formatMinutes(minutes), n: sessions.toLocaleString() })
        : T("걸어서 {need}! 타이머를 {m}으로 맞췄어요. 시작을 눌러요", { need: formatMinutes(needMin), m: formatMinutes(minutes) })) +
      (route.mode === "straight" ? T(" (지도 위 직선으로 걸어가요)") : "");
  } catch {
    $("status").textContent = T("가는 길을 찾지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

async function searchPlaces(event) {
  event.preventDefault();
  const q = $("search-input").value.trim();
  const list = $("search-results");
  if (!q) return;
  list.innerHTML = T('<li class="muted small">찾는 중...</li>');
  try {
    let results;
    try {
      ({ results } = await api(`/api/search?q=${encodeURIComponent(q)}`));
    } catch {
      results = await searchFromPhone(q); // 서버 검색이 막히면 휴대폰에서 바로 찾아요
    }
    list.innerHTML = results.length ? "" : T('<li class="muted small">검색 결과가 없어요. 다른 이름으로 찾아볼까요?</li>');
    for (const r of results) {
      const li = document.createElement("li");
      li.innerHTML = '<button type="button"><b></b><span class="addr"></span></button>';
      li.querySelector("b").textContent = r.name;
      li.querySelector(".addr").textContent = r.address;
      li.querySelector("button").addEventListener("click", () => setJourney(r.name, r.address, r));
      list.appendChild(li);
    }
  } catch {
    list.innerHTML = T('<li class="muted small">검색에 실패했어요. 잠시 후 다시 시도해 주세요.</li>');
  }
}

// 🎲 명소 뽑기는 미리 하나 골라 두었다가, 누르면 바로 써요. (서버가 주변 명소를 찾는 데 몇 초 걸려서요)
// 명소를 찾은 다음 가는 길까지 미리 찾아 둬서, 누르면 거의 바로 출발해요.
let nextPick = null; // { km, at, promise, found, routed }
function prefetchAttraction() {
  if (travelMode !== "walk") return;
  const km = randomKm;
  const pick = { km, at: Date.now(), found: null, routed: null };
  pick.promise = (async () => {
    const origin = await getPosition();
    const { destination } = await api(`/api/attraction?lat=${origin.lat}&lon=${origin.lon}&km=${km}`);
    pick.found = destination;
    pickProgress(pick);
    let route = null;
    try {
      route = await api(routeUrl(origin, destination));
    } catch {} // 길 찾기가 실패하면 출발할 때 한 번 더 물어봐요
    pick.routed = true;
    pickProgress(pick);
    return { destination, origin, route };
  })();
  pick.promise.catch(() => {
    if (nextPick === pick) nextPick = null;
  });
  nextPick = pick;
}

const pickIsFresh = () => nextPick && nextPick.km === randomKm && Date.now() - nextPick.at < 5 * 60 * 1000;

// 서버가 검색 서버에 닿지 못할 때를 위한 예비 길: 브라우저가 Photon(무료 지도 검색)에 직접 물어봐요.
async function searchFromPhone(q) {
  const pos = store.get("lastPos", null);
  const near = pos ? `&lat=${pos.lat}&lon=${pos.lon}` : "";
  const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6${near}`);
  if (!res.ok) throw new Error("photon");
  return (await res.json()).features
    .filter((f) => f.properties?.name)
    .map((f) => {
      const p = f.properties;
      const address = [p.country, p.state, p.city, p.district, p.street].filter((x) => x && x !== p.name);
      return { name: p.name, address: [...new Set(address)].join(" "), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
    });
}

// ---------- 🎲 뽑는 동안의 로딩 창 ----------
let showingPick = null; // 지금 로딩 창이 기다리는 뽑기
function pickProgress(pick) {
  if (pick !== showingPick) return;
  const steps = { find: $("pick-step-find"), pick: $("pick-step-pick"), route: $("pick-step-route") };
  // 지금 하고 있는 단계: 0 명소 찾기 → 2 길 그리기 (뽑기는 찾자마자 끝나요) → 3 다 됐어요
  const now = pick.routed ? 3 : pick.found ? 2 : 0;
  ["find", "pick", "route"].forEach((k, i) => {
    steps[k].className = i < now ? "done" : i === now ? "now" : "";
  });
  if (pick.found) {
    $("pick-title").textContent = `${pick.found.name}!`;
    $("pick-text").textContent = T("{kind} · {dist} 거리예요. 가는 길을 그리고 있어요", { kind: T(pick.found.kind), dist: formatDistance(pick.found.distance_m) });
  } else {
    $("pick-title").textContent = T("명소를 고르는 중이에요");
    $("pick-text").textContent = T("{km}km 안의 볼거리를 살펴보고 있어요", { km: pick.km });
  }
}
function showPickLoading(pick) {
  showingPick = pick;
  pickProgress(pick);
  $("pick-loading").hidden = false;
}
function hidePickLoading() {
  showingPick = null;
  $("pick-loading").hidden = true;
}
$("pick-cancel").addEventListener("click", hidePickLoading);
$("pick-loading").addEventListener("click", (e) => {
  if (e.target === $("pick-loading")) hidePickLoading();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function randomDestination() {
  closeModal("dest-modal");
  track("random-landmark");
  if (!pickIsFresh()) prefetchAttraction();
  const pick = nextPick;
  nextPick = null;
  $("status").textContent = "";
  showPickLoading(pick);
  const shownAt = Date.now();
  try {
    const { destination: d, origin, route } = await pick.promise;
    // 이미 준비돼 있어도 '뽑았다'는 걸 볼 수 있게 아주 잠깐 보여 줘요
    await sleep(Math.max(0, 700 - (Date.now() - shownAt)));
    if (showingPick !== pick) return; // 그만두기를 눌렀어요
    hidePickLoading();
    await setJourney(d.name, d.kind, d, route ? { origin, route } : null);
  } catch {
    if (showingPick !== pick) return;
    hidePickLoading();
    $("status").textContent = T("여행지를 고르지 못했어요. 잠시 후 다시 시도해 주세요.");
  } finally {
    setTimeout(prefetchAttraction, 1500); // 다음 뽑기도 미리 준비
  }
}

let picking = false;
function startPicking() {
  closeModal("dest-modal");
  setView("map", false);
  picking = true;
  const banner = $("banner");
  banner.textContent = T("지도를 눌러 목적지를 골라요");
  banner.hidden = false;
  map.getCanvas().style.cursor = "crosshair";
}
map.on("click", (e) => {
  if (!picking) return;
  picking = false;
  $("banner").hidden = true;
  map.getCanvas().style.cursor = "";
  setJourney(T("내가 고른 곳"), "", { lat: e.lngLat.lat, lon: e.lngLat.lng });
});

// ---------- 타이머 ----------
let session = null; // { startM, targetM, durationMs, endAt, remainingMs }
let ticker = null;
let lastFollow = 0;
const running = () => !!session;

function setMode(mode) {
  // idle | running | paused
  $("btn-start").hidden = mode !== "idle";
  $("btn-pause").hidden = mode === "idle";
  $("btn-stop").hidden = mode === "idle";
  $("btn-pause").textContent = mode === "paused" ? T("계속하기") : T("일시정지");
  $("map-timer").hidden = mode === "idle";
  renderMapStart();
  // 비행 중에는 비행기 아래로 구름이 흘러가요 (멈추면 구름도 멈춰요)
  document.body.classList.toggle("flying-now", mode === "running" && flying());
  $("map-pause").textContent = mode === "paused" ? "▶" : "⏸";
  $("map-pause").setAttribute("aria-label", mode === "paused" ? T("계속하기") : T("일시정지"));
  $("minute-chips").hidden = mode !== "idle";
  $("dest-chip").disabled = mode !== "idle";
  $("btn-dice").disabled = mode !== "idle";
  $("clock-btn").disabled = mode !== "idle";
  walkerEl.classList.toggle("walking", mode === "running");
  renderModeSwitch();
  document.querySelector(".avatar").classList.toggle("walking", mode === "running");
}

function start() {
  if (!journey) return openDestPicker();
  // 지난번에 고른 소리가 있으면 집중을 시작할 때 다시 켜요 (브라우저는 버튼을 눌러야 소리를 내줘요)
  if (soundId && !Sound.playing()) {
    Sound.play(soundId);
    renderSound();
  }
  const left = journey.route.distance_m - journey.walked_m;
  if (left <= 0) return openDestPicker();
  const sessionM = speedPerMin() * minutes;
  // 목적지까지 조금만 남으면 그냥 도착으로 쳐요 (걷기 100m, 비행 5분)
  const snap = riding() ? speedPerMin() * 5 : 100;
  session = {
    startM: journey.walked_m,
    targetM:
      journey.route.distance_m - (journey.walked_m + sessionM) < snap
        ? journey.route.distance_m
        : journey.walked_m + sessionM,
    speed: sessionM / (minutes * MS_PER_MINUTE), // m/ms
    durationMs: minutes * MS_PER_MINUTE,
    remainingMs: minutes * MS_PER_MINUTE,
  };
  $("status").textContent = flying()
    ? T("✈️ {name}행 비행기가 이륙했어요! 안전벨트를 매 주세요", { name: journey.name })
    : riding()
      ? T("🚄 {name}행 열차가 출발했어요!", { name: journey.name })
      : T("{who} 출발했어요! {line}", { who: iga(character.name), line: character.line });
  track("focus-start", { minutes, mode: travelMode });
  // 시작하면 바로 지도에서 캐릭터가 걸어가는 모습을 봐요 (타이머는 지도 위 카드에)
  setView("map");
  resume();
  // 화면 전환(지도 여백 조정)이 끝난 다음 프레임에 이륙해야 카메라 움직임이 끊기지 않아요
  if (riding() && session.startM <= 0) {
    takeoffUntil = Date.now() + 7000;
    setTimeout(() => session && takeOff(), 80);
  }
}

function resume() {
  session.endAt = Date.now() + session.remainingMs;
  clearInterval(ticker);
  ticker = null; // 멈춘 동안 캐릭터도 제자리에 있도록
  ticker = setInterval(tick, 200);
  setMode("running");
  tick();
  ensureFrames();
}

function pause() {
  session.remainingMs = Math.max(0, session.endAt - Date.now());
  clearInterval(ticker);
  ticker = null; // 멈춘 동안 캐릭터도 제자리에 있도록
  setMode("paused");
  $("status").textContent = T("{who} 잠깐 쉬는 중이에요.", { who: iga(character.name) });
}

function stop() {
  clearInterval(ticker);
  ticker = null; // 멈춘 동안 캐릭터도 제자리에 있도록
  session = null;
  setMode("idle");
  drawJourney();
  resetClock();
  document.title = "Pomotrip";
  $("status").textContent = T("이번 걸음은 기록하지 않았어요. 다음엔 끝까지 가 봐요!");
}

function resetClock() {
  $("clock").textContent = formatClock(minutes * MS_PER_MINUTE);
  $("ring-fill").style.strokeDashoffset = RING;
  renderJourney();
}

function currentMeters() {
  const elapsed = session.durationMs - session.remainingMs;
  return Math.min(session.targetM, session.startM + elapsed * session.speed);
}

function tick() {
  session.remainingMs = Math.max(0, session.endAt - Date.now());
  const progress = 1 - session.remainingMs / session.durationMs;
  const d = currentMeters();

  const here = pointAt(path, d).point;
  if (!streetFrame) {
    setWalker(here, pointAt(path, d + 30).point);
    setLine("wm-walked", sliceTo(path, d));
  }
  if (!streetFrame && !streetOn() && Date.now() - lastFollow > 1500) {
    lastFollow = Date.now();
    map.easeTo({ center: here, duration: 1400, easing: (t) => t });
  }

  const clock = formatClock(session.remainingMs);
  $("clock").textContent = clock;
  $("map-clock").textContent = clock;
  $("clock-sub").textContent = riding()
    ? `${formatMinutes(Math.floor((d - session.startM) / speedPerMin()))} ${ride().noun}`
    : T("{dist} 걸음", { dist: formatDistance(d - session.startM) });
  renderJourney(d);
  $("ring-fill").style.strokeDashoffset = RING * (1 - progress);
  document.title = `${clock} · Pomotrip`;

  if (session.remainingMs <= 0) finish();
}

// 같이 집중한 시간과 걸은 거리를 지금 친구에게 쌓아요. 단계가 올라가면 새 단계 번호를 돌려줘요.
function growFriend(min, meters) {
  const before = stageOf(character.id);
  const g = growthOf(character.id);
  growth = { ...growth, [character.id]: { minutes: g.minutes + min, meters: Math.round(g.meters + meters) } };
  store.set("growth", growth);
  const after = stageOf(character.id);
  if (after > before) track(`friend-grow/${character.id}-${after}`);
  return after > before ? after : null;
}

// 쉬는 화면: 친구가 얼마나 자랐는지 (단계가 올라가면 크게 축하)
function renderDoneGrowth(grew, min) {
  const box = $("done-grow");
  const { stage, pct, left } = growthProgress(character.id);
  box.hidden = false;
  box.classList.toggle("levelup", grew !== null);
  $("done-grow-art").innerHTML = friendArt(character.id);
  $("done-grow-fill").style.width = `${Math.round(pct * 100)}%`;
  $("done-grow-text").textContent =
    grew !== null
      ? T("🎉 {who} '{stage}' 단계가 됐어요!", { who: iga(character.name), stage: stageName(character, stage) })
      : stage >= GROWTH.length - 1
        ? T("🌱 {name} +{time} · 다 자랐어요", { name: character.name, time: formatMinutes(min) })
        : T("🌱 {name} +{time} · 다음 단계까지 {left}", { name: character.name, time: formatMinutes(min), left: formatMinutes(left) });
}

function finish() {
  clearInterval(ticker);
  ticker = null; // 멈춘 동안 캐릭터도 제자리에 있도록
  const walked = session.targetM - session.startM;
  journey.walked_m = session.targetM;
  saveJourney();
  session = null;
  setMode("idle");

  const dayKey = `day:${new Date().toLocaleDateString("sv-SE")}`;
  const today = store.get(dayKey, { minutes: 0, meters: 0, sessions: 0 });
  today.sessions = (today.sessions ?? 0) + 1;
  today.minutes += minutes;
  if (!riding()) today.meters += Math.round(walked);
  store.set(dayKey, today);
  const grew = growFriend(minutes, riding() ? 0 : walked);

  const arrived = journey.walked_m >= journey.route.distance_m - 1;
  track("focus-complete", { minutes, mode: travelMode, arrived });
  // 비행은 걷기와 같은 시간이면 같은 코인을 받아요 (1분 = 걸어서 75m 몫)
  const coinMeters = riding() ? (walked / speedPerMin()) * ((WALK_KMH * 1000) / 60) : walked;
  const earned = Math.floor(coinMeters / CATALOG.meters_per_coin) + (arrived ? CATALOG.arrival_bonus : 0);
  coins += earned;
  store.set("coins", coins);
  renderCharacter();
  $("done-coins").hidden = earned <= 0;
  $("done-coins").textContent = T("🐾 발자국 코인 +{n}", { n: earned });
  const left = journey.route.distance_m - journey.walked_m;
  const end = path.coords[path.coords.length - 1];
  if (riding()) {
    $("done-emoji").textContent = arrived ? ride().arrive : ride().icon;
    $("done-title").textContent = arrived
      ? `${journey.flag} ${T("{name} 도착!", { name: journey.name })}`
      : T(flying() ? "{time} 날았어요!" : "{time} 달렸어요!", { time: formatMinutes(Math.round(walked / speedPerMin())) });
    $("done-text").textContent = arrived
      ? flying()
        ? T("{origin}에서 {time}을 날아 {country}에 왔어요. 즐거운 여행!", { origin: FLIGHTS.origin.name, time: formatMinutes(journey.flight_min), country: journey.country })
        : T("{origin}에서 {line} 타고 {time} 달려 {name}에 왔어요. 즐거운 여행!", { origin: TRAINS.origin.name, line: journey.line, time: formatMinutes(journey.flight_min), name: journey.name })
      : T(flying() ? "{name}까지 {time} 남았어요. 쉬고 나서 이어서 날아요." : "{name}까지 {time} 남았어요. 쉬고 나서 이어서 달려요.", { name: journey.name, time: formatMinutes(Math.ceil(left / speedPerMin())) });
  } else {
    if (arrived) $("done-emoji").textContent = "🏁";
    else $("done-emoji").innerHTML = friendArt(character.id);
    $("done-title").textContent = arrived ? T("{name} 도착!", { name: journey.name }) : T("{dist} 걸었어요!", { dist: formatDistance(walked) });
    $("done-text").textContent = arrived
      ? T("{who} 함께 {dist}를 걸어왔어요. 정말 수고했어요.", { who: wagwa(character.name), dist: formatDistance(journey.route.distance_m) })
      : T("{name}까지 {dist} 남았어요. 쉬고 나서 이어 걸어요.", { name: journey.name, dist: formatDistance(left) });
  }
  renderDoneGrowth(grew, minutes);
  showPlaceCard(arrived ? journey : null, end);
  renderGiftCard();

  document.title = arrived ? T("🏁 도착! · Pomotrip") : T("☕ 쉬는 시간 · Pomotrip");
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  if (riding() && arrived) {
    lastFollow = Date.now() + 6000;
    map.flyTo({ center: path.coords.at(-1), zoom: flying() ? 10.5 : 13, pitch: 40, bearing: 0, duration: 5000 });
  }
  confetti(
    grew !== null
      ? ["🌱", "🎉", "✨", character.emoji]
      : riding()
        ? arrived ? ["🎉", ride().arrive, "✨", journey.flag] : flying() ? ["☁️", "✈️", "✨"] : ["🚄", "🌄", "✨"]
        : arrived ? ["🎉", "🏁", "✨", character.emoji] : ["✨", "🌿", character.emoji],
  );
  openModal("done-modal");

  drawJourney();
  resetClock();
  renderToday();
  $("status").textContent = arrived ? T("새 목적지를 정해 볼까요?") : T("수고했어요! 이제 쉬는 시간이에요.");
}

// ---------- 축하 효과 ----------
function confetti(emojis) {
  const canvas = $("confetti");
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const pieces = Array.from({ length: 40 }, () => ({
    x: Math.random() * innerWidth,
    y: -20 - Math.random() * innerHeight * 0.5,
    vy: 2 + Math.random() * 3,
    vx: -1 + Math.random() * 2,
    r: Math.random() * Math.PI,
    vr: -0.05 + Math.random() * 0.1,
    e: emojis[Math.floor(Math.random() * emojis.length)],
    size: 18 + Math.random() * 14,
  }));
  const startAt = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.font = `${p.size}px serif`;
      ctx.fillText(p.e, 0, 0);
      ctx.restore();
    }
    if (now - startAt < 3500) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })(startAt);
}

// ---------- 모달 ----------
function openModal(id) {
  $(id).hidden = false;
  if (id === "dest-modal") setTimeout(() => $("search-input").focus(), 50);
}
function closeModal(id) {
  const el = $(id);
  if (el.hidden) return;
  if (id === "menu-drawer") {
    // 왼쪽 메뉴는 스르륵 들어가며 닫혀요
    $("btn-menu").setAttribute("aria-expanded", "false");
    el.classList.add("closing");
    setTimeout(() => {
      el.classList.remove("closing");
      el.hidden = true;
    }, 200);
    return;
  }
  el.hidden = true;
}
for (const btn of document.querySelectorAll("[data-close]")) {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
}
for (const modal of document.querySelectorAll(".modal")) {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal(modal.id);
  });
}

function renderSettings() {
  const styles = $("style-options");
  styles.innerHTML = "";
  MAP_STYLES.forEach((st, i) => {
    const btn = document.createElement("button");
    btn.className = `chip${i === styleIndex ? " active" : ""}`;
    btn.textContent = st.name;
    btn.addEventListener("click", () => {
      if (i === styleIndex) return;
      styleIndex = i;
      store.set("mapLook", st.id);
      map.setStyle(st.url);
      map.easeTo({ pitch: st.pitch, duration: 800 });
      renderSettings();
    });
    styles.appendChild(btn);
  });

  const labels = $("label-options");
  labels.innerHTML = "";
  for (const [id, name] of [["simple", T("명소만")], ["all", T("모두 보기")]]) {
    const btn = document.createElement("button");
    btn.className = `chip${labelMode === id ? " active" : ""}`;
    btn.textContent = name;
    btn.addEventListener("click", () => {
      labelMode = id;
      store.set("labels", id, { sync: false });
      applyLabels();
      renderSettings();
    });
    labels.appendChild(btn);
  }
  renderCloset();
  renderToday();
}

// ---------- 버튼 연결 ----------
$("btn-start").addEventListener("click", start);
$("btn-pause").addEventListener("click", () => ($("btn-pause").textContent === T("일시정지") ? pause() : resume()));
$("btn-stop").addEventListener("click", stop);
$("map-pause").addEventListener("click", () => (session && $("btn-pause").textContent === T("일시정지") ? pause() : session && resume()));
$("dest-chip").addEventListener("click", openDestPicker);
// ☰ 왼쪽 메뉴: 계정·후원·꾸미기·소리·지도 설정이 모여 있어요
$("btn-menu").addEventListener("click", () => {
  renderSettings();
  openModal("menu-drawer");
  $("btn-menu").setAttribute("aria-expanded", "true");
});
// 메뉴 안의 항목은 메뉴를 닫고 해당 화면을 아래에서 올려요
for (const link of document.querySelectorAll("[data-open]")) {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    closeModal("menu-drawer");
    openModal(link.dataset.open);
  });
}
for (const item of document.querySelectorAll("[data-menu]")) {
  item.addEventListener("click", () => {
    closeModal("menu-drawer");
    if (item.dataset.menu === "closet") openCloset();
    else $("sound-btn").click();
  });
}
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const id of ["support-modal", "menu-drawer"]) if (!$(id).hidden) return closeModal(id);
});

// ---------- 첫 화면 아래 소개 ----------
document.querySelector(".about-hint")?.addEventListener("click", (e) => {
  e.preventDefault();
  $("about").scrollIntoView({ behavior: "smooth" });
});
document.querySelector(".about-top")?.addEventListener("click", (e) => {
  e.preventDefault();
  document.querySelector(".hero").scrollTo({ top: 0, behavior: "smooth" });
});

// ---------- ⌨️ 키보드 단축키 (컴퓨터에서) ----------
// Space 시작·일시정지 · M 소리 켜기/끄기 · F 전체 화면
function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  } catch {}
}
function toggleSoundKey() {
  if (Sound.playing()) Sound.stop();
  else if (soundId) Sound.play(soundId);
  else return $("sound-btn").click(); // 고른 소리가 없으면 소리 고르기 창을 열어요
  renderSound();
  $("status").textContent = Sound.playing() ? T("🎧 소리를 켰어요") : T("🔇 소리를 껐어요");
}
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  // 창(모달)이 열려 있으면 그 창을 쓰는 중이라 단축키를 쉬어요
  if (document.querySelector(".modal:not([hidden])")) return;
  const key = e.key.toLowerCase();
  if (e.code === "Space" || key === " ") {
    // 버튼에 초점이 있으면 Space가 그 버튼을 눌러요 → 두 번 눌리지 않게 막아요
    e.preventDefault();
    if (!running()) start();
    else if (ticker) pause();
    else resume();
  } else if (key === "m" || e.code === "KeyM") {
    toggleSoundKey();
  } else if (key === "f" || e.code === "KeyF") {
    toggleFullscreen();
  }
});
function openCloset() {
  renderSettings();
  renderCloset();
  openModal("closet-modal");
}
$("btn-coins").addEventListener("click", openCloset);
$("btn-overview").addEventListener("click", () => {
  if (streetMode) setStreetMode(false, false);
  overview();
});

// ---------- 아래 탭 ----------
function currentTab() {
  if (document.body.classList.contains("view-focus")) return "focus";
  return streetMode ? "street" : "map";
}
function renderTabs() {
  const active = currentTab();
  for (const t of document.querySelectorAll(".tab")) {
    const on = t.dataset.tab === active;
    t.classList.toggle("active", on);
    t.setAttribute("aria-current", on ? "page" : "false");
  }
}
function setTab(tab) {
  if (tab === "closet") return openCloset();
  if (tab === "focus") return setView("focus");
  if ((tab === "street" || tab === "map") && !journey) {
    $("status").textContent = T("먼저 목적지를 정해 주세요");
    return openDestPicker();
  }
  if (tab === "street" && riding()) {
    tab = "map";
  }
  const wantStreet = tab === "street";
  const fromMap = document.body.classList.contains("view-map");
  if (streetMode !== wantStreet) setStreetMode(wantStreet, fromMap);
  if (!fromMap) setView("map");
  renderTabs();
}
for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => setTab(t.dataset.tab));
$("search-form").addEventListener("submit", searchPlaces);
$("btn-random").addEventListener("click", randomDestination);
$("btn-pick").addEventListener("click", startPicking);
// ---------- 집중 시간 ----------
function setMinutes(m) {
  minutes = clampMinutes(m);
  store.set("minutes", minutes);
  renderMinuteChips();
  resetClock();
}

function renderMinuteChips() {
  if (typeof renderMapStart === "function") renderMapStart();
  const custom = !PRESET_MINUTES.includes(minutes);
  for (const c of document.querySelectorAll("#minute-chips .chip[data-min]")) {
    c.classList.toggle("active", Number(c.dataset.min) === minutes);
  }
  $("chip-custom").classList.toggle("active", custom);
  $("chip-custom").textContent = custom ? T("{m}분 ✎", { m: minutes }) : T("직접 ✎");
}

const formatMinutes = (m) => (m >= 60 ? (m % 60 ? T("{h}시간 {m}분", { h: Math.floor(m / 60), m: m % 60 }) : T("{h}시간", { h: m / 60 })) : T("{m}분", { m }));

let draftMinutes = minutes;
function renderTimePicker() {
  $("time-value").textContent = draftMinutes;
  $("time-range").value = draftMinutes;
  const meters = (WALK_KMH * 1000 * draftMinutes) / 60;
  $("time-hint").textContent = riding()
    ? T(flying() ? "{time} 동안 {time}만큼 날아요" : "{time} 동안 {time}만큼 달려요", { time: formatMinutes(draftMinutes) })
    : T("{time} 동안 약 {dist} 걸어요", { time: formatMinutes(draftMinutes), dist: formatDistance(meters) });
  for (const c of document.querySelectorAll("#time-presets .chip")) {
    c.classList.toggle("active", Number(c.dataset.min) === draftMinutes);
  }
}

for (const chip of document.querySelectorAll("#minute-chips .chip[data-min]")) {
  chip.addEventListener("click", () => setMinutes(chip.dataset.min));
}
function openTimePicker() {
  if (session) return; // 집중하는 동안에는 시간을 바꾸지 않아요
  draftMinutes = minutes;
  renderTimePicker();
  openModal("time-modal");
}
$("chip-custom").addEventListener("click", openTimePicker);
$("clock-btn").addEventListener("click", openTimePicker);
$("time-range").addEventListener("input", (e) => {
  draftMinutes = clampMinutes(e.target.value);
  renderTimePicker();
});
$("time-minus").addEventListener("click", () => {
  draftMinutes = clampMinutes(draftMinutes - 1);
  renderTimePicker();
});
$("time-plus").addEventListener("click", () => {
  draftMinutes = clampMinutes(draftMinutes + 1);
  renderTimePicker();
});
for (const chip of document.querySelectorAll("#time-presets .chip")) {
  chip.addEventListener("click", () => {
    draftMinutes = clampMinutes(chip.dataset.min);
    renderTimePicker();
  });
}
$("time-ok").addEventListener("click", () => {
  setMinutes(draftMinutes);
  closeModal("time-modal");
  $("status").textContent = T("{time} 집중으로 정했어요", { time: formatMinutes(minutes) });
});

// ---------- 로그인과 서버 저장 ----------
const PROVIDERS = {
  local: { label: T("아이디로 로그인 · 회원가입"), icon: "🍅" },
  google: { label: T("Google로 시작하기"), icon: "🔵" },
};

// 로그인 버튼 하나 만들기: 아이디 로그인은 창을 열고, 구글은 구글 화면으로 가요.
function loginButton(id) {
  const info = PROVIDERS[id];
  if (!info) return null;
  const el = document.createElement(id === "local" ? "button" : "a");
  el.className = `login-btn ${id}`;
  el.textContent = `${info.icon} ${info.label}`;
  if (id === "local") {
    el.type = "button";
    el.addEventListener("click", () => openAuth("signin"));
  } else {
    el.href = `/auth/${id}/login`;
  }
  return el;
}

// ---------- 아이디로 로그인 · 회원가입 창 ----------
let authMode = "signin";
let signupOptions = null;

function fillSelect(select, values, placeholder) {
  select.innerHTML = "";
  const first = document.createElement("option");
  first.value = "";
  first.textContent = placeholder;
  first.disabled = true;
  first.selected = true;
  select.appendChild(first);
  for (const v of values) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = T(v); // 서버에는 원래 값(한국어)을 그대로 보내요
    select.appendChild(opt);
  }
}

async function loadSignupOptions() {
  if (signupOptions) return;
  signupOptions = await api("/api/signup-options");
  fillSelect($("auth-gender"), signupOptions.genders, T("골라 주세요"));
  fillSelect($("auth-age"), signupOptions.age_groups, T("골라 주세요"));
  fillSelect($("auth-job"), signupOptions.jobs, T("골라 주세요"));
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("auth-tab-signin").classList.toggle("active", !signup);
  $("auth-tab-signup").classList.toggle("active", signup);
  $("auth-signup-fields").hidden = !signup;
  $("auth-submit").textContent = signup ? T("가입하고 시작하기") : T("로그인");
  $("auth-password").autocomplete = signup ? "new-password" : "current-password";
  $("auth-error").hidden = true;
  if (signup) loadSignupOptions().catch(() => {});
}

function openAuth(mode) {
  closeModal("buy-modal");
  closeModal("menu-drawer");
  setAuthMode(mode);
  openModal("auth-modal");
  setTimeout(() => $("auth-username").focus(), 50);
}

$("auth-tab-signin").addEventListener("click", () => setAuthMode("signin"));
$("auth-tab-signup").addEventListener("click", () => setAuthMode("signup"));

$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const error = $("auth-error");
  const showError = (text) => {
    error.textContent = text;
    error.hidden = false;
  };
  const body = { username: $("auth-username").value.trim(), password: $("auth-password").value };
  if (!body.username || !body.password) return showError(T("아이디와 비밀번호를 적어 주세요."));
  if (authMode === "signup") {
    Object.assign(body, {
      name: $("auth-name").value.trim(),
      gender: $("auth-gender").value,
      age_group: $("auth-age").value,
      job: $("auth-job").value,
    });
    if (!body.name) return showError(T("이름을 적어 주세요."));
    if (!body.gender || !body.age_group || !body.job) return showError(T("성별, 나이대, 직업을 골라 주세요."));
  }
  const button = $("auth-submit");
  button.disabled = true;
  try {
    const res = await fetch(authMode === "signup" ? "/auth/signup" : "/auth/signin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const detail = typeof data.detail === "string" ? data.detail : T("입력한 내용을 다시 확인해 주세요.");
      showError(detail);
      return;
    }
    // 구글 로그인과 같은 길로: 다시 열면서 이 기기 기록을 계정과 맞춰요.
    location.href = "/?login=1";
  } catch {
    showError(T("인터넷 연결을 확인하고 다시 시도해 주세요."));
  } finally {
    button.disabled = false;
  }
});

function collectState() {
  const days = {};
  for (const key of store.keys("day:")) days[key.slice(4)] = store.get(key, null);
  return {
    character: character.id,
    mapLook: MAP_STYLES[styleIndex].id,
    minutes,
    journey: store.get("journey", null),
    flight: store.get("flight", null),
    train: store.get("train", null),
    travelMode,
    days,
    avatar: { coins, owned, background, friends: friendsOwned, growth },
  };
}

function applyState(state) {
  const quiet = { sync: false };
  if (state.character) store.set("character", state.character, quiet);
  if (state.mapLook) store.set("mapLook", state.mapLook, quiet);
  if (state.minutes) store.set("minutes", state.minutes, quiet);
  store.set("journey", state.journey ?? null, quiet);
  if ("flight" in state) store.set("flight", state.flight ?? null, quiet);
  if ("train" in state) store.set("train", state.train ?? null, quiet);
  if (state.travelMode) store.set("travelMode", state.travelMode, quiet);
  for (const [day, record] of Object.entries(state.days || {})) store.set(`day:${day}`, record, quiet);
  if (state.avatar) {
    store.set("coins", state.avatar.coins ?? 0, quiet);
    store.set("owned", state.avatar.owned ?? [], quiet);
    store.set("background", state.avatar.background ?? state.avatar.outfit?.color ?? "color-mint", quiet);
    store.set("friendsOwned", state.avatar.friends ?? ["saerok"], quiet);
    // 예전 기록(성장 정보 없음)이면 비워 두고, 다시 열 때 하루 기록으로 새록이 성장을 채워요
    if (state.avatar.growth) store.set("growth", state.avatar.growth, quiet);
    else {
      try {
        localStorage.removeItem("walkmodoro:growth");
      } catch {
        // 저장소가 막혀 있으면 지울 것도 없어요
      }
    }
  }
}

function scheduleSync() {
  if (!me?.user) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 800);
}

async function syncNow() {
  if (!me?.user) return;
  try {
    const res = await fetch("/api/me/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: collectState() }),
    });
    if (res.ok) store.set("syncedRev", (await res.json()).rev);
  } catch {
    // 네트워크가 끊겨도 기록은 브라우저에 남아 있어요. 다음 저장 때 다시 올려요.
  }
}

// 로그아웃하면 이 기기에서 계정 기록(코인·옷·여정·통계)을 지워요. 다음 사람이 이어 쓰지 않게요.
// 지도 모양·소리 같은 기기 설정은 남겨요. 기록은 서버에 있어서 다시 로그인하면 돌아와요.
// owner = 이 기기에 저장된 기록이 어느 회원 것인지 (회원 번호)
const ACCOUNT_KEYS = ["journey", "flight", "train", "coins", "owned", "paidItems", "outfit", "background", "friendsOwned", "growth", "character", "minutes", "travelMode", "syncedRev", "owner"];
function clearAccountData() {
  clearTimeout(syncTimer);
  try {
    for (const key of [...ACCOUNT_KEYS, ...store.keys("day:")]) localStorage.removeItem(`walkmodoro:${key}`);
  } catch {
    // 저장소가 막혀 있으면 지울 것도 없어요
  }
}

function renderAccount() {
  const box = $("account");
  box.innerHTML = "";
  if (!me || (!me.user && !me.providers.length)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (me.user) {
    const row = document.createElement("div");
    row.className = "account-row";
    row.innerHTML = T('<div><p class="account-name"></p><p class="muted small">기록이 계정에 저장되고 있어요</p></div><button class="pill">로그아웃</button>');
    row.querySelector(".account-name").textContent = T("{name}님", { name: me.user.nickname || T("걷는 친구") });
    row.querySelector("button").addEventListener("click", async () => {
      if (syncTimer) {
        clearTimeout(syncTimer);
        await syncNow(); // 아직 안 올라간 기록을 먼저 서버에 저장해요
      }
      await fetch("/auth/logout", { method: "POST" });
      clearAccountData();
      location.reload();
    });
    box.appendChild(row);

    // 계정 삭제: 실수로 누르지 않게 두 번 눌러야 지워져요.
    const del = document.createElement("button");
    del.className = "text-btn small danger";
    del.textContent = T("계정 삭제");
    let armed = false;
    del.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        del.textContent = T("한 번 더 누르면 계정과 서버 기록이 모두 지워져요");
        setTimeout(() => {
          armed = false;
          del.textContent = T("계정 삭제");
        }, 5000);
        return;
      }
      const res = await fetch("/api/me", { method: "DELETE" });
      if (!res.ok) {
        del.textContent = T("삭제하지 못했어요. 다시 시도해 주세요.");
        return;
      }
      clearAccountData();
      location.reload();
    });
    box.appendChild(del);
    return;
  }
  const intro = document.createElement("p");
  intro.className = "small";
  intro.innerHTML = T("<b>로그인하면</b> 휴대폰을 바꿔도 여정과 기록이 이어져요");
  box.appendChild(intro);
  if (me.persistent === false) {
    // 서버에 데이터베이스(DATABASE_URL)가 없으면 서버가 다시 켜질 때마다 계정이 사라져 로그인이 풀려요
    const warn = document.createElement("p");
    warn.className = "muted small";
    warn.textContent = T("⚠️ 서버에 데이터베이스가 연결되지 않아, 서버가 다시 켜지면 로그인이 풀려요 (Render의 DATABASE_URL 확인)");
    box.appendChild(warn);
  }
  for (const id of me.providers) {
    const button = loginButton(id);
    if (button) box.appendChild(button);
  }
}

async function initAccount() {
  const params = new URLSearchParams(location.search);
  if (params.has("login")) {
    params.delete("login");
    params.delete("why");
    const rest = params.toString();
    history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : ""));
  }
  try {
    me = await api("/api/me");
  } catch {
    return;
  }
  renderAccount();
  if (!me.user) {
    // 방금 로그인하고 돌아왔는데 서버가 모른다면: 쿠키가 저장되지 않은 거예요 (홈 화면 앱/브라우저가 다를 때 등)
    if (loginResult === "1") $("status").textContent = T("로그인이 저장되지 않았어요. 앱 대신 브라우저에서 다시 시도해 주세요.");
    return;
  }
  if (store.get("owner", null) !== me.user.id) {
    // 이 기기의 기록이 다른 사람(또는 로그인 전) 것이면: 코인·아이템·여정을 섞지 않고
    // 비운 다음, 이 회원의 서버 기록으로 바꿔요. 새 회원은 0코인부터 시작해요.
    clearAccountData();
    const quiet = { sync: false };
    if (me.state) applyState(me.state);
    store.set("syncedRev", me.rev, quiet);
    store.set("owner", me.user.id, quiet);
    location.reload();
    return;
  }
  if (me.state && me.rev !== store.get("syncedRev", 0)) {
    // 다른 기기에서 저장한 최신 기록이 있으면 그걸로 바꾸고 다시 그려요.
    applyState(me.state);
    store.set("syncedRev", me.rev);
    location.reload();
    return;
  }
  if (!me.state) syncNow(); // 새 회원: 빈 기록(0코인)으로 계정을 시작해요
  $("status").textContent = T("{name}님, 오늘도 같이 걸어요", { name: me.user.nickname || T("걷는 친구") });
}

// ---------- 낮·밤과 날씨 (한국 시간 기준) ----------
const PHASES = {
  dawn: { name: T("새벽"), sky: "#f7c9d4", horizon: "#ffe3c4", fog: "#fbe6dc" },
  day: { name: T("낮"), sky: "#bfe3ff", horizon: "#fff1e2", fog: "#fff6ec" },
  dusk: { name: T("노을"), sky: "#f29f8f", horizon: "#ffd29a", fog: "#f7d9c4" },
  night: { name: T("밤"), sky: "#1d2550", horizon: "#46507e", fog: "#2a3158" },
};
let phase = "day";
let weatherNow = null;

// 해 뜨는 시각·지는 시각 (NOAA 간단 공식, 오차 몇 분). 계절과 위치에 따라 달라져요.
function sunTimes(date, lat, lon) {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = Math.round(jd - 2451545 + 0.0008);
  const jStar = n - lon / 360;
  const m = (357.5291 + 0.98560028 * jStar) % 360;
  const c = 1.9148 * Math.sin(m * rad) + 0.02 * Math.sin(2 * m * rad) + 0.0003 * Math.sin(3 * m * rad);
  const lambda = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545 + jStar + 0.0053 * Math.sin(m * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const decl = Math.asin(Math.sin(lambda * rad) * Math.sin(23.44 * rad));
  const cosW = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosW > 1) return null; // 극야
  if (cosW < -1) return null; // 백야
  const w = Math.acos(cosW) / rad;
  const toDate = (j) => new Date((j - 2440587.5) * 86400000);
  return { rise: toDate(transit - w / 360), set: toDate(transit + w / 360), noon: toDate(transit) };
}

// 공식은 '세계 표준시(UTC) 날짜'의 해를 계산해요. 한국 아침 8시는 UTC로 아직 전날 밤이라
// 어제 해를 쓰게 되는 문제가 있었어요. 그래서 앞뒤 하루씩 계산해 정오가 지금과 가장 가까운 날을 써요.
function sunToday(now, lat, lon) {
  const day = 86400000;
  let best = null;
  for (const off of [-1, 0, 1]) {
    const s = sunTimes(new Date(now.getTime() + off * day), lat, lon);
    if (s && (!best || Math.abs(s.noon - now) < Math.abs(best.noon - now))) best = s;
  }
  return best;
}

let sunPos = store.get("lastPos", FALLBACK); // 마지막으로 알던 위치 (없으면 서울)
function phaseNow(now = new Date()) {
  const sun = sunToday(now, sunPos.lat, sunPos.lon);
  if (!sun) return "day";
  const min = 60000;
  const t = now.getTime();
  const rise = sun.rise.getTime();
  const set = sun.set.getTime();
  if (t >= rise - 40 * min && t < rise + 30 * min) return "dawn";
  if (t >= rise + 30 * min && t < set - 40 * min) return "day";
  if (t >= set - 40 * min && t < set + 30 * min) return "dusk";
  return "night";
}

function applyAtmosphere() {
  const params = new URLSearchParams(location.search);
  phase = params.get("phase") || phaseNow(); // ?phase=night 로 미리 보기
  for (const k of Object.keys(PHASES)) document.body.classList.toggle(`phase-${k}`, k === phase);
  const kind = params.get("weather") || weatherNow?.kind || "clear";
  for (const k of ["clear", "cloudy", "fog", "rain", "snow", "storm"]) {
    document.body.classList.toggle(`wx-${k}`, k === kind);
  }
  applySky();
  applyNightMap();
  startWeatherFx(kind);
  $("theme-color")?.setAttribute("content", phase === "night" ? "#1d2550" : "#fff6ec");
}

async function loadWeather() {
  const pos = await getPosition();
  if (!pos.fallback) {
    sunPos = { lat: pos.lat, lon: pos.lon };
    store.set("lastPos", sunPos, { sync: false });
  }
  try {
    weatherNow = await api(`/api/weather?lat=${pos.lat}&lon=${pos.lon}`);
    const chip = $("weather-chip");
    chip.textContent = `${weatherNow.emoji} ${weatherNow.temp}°`;
    chip.setAttribute("aria-label", T("지금 날씨 {label} {temp}도", { label: T(weatherNow.label), temp: weatherNow.temp }));
    chip.hidden = false;
  } catch {
    weatherNow = null; // 날씨를 못 받아도 낮·밤은 그대로 보여요
  }
  applyAtmosphere();
}

$("weather-chip").addEventListener("click", () => {
  if (!weatherNow) return;
  const tips = {
    clear: T("산책하기 좋은 날이에요"),
    cloudy: T("선선하게 걷기 좋아요"),
    fog: T("안개가 꼈어요. 천천히 걸어요"),
    rain: T("비가 와요. 오늘은 지도 속에서 걸어요"),
    snow: T("눈이 와요! 미끄러우니 조심해요"),
    storm: T("천둥번개가 쳐요. 실내에서 집중해요"),
  };
  $("status").textContent = T("지금 {label} {temp}°", { label: T(weatherNow.label), temp: weatherNow.temp }) + ` · ${PHASES[phase].name} · ${tips[weatherNow.kind]}`;
});

// 비·눈 내리는 효과 (가볍게, 움직임 줄이기 설정이면 꺼요)
let fxFrame = null;
function startWeatherFx(kind) {
  const canvas = $("weather-fx");
  cancelAnimationFrame(fxFrame);
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const falling = { rain: "rain", storm: "rain", snow: "snow" }[kind];
  if (!falling || reduce) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = falling === "rain" ? 70 : 55;
  const drops = Array.from({ length: n }, () => ({
    x: Math.random() * innerWidth,
    y: Math.random() * innerHeight,
    v: falling === "rain" ? 7 + Math.random() * 5 : 0.6 + Math.random() * 0.9,
    r: falling === "rain" ? 10 + Math.random() * 8 : 1.5 + Math.random() * 2.5,
    w: Math.random() * Math.PI * 2,
  }));
  (function frame() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.strokeStyle = phase === "night" ? "rgb(200 215 255 / 55%)" : "rgb(120 150 190 / 45%)";
    ctx.fillStyle = "rgb(255 255 255 / 90%)";
    ctx.lineWidth = 1.3;
    for (const d of drops) {
      if (falling === "rain") {
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - 2, d.y + d.r);
        ctx.stroke();
        d.y += d.v;
        d.x -= 0.6;
      } else {
        d.w += 0.02;
        ctx.beginPath();
        ctx.arc(d.x + Math.sin(d.w) * 8, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
        d.y += d.v;
      }
      if (d.y > innerHeight) {
        d.y = -20;
        d.x = Math.random() * innerWidth;
      }
    }
    fxFrame = requestAnimationFrame(frame);
  })();
}

// ---------- 앱 설치(PWA) ----------
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

// ---------- 시작 ----------
api("/api/config")
  .then((c) => {
    WALK_KMH = c.walking_speed_kmh;
    renderJourney();
  })
  .catch(() => {});

const loginResult = new URLSearchParams(location.search).get("login");
const loginWhy = new URLSearchParams(location.search).get("why");
initAccount().then(() => {
  if (loginResult === "fail") {
    $("status").textContent = T("로그인에 실패했어요. 다시 시도해 주세요.") + (loginWhy ? T(" (이유: {why})", { why: loginWhy }) : "");
  }
  loadShop();
});

document.body.classList.toggle("fly", flying());
document.body.classList.toggle("train", travelMode === "train");
document.body.classList.toggle("ride", riding());
$("dest-flag").textContent = riding() ? ride().icon : "🏁";
for (const b of document.querySelectorAll("#mode-switch .mode-card")) {
  b.addEventListener("click", () => onModeTap(b.dataset.mode));
}
$("btn-dice").addEventListener("click", rollDice);
$("map-start").addEventListener("click", start);
// 위치 권한을 이미 받았다면 첫 🎲 뽑기도 미리 준비해요 (권한 창을 갑자기 띄우지는 않아요)
navigator.permissions
  ?.query({ name: "geolocation" })
  .then((p) => p.state === "granted" && setTimeout(prefetchAttraction, 3000))
  .catch(() => {});
renderSound();
renderModeSwitch();
renderCharacter();
renderMinuteChips();
renderTabs();
applyAtmosphere();
loadWeather();
setInterval(applyAtmosphere, 60 * 1000); // 1분마다 낮·밤 다시 확인
setInterval(loadWeather, 20 * 60 * 1000);
// 홈 화면 앱은 며칠씩 켜져 있을 수 있어서, 다시 열 때마다 시간·날씨를 새로 봐요.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    applyAtmosphere();
    loadWeather();
  }
});
updatePadding();
resetClock();
renderToday();
setMode("idle");
if (journey) {
  map.once("load", () => focusWalker(false));
  $("status").textContent = keepGoingText();
} else {
  $("status").textContent = T("목적지를 정하고 집중을 시작해요");
  getPosition().then((p) => map.jumpTo({ center: [p.lon, p.lat] }));
}
