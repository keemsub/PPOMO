// ☕ 후원하기: /support 페이지와 앱 안 후원 시트가 같이 써요.
(() => {
  const root = document.querySelector(".support-body");
  if (!root) return;
  const won = (n) => T("{n}원", { n: Number(n).toLocaleString("ko-KR") });
  const picked = () => root.querySelector('input[name="sp-tier"]:checked');

  // 금액을 고르면 아래 금액과 토스 링크(금액 미리 채움)를 바꿔요.
  function update() {
    const p = picked();
    if (!p) return;
    root.querySelector("#sp-tier-name").textContent = p.dataset.name;
    root.querySelector("#sp-tier-price").textContent = won(p.value);
    root.querySelectorAll('.sp-method[data-amount="true"]').forEach((a) => {
      a.href = a.dataset.base + "/" + p.value;
    });
  }
  root.querySelectorAll('input[name="sp-tier"]').forEach((r) => r.addEventListener("change", update));
  update();

  // 카카오페이 송금코드는 금액을 미리 채울 수 없어서, 누를 때 금액(숫자만)을 복사해 둬요.
  root.querySelectorAll('.sp-method[data-method="kakaopay"]').forEach((a) => {
    a.addEventListener("click", () => {
      const p = picked();
      if (!p) return;
      try { navigator.clipboard && navigator.clipboard.writeText(p.value).catch(() => {}); } catch (e) {}
      const note = root.querySelector("#sp-copied");
      note.textContent = T("✓ {amount}을 복사했어요. 금액 칸에 붙여 넣어 주세요", { amount: won(p.value) });
      note.hidden = false;
    });
  });

  // 방문 통계(GoatCounter)가 켜져 있으면 어떤 방법을 눌렀는지만 세요 (금액·개인정보 없음).
  root.querySelectorAll(".sp-method").forEach((a) => a.addEventListener("click", () => {
    try { window.goatcounter && window.goatcounter.count({ path: "event/support-" + a.dataset.method, event: true }); } catch (e) {}
  }));

  const share = root.querySelector("#sp-share");
  share.addEventListener("click", async () => {
    const data = { title: T("Pomotrip 뽀모트립"), text: T("집중한 만큼 캐릭터가 지도 위를 여행하는 뽀모도로 타이머"), url: location.origin + (typeof LANG !== "undefined" && LANG === "en" ? "/en" : "/") };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(data.url); share.textContent = T("✓ 주소를 복사했어요"); }
    } catch (e) {}
  });
})();
