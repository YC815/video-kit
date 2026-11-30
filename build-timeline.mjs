// 時間軸：script.json ＋ voice/<id>.wav（vo-process 後製）＋ asr/<id>.json → timeline.json
//   node build-timeline.mjs
// - 字幕文字＝said（沒有就用 text）；時間軸的 text 欄位就是字幕文字，orig 是原稿。
// - 每句長度＝lead ＋ 旁白 ＋ tail（進位到整格）。voice/ 沒有時退回 recordings/human/，再沒有就用字數估計（字數÷cps，英文詞算 2）。
// - 逐字時間：字幕文字與 asr 的字做序列對齊，對上的取 asr 時間，對不上的依前後內插；沒有 asr 時在句內線性分配。
// - 每場長度＝旁白＋場尾留白（padEnd），夾在該場的 min／max 之間。設了 target 與 fill 時，把不足的秒數平均補到 fill 列的場次。
// - 場次編號＝script.json 每句 scene 欄位開頭的數字（"3 示範" → 第 3 場）。
// 全部參數寫在 script.json 的 timing：
//   { "lead": 0.2, "tail": 0.4, "cps": 4.3, "padEnd": 0.6, "target": null, "fill": [], "minTotal": null, "maxTotal": null,
//     "scenes": { "3": { "padEnd": 1.2, "min": 8, "max": 12 } } }
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.json'), 'utf8'));
const TM = script.timing || {};
const FPS = script.fps || 30, LEAD = TM.lead ?? 0.2, TAIL = TM.tail ?? 0.4, CPS = TM.cps ?? 4.3, PAD = 0.05;
const sceneCfg = (n) => ({ padEnd: TM.padEnd ?? 0.6, ...((TM.scenes || {})[n] || {}) });
const TOKEN = /[A-Za-z0-9]+(?:[-.'][A-Za-z0-9]+)*|[㐀-鿿豈-﫿]/gu;
const SILENT = /[\s，。：；！？、「」『』\-]/;
const r3 = (v) => +v.toFixed(3);
const frames = (x) => Math.ceil(x * FPS - 1e-6) / FPS;

const wavDuration = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

// ---- asr 對齊 ----
function asrChars(id) {
  const f = path.join(ROOT, 'asr', `${id}.json`);
  if (!fs.existsSync(f)) return null;
  const out = [];
  for (const w of JSON.parse(fs.readFileSync(f, 'utf8')).words) {
    const cs = [...w.word].filter((c) => !SILENT.test(c) && !/[,.?!]/.test(c));
    cs.forEach((c, k) => out.push({ c: c.toLowerCase(), t: w.start + (w.end - w.start) * (k / cs.length) }));
  }
  return out.length ? out : null;
}
function align(a, b) { // 回傳 a[i] 對到的 b 索引（或 -1）
  const n = a.length, m = b.length, MAT = 2, SUB = -1, GAP = -2;
  const S = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const B = Array.from({ length: n + 1 }, () => new Int8Array(m + 1));
  for (let i = 1; i <= n; i++) { S[i][0] = i * GAP; B[i][0] = 1; }
  for (let j = 1; j <= m; j++) { S[0][j] = j * GAP; B[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const d = S[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? MAT : SUB), u = S[i - 1][j] + GAP, l = S[i][j - 1] + GAP;
    if (d >= u && d >= l) { S[i][j] = d; B[i][j] = 0; } else if (u >= l) { S[i][j] = u; B[i][j] = 1; } else { S[i][j] = l; B[i][j] = 2; }
  }
  const map = new Array(n).fill(-1);
  for (let i = n, j = m; i > 0 || j > 0;) { const k = B[i][j]; if (k === 0) { map[i - 1] = j - 1; i--; j--; } else if (k === 1) i--; else j--; }
  return map;
}
/** 每個字元的時間（相對旁白起點）；沒有 asr 時按字權重線性分配 */
function charTimes(said, id, voice) {
  const idx = [...said].map((c, i) => (SILENT.test(c) ? -1 : i)).filter((i) => i >= 0);
  const A = asrChars(id);
  let t;
  if (A) {
    const map = align(idx.map((i) => said[i].toLowerCase()), A.map((x) => x.c));
    t = idx.map((_, k) => (map[k] >= 0 ? A[map[k]].t : null));
    const known = t.map((v, k) => [k, v]).filter(([, v]) => v != null);
    known.unshift([-1, PAD]); known.push([idx.length, voice - PAD]);
    for (let k = 0; k < t.length; k++) if (t[k] == null) {
      const lo = known.filter(([q]) => q < k).pop(), hi = known.find(([q]) => q > k);
      t[k] = lo[1] + (hi[1] - lo[1]) * ((k - lo[0]) / (hi[0] - lo[0]));
    }
    for (let k = 1; k < t.length; k++) t[k] = Math.max(t[k], t[k - 1]);
  } else {
    const toks = [...said.matchAll(TOKEN)], tw = toks.reduce((a, m) => a + (/^[A-Za-z0-9]/.test(m[0]) ? 2 : 1), 0);
    let acc = 0; const at = {};
    for (const m of toks) { for (let q = 0; q < m[0].length; q++) at[m.index + q] = voice * (acc / tw); acc += /^[A-Za-z0-9]/.test(m[0]) ? 2 : 1; }
    t = idx.map((i) => at[i] ?? 0);
  }
  const T = new Array(said.length); let k = idx.length;
  for (let i = said.length - 1; i >= 0; i--) { if (!SILENT.test(said[i])) k = idx.indexOf(i); T[i] = k < idx.length ? t[k] : voice - PAD; }
  return { T, real: !!A };
}

// ---- 每句 ----
const lines = script.lines.map((L) => {
  const text = L.said || L.text;
  const voiceF = path.join(ROOT, 'voice', `${L.id}.wav`), humanF = path.join(ROOT, 'recordings/human', `${L.id}.wav`);
  const src = fs.existsSync(voiceF) ? voiceF : fs.existsSync(humanF) ? humanF : null;
  const toks = [...text.matchAll(TOKEN)];
  const est = toks.reduce((a, m) => a + (/^[A-Za-z0-9]/.test(m[0]) ? 2 : 1), 0) / CPS;
  const voice = src ? wavDuration(src) : est;
  const { T, real } = charTimes(text, L.id, voice);
  return { id: L.id, scene: L.scene, sceneNo: parseInt(L.scene, 10), text, orig: L.text, said: !!L.said,
    voiceDur: r3(voice), real: !!src, aligned: real, dur: frames(LEAD + voice + TAIL), T };
});

// ---- 每場長度 ----
const nos = [...new Set(lines.map((l) => l.sceneNo))];
const natural = Object.fromEntries(nos.map((n) => [n, lines.filter((l) => l.sceneNo === n).reduce((a, l) => a + l.dur, 0)]));
const len = {};
for (const n of nos) {
  const c = sceneCfg(n);
  let v = natural[n] + c.padEnd;
  if (c.min) v = Math.max(v, c.min);
  if (c.max) v = Math.min(v, c.max);
  len[n] = frames(v);
}
const base = nos.reduce((a, n) => a + len[n], 0);
const FILL = TM.fill || [];
if (TM.target && FILL.length) {
  const extra = TM.target - base;
  if (extra < 0) console.warn(`警告：不含補時的總長 ${base.toFixed(2)} 秒已超過目標 ${TM.target}`);
  else for (const n of FILL) len[n] = frames(len[n] + extra / FILL.length);
}
for (const n of nos) if (len[n] < natural[n] - 1e-6) console.warn(`警告：第 ${n} 場旁白 ${natural[n].toFixed(2)} 秒，超過場長 ${len[n].toFixed(2)}`);

// ---- 排時間 ----
let t = 0;
const out = [], scenes = [];
for (const n of nos) {
  const g = lines.filter((l) => l.sceneNo === n), s0 = t;
  g.forEach((L, k) => {
    const start = t, vs = start + LEAD;
    const end = k === g.length - 1 ? s0 + len[n] : start + L.dur;
    const charT = L.T.map((x) => r3(vs + x));
    const tokens = [...L.text.matchAll(TOKEN)].map((m) => ({ w: m[0], i0: m.index, t: charT[m.index] }));
    out.push({ id: L.id, scene: L.scene, sceneNo: n, text: L.text, orig: L.orig, said: L.said,
      start: r3(start), end: r3(end), voiceStart: r3(vs), voiceEnd: r3(vs + L.voiceDur), voiceDur: L.voiceDur, real: L.real, aligned: L.aligned, tokens, charT });
    t = start + L.dur;
  });
  t = s0 + len[n];
  scenes.push({ no: n, name: g[0].scene.replace(/^\d+\s*/, ''), start: r3(s0), end: r3(t), lines: g.map((l) => l.id) });
}
const timeline = { fps: FPS, total: r3(t), frames: Math.round(t * FPS), lead: LEAD, tail: TAIL, scenes, lines: out };
fs.writeFileSync(path.join(ROOT, 'timeline.json'), JSON.stringify(timeline, null, 1));

console.log(`timeline: ${out.length} 句、${scenes.length} 場、${timeline.total.toFixed(2)} 秒、${timeline.frames} 格（真實錄音 ${out.filter((l) => l.real).length} 句、有 asr 對齊 ${out.filter((l) => l.aligned).length} 句）`);
for (const S of scenes) console.log(`場 ${S.no}  ${S.start.toFixed(2)}–${S.end.toFixed(2)}（${(S.end - S.start).toFixed(2)} 秒）${S.name}  [${S.lines.join(' ')}]`);
console.log(`全片總長 ${timeline.total.toFixed(2)} 秒`);
if (TM.minTotal && timeline.total < TM.minTotal) { console.error(`錯誤：全片 ${timeline.total.toFixed(2)} 秒，低於下限 ${TM.minTotal}`); process.exitCode = 1; }
if (TM.maxTotal && timeline.total > TM.maxTotal) { console.error(`錯誤：全片 ${timeline.total.toFixed(2)} 秒，超過上限 ${TM.maxTotal}`); process.exitCode = 1; }
