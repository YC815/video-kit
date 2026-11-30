// 畫面引擎：window.renderAt(t) 是時間的純函數。不用 Math.random、計時器、CSS 動畫；要亂數用 hash／noise。
// 場次畫面由 scenes/*.js 註冊：window.SCENES[場次編號] = { draw(lt, ctx) → SVG 字串, subs?: false }
//   lt＝場次內秒數；ctx＝{ no, dur, t0, lines, at(詞, 第幾次), frame(素材名, 素材秒數, 屬性) }
// 顏色、字型、字幕樣式全部讀 style.json（window.STYLE），這個檔不寫任何美術決定。
(function () {
  const TL = window.TIMELINE, ST = window.STYLE, FR = window.FRAMES || {};
  const W = ST.width, H = ST.height;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  /** t 從 a 走到 b 的進度 0..1 */
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ease = {
    linear: (k) => k,
    out: (k) => 1 - Math.pow(1 - k, 3),
    in: (k) => k * k * k,
    inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  };
  // 固定種子的偽亂數
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const noise = (seed, x) => { // 一維平滑雜訊 −1..1
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    return lerp(hash(seed * 97 + i) * 2 - 1, hash(seed * 97 + i + 1) * 2 - 1, u);
  };

  // ---- 場次與時間 ----
  const sceneOf = (t) => TL.scenes.find((S) => t >= S.start && t < S.end) || TL.scenes[TL.scenes.length - 1];
  const lineById = Object.fromEntries(TL.lines.map((L) => [L.id, L]));
  /** 場次內「講到某個詞」的時間（場次內秒數）；nth＝第幾次出現（0 起算）；找不到直接丟錯，改稿後才不會默默對不上 */
  function makeAt(S) {
    return (word, nth = 0) => {
      let n = nth;
      for (const id of S.lines) {
        const L = lineById[id]; let from = 0;
        for (;;) {
          const i = L.text.indexOf(word, from);
          if (i < 0) break;
          if (n === 0) return L.charT[i] - S.start;
          n--; from = i + 1;
        }
      }
      throw new Error(`第 ${S.no} 場旁白裡找不到「${word}」（第 ${nth + 1} 次）`);
    };
  }
  /** 影片素材的一格：先跑 node tools/extract-frames.mjs <影片> <素材名>。srcSec＝素材自己的秒數。 */
  function frame(name, srcSec, attrs = '') {
    const m = FR[name];
    if (!m) throw new Error(`沒有素材「${name}」的逐格圖：先跑 node tools/extract-frames.mjs <影片> ${name}`);
    const n = clamp(Math.round((srcSec - m.from) * m.fps) + 1, 1, m.frames);
    return `<image href="${m.base}/${String(n).padStart(5, '0')}.jpg" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" ${attrs}/>`;
  }

  // ---- 字幕：一行放不下時在標點（或空白）處斷成兩行 ----
  const SB = ST.subtitle || {};
  const SUB_FONT = `${SB.weight || 400} ${SB.size || 44}px ${ST.fontFamily}`;
  const SUB_MAXW = W * (SB.maxWidth || 0.84);
  let mctx = null;
  const measure = (s) => { mctx = mctx || document.createElement('canvas').getContext('2d'); mctx.font = SUB_FONT; return mctx.measureText(s).width; };
  const subCache = {};
  function subLayout(L) {
    if (subCache[L.id]) return subCache[L.id];
    let out = L.text;
    if (measure(L.text) > SUB_MAXW) {
      let cuts = [...L.text.matchAll(/[，、：；,;:]/g)].map((m) => m.index + 1);
      if (!cuts.length) cuts = [...L.text.matchAll(/\s/g)].map((m) => m.index + 1);
      let best = -1, bs = Infinity;
      for (const i of cuts.filter((i) => i < L.text.length)) { const s = Math.abs(measure(L.text.slice(0, i)) - measure(L.text.slice(i))); if (s < bs) { bs = s; best = i; } }
      if (best > 0) out = L.text.slice(0, best).trimEnd() + '\n' + L.text.slice(best).trimStart();
    }
    return (subCache[L.id] = out);
  }
  const SUB_PRE = 0.05, SUB_POST = 0.35;
  const subLine = (t) => TL.lines.find((L) => t >= L.voiceStart - SUB_PRE && t < L.voiceEnd + SUB_POST && t < L.end);

  // ---- 套 style.json ----
  const elStage = document.getElementById('stage'), elScene = document.getElementById('scene'), elSub = document.getElementById('sub'), elSubText = elSub.firstElementChild;
  for (const f of ST.fonts || []) document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `@font-face { font-family: '${f.family}'; font-weight: ${f.weight || 400}; src: url('${f.file}'); }` }));
  document.body.style.background = ST.colors.bg;
  Object.assign(elStage.style, { width: W + 'px', height: H + 'px', background: ST.colors.bg, fontFamily: ST.fontFamily });
  elScene.setAttribute('viewBox', `0 0 ${W} ${H}`); elScene.setAttribute('width', W); elScene.setAttribute('height', H);
  elScene.style.fontFamily = ST.fontFamily;
  Object.assign(elSub.style, { width: W + 'px', bottom: (SB.bottom ?? 70) + 'px', fontSize: (SB.size || 44) + 'px', fontWeight: String(SB.weight || 400), color: SB.color || ST.colors.fg, textShadow: SB.shadow || 'none' });
  elSubText.style.background = SB.box || 'transparent';

  window.SCENES = window.SCENES || {};
  window.ENGINE = { clamp, lerp, seg, ease, hash, noise, W, H, STYLE: ST, COL: ST.colors };

  /** 畫第 t 秒；回傳 Promise，等這一格用到的圖片都載入完才 resolve（render.mjs 會等它） */
  window.renderAt = function (t) {
    const S = sceneOf(t), lt = t - S.start, sc = window.SCENES[S.no];
    const ctx = { no: S.no, dur: S.end - S.start, t0: S.start, at: makeAt(S), lines: S.lines.map((id) => lineById[id]), frame };
    elScene.innerHTML = sc ? sc.draw(lt, ctx) : '';
    elScene.style.opacity = ST.sceneFadeIn ? String(seg(lt, 0, ST.sceneFadeIn)) : '1';
    const L = SB.enabled !== false && !(sc && sc.subs === false) ? subLine(t) : null;
    elSubText.textContent = L ? subLayout(L) : '';
    elSubText.style.visibility = L ? 'visible' : 'hidden';
    const imgs = [...elScene.querySelectorAll('image')];
    return Promise.all(imgs.map((im) => new Promise((res) => { im.addEventListener('load', res, { once: true }); im.addEventListener('error', () => { console.error('圖片載入失敗 ' + im.getAttribute('href')); res(); }, { once: true }); })));
  };

  window.startEngine = function () {
    const sample = TL.lines.map((L) => L.text).join('').slice(0, 400) || 'A';
    const loads = (ST.fonts || []).map((f) => document.fonts.load(`${f.weight || 400} 40px '${f.family}'`, sample));
    return Promise.all(loads).then(() => document.fonts.ready).then(() => window.renderAt(0)).then(() => { window.READY = true; });
  };
})();
