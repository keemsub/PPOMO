// Pomotrip 보상형 광고: "끝까지 보면 선물"을 주는 광고 한 편을 보여줘요.
// 사용법: const watched = await Ads.showRewarded({ provider, seconds }) → 끝까지 봤으면 true
//
// provider (서버 환경변수 AD_PROVIDER)
// - mock    : 진짜 광고 대신 '광고 자리' 화면을 보여줘요. 돈이 안 들고, 흐름을 시험하기 좋아요. (기본값)
// - adsense : 구글 애드센스의 보상형 광고 (H5 게임 광고). 애드센스 승인을 받은 뒤 ADSENSE_CLIENT를 넣으면 돼요.
// - off     : 광고를 끄면 선물 카드도 안 보여요.
// 다른 광고 회사를 붙이고 싶으면 아래 PROVIDERS에 함수 하나를 더 쓰면 돼요.
(function () {
  const $ = (id) => document.getElementById(id);

  // ---------- mock: 광고 자리 화면 ----------
  function mock({ seconds = 15 } = {}) {
    return new Promise((resolve) => {
      const modal = $("ad-modal");
      const bar = $("ad-bar");
      const left = $("ad-left");
      const btn = $("ad-close");
      let remain = seconds;
      let finished = false;
      bar.style.transition = "none";
      bar.style.width = "0%";
      modal.hidden = false;
      requestAnimationFrame(() => {
        bar.style.transition = `width ${seconds}s linear`;
        bar.style.width = "100%";
      });
      const tick = () => {
        left.textContent = remain > 0 ? T("{n}초 뒤에 선물을 받아요", { n: remain }) : T("다 봤어요!");
        btn.textContent = remain > 0 ? T("그만 볼래요") : T("선물 받기 🎁");
        btn.classList.toggle("ready", remain <= 0);
      };
      tick();
      const timer = setInterval(() => {
        remain -= 1;
        if (remain <= 0) {
          finished = true;
          clearInterval(timer);
        }
        tick();
      }, 1000);
      btn.onclick = () => {
        clearInterval(timer);
        modal.hidden = true;
        resolve(finished);
      };
    });
  }

  // ---------- adsense: 구글 H5 게임 광고의 보상형 광고 ----------
  // 애드센스에서 'H5 게임 광고' 사용 승인을 받아야 광고가 나와요. 광고가 없으면 false를 돌려줘요.
  let adsenseReady = null;
  function loadAdsense(client) {
    if (adsenseReady) return adsenseReady;
    adsenseReady = new Promise((resolve) => {
      window.adsbygoogle = window.adsbygoogle || [];
      window.adBreak = window.adConfig = (o) => window.adsbygoogle.push(o);
      const s = document.createElement("script");
      s.async = true;
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
      s.dataset.adFrequencyHint = "30s";
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
      window.adConfig({ preloadAdBreaks: "on", sound: "on" });
    });
    return adsenseReady;
  }
  async function adsense({ client } = {}) {
    if (!client || !(await loadAdsense(client))) return false;
    return new Promise((resolve) => {
      let viewed = false;
      window.adBreak({
        type: "reward",
        name: "break-gift",
        beforeReward: (showAdFn) => showAdFn(),
        adViewed: () => (viewed = true),
        adDismissed: () => (viewed = false),
        adBreakDone: () => resolve(viewed),
      });
    });
  }

  const PROVIDERS = { mock, adsense };

  async function showRewarded(config = {}) {
    const show = PROVIDERS[config.provider] || mock;
    try {
      return await show(config);
    } catch {
      return false;
    }
  }

  window.Ads = { showRewarded };
})();
