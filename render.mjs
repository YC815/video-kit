// 逐格渲染：index.html 的 window.renderAt(t) → 截圖（.cache/render/）→ ffmpeg 合成 mp4（libx264、yuv420p）。
//   node render.mjs                         全片 → out/full.mp4
//   node render.mjs --scene=2               只渲染第 2 場 → out/s02.mp4
//   node render.mjs --scale=0.5             輸出倍率（預覽用）
//   node render.mjs --stills=2@1.5,3@0:end  只截 png：「場次@場內秒數」或全片秒數，冒號後是檔名 → --outdir（預設 .cache/stills）
//   其他：--workers=3、--keep（保留逐格圖）、--demo（style.json 還沒訪談也照跑，只給測試安裝用）
// Chrome 路徑：環境變數 CHROME_PATH，沒設就用 Playwright 找系統的 Chrome。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const STYLE = read('style.json');
if (!STYLE.interviewed && !arg.demo) {
  console.error('style.json 的 interviewed 還是 false：先做 AGENTS.md 第 1 節的風格訪談，使用者選定後填好 style.json。只想測安裝請加 --demo。');
  process.exit(1);
}
if (!fs.existsSync(path.join(ROOT, 'timeline.json'))) { console.error('沒有 timeline.json：先跑 node build-timeline.mjs'); process.exit(1); }
const TL = read('timeline.json');
const FPS = TL.fps, W = STYLE.width, H = STYLE.height, SCALE = parseFloat(arg.scale || '1');
const run = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: 'inherit' }); if (r.status !== 0) throw new Error(`${cmd} 失敗`); };

// 影片素材的逐格圖：.cache/frames/<name>/manifest.json（tools/extract-frames.mjs 產生）
const FRAMES = {};
const FR = path.join(ROOT, '.cache/frames');
if (fs.existsSync(FR)) for (const n of fs.readdirSync(FR)) {
  const m = path.join(FR, n, 'manifest.json');
  if (fs.existsSync(m)) FRAMES[n] = { ...JSON.parse(fs.readFileSync(m, 'utf8')), base: pathToFileURL(path.join(FR, n)).href };
}
const sceneFiles = fs.readdirSync(path.join(ROOT, 'scenes')).filter((f) => f.endsWith('.js')).sort();

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb', '--disable-gpu', '--allow-file-access-from-files'],
});
async function openPage() {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
  await page.addInitScript(([tl, st, fr]) => { window.TIMELINE = tl; window.STYLE = st; window.FRAMES = fr; }, [TL, STYLE, FRAMES]);
  page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('PAGE:', m.text()); });
  await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
  await page.addScriptTag({ path: path.join(ROOT, 'engine.js') });
  for (const f of sceneFiles) await page.addScriptTag({ path: path.join(ROOT, 'scenes', f) });
  await page.evaluate(() => window.startEngine());
  return page;
}
async function shot(page, t, file) {
  await page.evaluate((t) => window.renderAt(t), t); // 等這一格的圖片載入
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: file, type: 'png', clip: { x: 0, y: 0, width: W, height: H }, animations: 'disabled', caret: 'hide' });
}
const sceneT = (s) => { if (!s.includes('@')) return parseFloat(s); const [no, x] = s.split('@'); const S = TL.scenes.find((q) => q.no === +no); if (!S) throw new Error(`沒有第 ${no} 場`); return S.start + parseFloat(x); };
try {
  if (arg.stills) {
    const outdir = typeof arg.outdir === 'string' ? path.resolve(arg.outdir) : path.join(ROOT, '.cache/stills');
    fs.mkdirSync(outdir, { recursive: true });
    const page = await openPage();
    for (const item of String(arg.stills).split(',')) {
      const [s, name] = item.split(':');
      const f = path.join(outdir, `${name || s.replace('@', '_')}.png`);
      await shot(page, sceneT(s), f);
      console.log(`${sceneT(s).toFixed(3)}s → ${f}`);
    }
  } else {
    let from = 0, to = TL.total, tag = 'full';
    if (arg.scene) {
      const S = TL.scenes.find((x) => x.no === +arg.scene);
      if (!S) throw new Error(`沒有第 ${arg.scene} 場`);
      from = S.start; to = S.end; tag = `s${String(S.no).padStart(2, '0')}`;
    }
    let out = path.join(ROOT, `out/${tag}.mp4`);
    if (SCALE !== 1) out = out.replace(/\.mp4$/, `@${SCALE}x.mp4`);
    const f0 = Math.round(from * FPS), N = Math.round(to * FPS) - f0;
    const dir = path.join(ROOT, `.cache/render/${tag}_${SCALE}`);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });
    const WORKERS = Math.min(N, parseInt(arg.workers || '3', 10));
    console.log(`渲染 ${N} 格（${from.toFixed(2)}–${to.toFixed(2)} 秒，倍率 ${SCALE}），${WORKERS} 個 worker`);
    const pages = await Promise.all(Array.from({ length: WORKERS }, openPage));
    const t0 = Date.now(); let done = 0;
    const per = Math.ceil(N / WORKERS);
    await Promise.all(pages.map(async (page, w) => {
      for (let i = w * per; i < Math.min(N, (w + 1) * per); i++) {
        await shot(page, (f0 + i) / FPS, path.join(dir, `f${String(i).padStart(5, '0')}.png`));
        if (++done % 90 === 0) console.log(`  ${done}/${N}`);
      }
    }));
    console.log(`逐格完成 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
    await browser.close();
    run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%05d.png'),
      '-vf', 'format=rgb24,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-r', String(FPS), '-movflags', '+faststart', out]);
    if (!arg.keep) fs.rmSync(dir, { recursive: true, force: true });
    console.log('輸出 →', out);
  }
} finally { try { await browser.close(); } catch {} }
