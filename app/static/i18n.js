// 여러 나라 말: 코드에는 한국어 문장을 쓰고, T("한국어")가 고른 말로 바꿔 줘요.
// 번역 사전은 서버가 <script id="i18n-dict">에 넣어 줘요 (원본: app/i18n/en.json).
// 예) T("{m}분", { m: 25 }) → 한국어 "25분", 영어 "25 min"
const LANG = document.documentElement.lang === "en" ? "en" : "ko";
const I18N = (() => {
  try {
    return JSON.parse(document.getElementById("i18n-dict")?.textContent || "{}");
  } catch {
    return {};
  }
})();
function T(text, values) {
  let out = (LANG !== "ko" && I18N[text]) || text;
  if (values) out = out.replace(/\{(\w+)\}/g, (all, key) => (key in values ? values[key] : all));
  return out;
}
// 지금 보는 말을 기억해요. 다음에 첫 화면(/)으로 와도 이 말로 열려요.
try {
  document.cookie = `lang=${LANG}; path=/; max-age=31536000; samesite=lax`;
} catch {}
