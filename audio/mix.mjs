// 混音：voice/<id>.wav 照時間軸排好，加配樂（選用），人聲出現時配樂自動壓低 → out/mix.wav
//   node audio/mix.mjs
// 參數在 script.json 的 audio：{ "music": "music/你的配樂.mp3", "musicLufs": -22, "duckDb": -11, "targetLufs": -16 }
// music 留空＝只有人聲。配樂比影片短會循環，最後 2 秒淡出。工具包不附配樂：用使用者有授權的曲子，或自己寫合成器。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SR, add, readMono, lufs, limit, writeWav16, db, undb } from './dsp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const TL = read('timeline.json'), A = read('script.json').audio || {};
const N = Math.round(TL.total * SR);
const OUT = path.join(ROOT, 'out'); fs.mkdirSync(OUT, { recursive: true });
const DUCK_DB = A.duckDb ?? -11, MUSIC_LUFS = A.musicLufs ?? -22, TARGET_LUFS = A.targetLufs ?? -16, PEAK_DB = -1.1;

// 人聲：每句放在 voiceStart
const voice = new Float32Array(N);
let nVoice = 0;
for (const L of TL.lines) {
  const f = path.join(ROOT, 'voice', `${L.id}.wav`);
  if (!fs.existsSync(f)) { console.warn(`${L.id}  沒有 voice 檔，這句沒聲音`); continue; }
  add(voice, readMono(f), L.voiceStart, 1); nVoice++;
}

// 配樂：立體聲讀進來，循環到全片長度，單一增益到 MUSIC_LUFS
const mL = new Float32Array(N), mR = new Float32Array(N);
if (A.music) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.resolve(ROOT, A.music), '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)), n = x.length / 2;
  for (let i = 0; i < N; i++) { mL[i] = x[(i % n) * 2]; mR[i] = x[(i % n) * 2 + 1]; }
  const mg = undb(MUSIC_LUFS - lufs([mL, mR])), fin = 0.5 * SR, fout = 2 * SR;
  for (let i = 0; i < N; i++) { const f = Math.min(1, i / fin, (N - i) / fout) * mg; mL[i] *= f; mR[i] *= f; }
  // 閃避：人聲區段前 0.08、後 0.15 秒，起音 0.06 秒、釋放 0.35 秒
  const target = new Float32Array(N).fill(1), duck = undb(DUCK_DB);
  for (const L of TL.lines) {
    const a = Math.max(0, Math.round((L.voiceStart - 0.08) * SR)), b = Math.min(N, Math.round((L.voiceEnd + 0.15) * SR));
    for (let i = a; i < b; i++) target[i] = duck;
  }
  const ka = Math.exp(-1 / (0.06 * SR)), kr = Math.exp(-1 / (0.35 * SR));
  let g = 1; for (let i = 0; i < N; i++) { const k = target[i] < g ? ka : kr; g = target[i] + (g - target[i]) * k; mL[i] *= g; mR[i] *= g; }
}
if (!nVoice && !A.music) { console.error('沒有人聲也沒有配樂，沒東西可混'); process.exit(1); }

// 混音：一個整體增益到 TARGET_LUFS，再前瞻限幅到峰值上限
const xL = Float32Array.from(mL, (v, i) => v + voice[i]), xR = Float32Array.from(mR, (v, i) => v + voice[i]);
const g = undb(TARGET_LUFS - lufs([xL, xR]));
for (let i = 0; i < N; i++) { xL[i] *= g; xR[i] *= g; }
const comp = limit([xL, xR], undb(PEAK_DB));
writeWav16(path.join(OUT, 'mix.wav'), xL, xR);
let peak = 0; for (const c of [xL, xR]) for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(c[i]));
console.log(`人聲 ${nVoice} 句、配樂 ${A.music || '無'}；增益 ${db(g).toFixed(1)} dB、限幅最大壓縮 ${comp.toFixed(2)} dB`);
console.log(`out/mix.wav：${(N / SR).toFixed(3)} 秒、取樣峰值 ${db(peak).toFixed(2)} dBFS、整體 ${lufs([xL, xR]).toFixed(1)} LUFS`);
