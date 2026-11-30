// 範例場 1：動作的時間點掛在旁白的詞上（ctx.at），不寫死秒數。看懂就刪。
// 這三個範例只示範寫法，造型不是建議的風格。
(function () {
  const { seg, ease, lerp, W, H, COL } = window.ENGINE;
  window.SCENES[1] = {
    draw(lt, ctx) {
      const tBox = ctx.at('方塊');            // 第一次講到「方塊」
      const tShow = ctx.at('方塊', 1);        // 第二次
      const k = ease.out(seg(lt, tShow, tShow + 0.5));
      const size = lerp(0, 260, k);
      return `<text x="${W / 2}" y="${H * 0.3}" text-anchor="middle" font-size="64" fill="${COL.fg}">動作掛在詞上：ctx.at('方塊', 1) = ${tShow.toFixed(2)} 秒</text>`
        + `<rect x="${W / 2 - size / 2}" y="${H * 0.55 - size / 2}" width="${size}" height="${size}" fill="${COL.accent}" opacity="${seg(lt, tBox, tBox + 0.2) * 0.25 + k * 0.75}"/>`;
    },
  };
})();
