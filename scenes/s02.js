// 範例場 2：影片素材當底圖（ctx.frame），上面再疊自己畫的東西。素材沒抽格時只畫說明字。看懂就刪。
(function () {
  const { seg, W, H, COL } = window.ENGINE;
  window.SCENES[2] = {
    draw(lt, ctx) {
      if (!window.FRAMES.demo) return `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="48" fill="${COL.fg}">node tools/extract-frames.mjs &lt;影片&gt; demo 之後這裡會是影片</text>`;
      const x = 200 + 600 * seg(lt, 0, ctx.dur); // 疊在影片上的標記，跟著場次進度走
      return ctx.frame('demo', 1 + lt)           // 從素材的第 1 秒開始播
        + `<circle cx="${x}" cy="${H / 2}" r="40" fill="none" stroke="${COL.accent}" stroke-width="8"/>`;
    },
  };
})();
