// 範例場 3：subs: false 表示這場不出字幕（例如片尾）。看懂就刪。
(function () {
  const { seg, W, H, COL } = window.ENGINE;
  window.SCENES[3] = {
    subs: false,
    draw(lt, ctx) {
      const out = 1 - seg(lt, ctx.dur - 0.5, ctx.dur); // 場尾 0.5 秒淡出
      return `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="96" fill="${COL.fg}" opacity="${out}">片尾放這裡</text>`;
    },
  };
})();
