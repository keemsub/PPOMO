// 뽀모트립 메인 캐릭터 그림: 새록이와 채소·열매 친구들. 모두 이 파일에서 직접 그린 독자 디자인이에요.
// 집중한 시간이 쌓이면 0~4단계로 자라요 (단계 기준은 서버의 app/friends.py).
// 사용법: Friends.svg("saerok", 2) → SVG 글자
(function () {
  const INK = "#3a2e2a";
  const LEAF = "#86cf9d";
  const LEAF_D = "#5fb27f";
  // 단계마다 몸이 조금씩 커져요
  const SCALE = [0.74, 0.82, 0.9, 0.96, 1];

  // 얼굴: 눈 두 개, 볼, 입. y는 눈 높이
  function face(y, { gap = 13, blush = "#ffb7b0", mouth = 8 } = {}) {
    const l = 60 - gap;
    const r = 60 + gap;
    return (
      `<ellipse cx="${l - 7}" cy="${y + 9}" rx="6" ry="3.6" fill="${blush}" opacity=".65"/><ellipse cx="${r + 7}" cy="${y + 9}" rx="6" ry="3.6" fill="${blush}" opacity=".65"/>` +
      `<circle cx="${l}" cy="${y}" r="3.6" fill="${INK}"/><circle cx="${r}" cy="${y}" r="3.6" fill="${INK}"/>` +
      `<circle cx="${l + 1.2}" cy="${y - 1.4}" r="1.2" fill="#fff"/><circle cx="${r + 1.2}" cy="${y - 1.4}" r="1.2" fill="#fff"/>` +
      `<path d="M57 ${y + mouth - 1} Q60 ${y + mouth + 2.5} 63 ${y + mouth - 1}" stroke="${INK}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`
    );
  }

  const feet = (fill, line) =>
    `<g class="pet-legs"><ellipse cx="48" cy="111" rx="7" ry="4.5" fill="${fill}" stroke="${line}" stroke-width="2"/>` +
    `<ellipse cx="72" cy="111" rx="7" ry="4.5" fill="${fill}" stroke="${line}" stroke-width="2"/></g>`;

  // 다 자란 단계(4)의 반짝이
  const sparkles = () =>
    `<g fill="#ffd978">` +
    [[16, 40, 1], [104, 30, 0.8], [100, 74, 0.6]]
      .map(([x, y, s]) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -7 Q1.2 -1.2 7 0 Q1.2 1.2 0 7 Q-1.2 1.2 -7 0 Q-1.2 -1.2 0 -7Z"/>`)
      .join("") +
    `</g>`;

  const leaf = (x, y, angle, len = 14, w = 7, fill = LEAF) =>
    `<path transform="translate(${x} ${y}) rotate(${angle})" d="M0 0 Q${w} ${-len / 2} 0 ${-len} Q${-w} ${-len / 2} 0 0Z" fill="${fill}" stroke="${LEAF_D}" stroke-width="1.3"/>`;

  const flower = (x, y, petal = "#ffc6d3", line = "#f2a3b6", center = "#ffd978", s = 1) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><g fill="${petal}" stroke="${line}" stroke-width="1.2">` +
    [0, 72, 144, 216, 288].map((a) => `<ellipse cx="0" cy="-6" rx="4.5" ry="6" transform="rotate(${a})"/>`).join("") +
    `</g><circle r="3.5" fill="${center}"/></g>`;

  // ---------- 새록이: 하얀 찹쌀떡 몸에 새싹 ----------
  function saerok(stage) {
    const body = "#fffaf1";
    const line = "#ecdcc8";
    const stem = (top) => `<path d="M60 42 Q59 ${(42 + top) / 2} 60 ${top}" stroke="${LEAF_D}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    const tops = [
      // 씨앗: 동그란 떡잎 두 장이 빼꼼
      stem(34) + `<ellipse cx="54" cy="33" rx="6" ry="4" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.3"/><ellipse cx="66" cy="33" rx="6" ry="4" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.3"/>`,
      // 새싹: 잎 두 장
      stem(26) + `<path d="M60 30 Q48 32 44 22 Q56 18 60 30Z" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.3"/><path d="M60 28 Q72 28 76 20 Q64 16 60 28Z" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.3"/>`,
      // 쑥쑥: 잎이 네 장
      stem(14) + leaf(60, 34, -60, 16, 7) + leaf(60, 32, 62, 16, 7) + leaf(60, 22, -38, 13, 6) + leaf(60, 20, 40, 13, 6),
      // 봉오리
      stem(14) + leaf(60, 34, -60, 16, 7) + leaf(60, 32, 62, 16, 7) + leaf(60, 24, -40, 13, 6) + leaf(60, 22, 40, 13, 6) +
        `<ellipse cx="60" cy="10" rx="5.5" ry="7" fill="#ffc6d3" stroke="#f2a3b6" stroke-width="1.3"/><path d="M55 13 Q60 18 65 13" fill="${LEAF}"/>`,
      // 활짝 꽃
      stem(14) + leaf(60, 34, -60, 16, 7) + leaf(60, 32, 62, 16, 7) + leaf(60, 24, -40, 13, 6) + leaf(60, 22, 40, 13, 6) +
        flower(60, 9, "#ffc6d3", "#f2a3b6", "#ffd978", 1.15) +
        `<path d="M60 30 Q70 22 78 22" stroke="${LEAF_D}" stroke-width="2" fill="none"/>` + flower(80, 21, "#fff1a8", "#f0d36a", "#ffb36b", 0.6),
    ];
    return (
      feet(body, line) +
      tops[stage] +
      `<path d="M60 42 C36 42 22 64 22 84 C22 102 38 110 60 110 C82 110 98 102 98 84 C98 64 84 42 60 42Z" fill="${body}" stroke="${line}" stroke-width="2.2"/>` +
      `<ellipse cx="40" cy="60" rx="6" ry="3.5" fill="#fff" transform="rotate(-35 40 60)"/>` +
      face(77)
    );
  }

  // ---------- 몽글이: 보랏빛 아기 양파. 파 줄기가 자라고 마지막엔 보라 양파꽃 ----------
  function onion(stage) {
    const body = "#f6e4f2";
    const line = "#d7aed0";
    const shoot = (x, top, bend = 0) =>
      `<path d="M${x} 46 Q${x + bend} ${(46 + top) / 2} ${x + bend * 1.6} ${top}" stroke="#7cc58e" stroke-width="5.5" fill="none" stroke-linecap="round"/>` +
      `<path d="M${x} 46 Q${x + bend} ${(46 + top) / 2} ${x + bend * 1.6} ${top}" stroke="#a5dcb0" stroke-width="2" fill="none" stroke-linecap="round" opacity=".7"/>`;
    const tops = [
      shoot(60, 36),
      shoot(60, 22, 2),
      shoot(56, 24, -5) + shoot(64, 20, 5),
      shoot(53, 22, -8) + shoot(60, 10, 0) + shoot(67, 20, 8),
      shoot(53, 24, -8) + shoot(67, 22, 8) + shoot(60, 14, 0) +
        // 양파꽃: 보라 방울방울
        `<g fill="#c9a2e8" stroke="#a983d0" stroke-width="1">` +
        [[0, 0], [-6, -3], [6, -3], [-4, 4], [4, 4], [0, -7], [-8, 3], [8, 3], [0, 7]]
          .map(([dx, dy]) => `<circle cx="${60 + dx}" cy="${8 + dy}" r="3.6"/>`)
          .join("") +
        `</g>`,
    ];
    return (
      feet(body, line) +
      tops[stage] +
      // 양파 몸: 위가 뾰족하고 아래가 동그래요
      `<path d="M60 40 C54 54 24 60 24 84 C24 102 40 110 60 110 C80 110 96 102 96 84 C96 60 66 54 60 40Z" fill="${body}" stroke="${line}" stroke-width="2.2"/>` +
      `<path d="M60 44 C50 60 38 70 40 100 M60 44 C70 60 82 70 80 100" stroke="${line}" stroke-width="1.5" fill="none" opacity=".7"/>` +
      `<ellipse cx="42" cy="68" rx="5" ry="3" fill="#fff" transform="rotate(-40 42 68)"/>` +
      `<path d="M54 110 q-2 4 -5 5 M60 110 v5 M66 110 q2 4 5 5" stroke="#d9c2a6" stroke-width="1.6" fill="none" stroke-linecap="round"/>` +
      face(82, { blush: "#ff9fbf" })
    );
  }

  // ---------- 방울이: 방울토마토. 초록에서 빨강으로 익어 가요 ----------
  function tomato(stage) {
    const colors = ["#a7d983", "#d7e27c", "#ffbe63", "#ff7f6b", "#ff6a5c"];
    const lines = ["#82bd62", "#b8c45c", "#efa047", "#e9604f", "#e0503f"];
    const body = colors[stage];
    const line = lines[stage];
    const calyx =
      `<path d="M60 38 L60 28" stroke="${LEAF_D}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M60 44 L47 38 L54 46 L42 50 L56 49 L60 56 L64 49 L78 50 L66 46 L73 38Z" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.3" stroke-linejoin="round"/>`;
    const extra = [
      "",
      "",
      leaf(60, 30, 50, 12, 5),
      leaf(60, 30, 50, 12, 5) + leaf(60, 32, -55, 12, 5),
      leaf(60, 30, 50, 12, 5) + leaf(60, 32, -55, 12, 5) + flower(60, 24, "#fff1a8", "#f0d36a", "#ffb36b", 0.75),
    ][stage];
    return (
      feet(body, line) +
      extra +
      `<circle cx="60" cy="78" r="34" fill="${body}" stroke="${line}" stroke-width="2.2"/>` +
      `<ellipse cx="44" cy="62" rx="7" ry="4" fill="#fff" opacity=".75" transform="rotate(-35 44 62)"/>` +
      (stage >= 3 ? `<circle cx="52" cy="56" r="2" fill="#fff" opacity=".8"/>` : "") +
      calyx +
      face(80, { blush: stage >= 3 ? "#ffd0c4" : "#ffb7b0" })
    );
  }

  // ---------- 당당이: 꼬마 당근. 잎이 무성해지고 마지막엔 하얀 당근꽃 ----------
  function carrot(stage) {
    const body = "#ffa95c";
    const line = "#ec8a3a";
    const greens = [
      leaf(60, 46, 0, 12, 5),
      leaf(60, 46, -22, 16, 6) + leaf(60, 46, 22, 16, 6),
      leaf(60, 46, -34, 18, 7) + leaf(60, 46, 34, 18, 7) + leaf(60, 46, 0, 22, 7),
      leaf(60, 46, -50, 18, 7) + leaf(60, 46, 50, 18, 7) + leaf(60, 46, -20, 24, 8) + leaf(60, 46, 20, 24, 8) + leaf(60, 46, 0, 28, 8),
      leaf(60, 46, -50, 18, 7) + leaf(60, 46, 50, 18, 7) + leaf(60, 46, -22, 24, 8) + leaf(60, 46, 22, 24, 8) +
        `<path d="M60 46 L60 16" stroke="${LEAF_D}" stroke-width="2.4"/>` +
        // 레이스 같은 하얀 꽃송이
        `<g fill="#fffdf6" stroke="#e8dfcf" stroke-width=".8">` +
        [[-9, 2], [-5, -3], [0, -5], [5, -3], [9, 2], [-4, 3], [4, 3], [0, 0]]
          .map(([dx, dy]) => `<circle cx="${60 + dx}" cy="${14 + dy}" r="3.2"/>`)
          .join("") +
        `</g>`,
    ];
    return (
      feet("#ffc28a", line) +
      greens[stage] +
      `<path d="M60 44 C86 44 98 54 96 70 C94 86 76 106 60 110 C44 106 26 86 24 70 C22 54 34 44 60 44Z" fill="${body}" stroke="${line}" stroke-width="2.2"/>` +
      `<path d="M30 84 q5 2 9 0 M82 88 q4 2 8 -1 M44 100 q4 2 7 0" stroke="${line}" stroke-width="1.6" fill="none" stroke-linecap="round"/>` +
      `<ellipse cx="40" cy="56" rx="6" ry="3.4" fill="#fff" opacity=".8" transform="rotate(-25 40 56)"/>` +
      face(70, { blush: "#ff8a7a" })
    );
  }

  // ---------- 토리: 도토리. 싹이 트고 잎이 나서 마지막엔 머리에 작은 참나무 ----------
  function acorn(stage) {
    const nut = "#e2ae74";
    const line = "#c38a52";
    const cap = "#a8724a";
    const oak = (x, y, angle, s = 1) =>
      `<path transform="translate(${x} ${y}) rotate(${angle}) scale(${s})" d="M0 0 C-4 -2 -7 -4 -5 -7 C-8 -9 -7 -12 -4 -12 C-6 -15 -4 -18 -1 -17 C0 -20 2 -20 3 -17 C6 -18 8 -15 6 -12 C9 -12 10 -9 7 -7 C9 -4 6 -2 0 0Z" fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.2"/>`;
    const tops = [
      `<path d="M60 36 L60 30" stroke="${cap}" stroke-width="4" stroke-linecap="round"/>`,
      `<path d="M60 36 Q60 28 60 24" stroke="${LEAF_D}" stroke-width="3" fill="none" stroke-linecap="round"/>` + leaf(60, 26, -55, 10, 5) + leaf(60, 26, 55, 10, 5),
      `<path d="M60 36 Q60 26 61 18" stroke="${LEAF_D}" stroke-width="3" fill="none" stroke-linecap="round"/>` + oak(61, 20, -30, 1.1) + oak(60, 28, 50, 0.9),
      `<path d="M60 36 Q60 26 60 18" stroke="#9c6b45" stroke-width="3.6" fill="none" stroke-linecap="round"/><path d="M60 24 Q66 20 72 20 M60 28 Q54 24 48 24" stroke="#9c6b45" stroke-width="2.4" fill="none" stroke-linecap="round"/>` +
        oak(60, 20, 0, 1.0) + oak(72, 21, 55, 0.95) + oak(48, 25, -55, 0.95),
      // 작은 참나무
      `<path d="M60 38 L60 20" stroke="#9c6b45" stroke-width="5" stroke-linecap="round"/>` +
        `<g fill="${LEAF}" stroke="${LEAF_D}" stroke-width="1.4"><circle cx="47" cy="22" r="10"/><circle cx="73" cy="22" r="10"/><circle cx="60" cy="14" r="12"/><circle cx="60" cy="25" r="10"/></g>` +
        `<g><ellipse cx="50" cy="25" rx="2.6" ry="3.2" fill="${nut}"/><path d="M47.4 23.6 Q50 21 52.6 23.6Z" fill="${cap}"/><ellipse cx="70" cy="18" rx="2.6" ry="3.2" fill="${nut}"/><path d="M67.4 16.6 Q70 14 72.6 16.6Z" fill="${cap}"/></g>`,
    ];
    return (
      feet(nut, line) +
      tops[stage] +
      `<path d="M28 62 C28 92 44 110 60 110 C76 110 92 92 92 62Z" fill="${nut}" stroke="${line}" stroke-width="2.2"/>` +
      `<path d="M24 64 C24 44 40 36 60 36 C80 36 96 44 96 64 Q60 72 24 64Z" fill="${cap}" stroke="#8a5a37" stroke-width="2"/>` +
      `<g stroke="#8a5a37" stroke-width="1.2" opacity=".6"><path d="M36 50 l6 6 M48 44 l6 6 M60 42 l6 6 M72 44 l6 6 M84 50 l4 4 M42 44 l-6 6 M56 42 l-6 6 M70 42 l-6 6 M82 46 l-6 6"/></g>` +
      `<ellipse cx="42" cy="76" rx="5" ry="3" fill="#fff" opacity=".7" transform="rotate(-40 42 76)"/>` +
      face(84, { blush: "#ff9a8a" })
    );
  }

  const DRAW = { saerok, onion, tomato, carrot, acorn };

  function svg(id, stage = 0) {
    const draw = DRAW[id] || saerok;
    const s = Math.max(0, Math.min(4, stage | 0));
    const k = SCALE[s];
    return (
      `<svg class="friend-svg" viewBox="0 -2 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      (s === 4 ? sparkles() : "") +
      `<g transform="translate(60 116) scale(${k}) translate(-60 -116)">${draw(s)}</g></svg>`
    );
  }

  window.Friends = { svg, ids: Object.keys(DRAW) };
})();
