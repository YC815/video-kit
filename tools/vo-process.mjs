// 真人旁白後製：recordings/human/<id>.wav → voice/<id>.wav
// 每句用同一個增益拉到 -16 LUFS，限幅器壓住超過 -2 dBFS 的峰值，裁掉頭尾停頓（人聲前後各留 0.05 秒），48 kHz 單聲道 16-bit。
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IN = path.join(ROOT, 'recordings/human');
const OUT = path.join(ROOT, 'voice');
const LOUDNESS = -16;
const PEAK = -2;
const PAD = 0.05;
const RATE = 48000;
const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.json'), 'utf8'));

function integrated(file, filter) {
  const af = filter ? `${filter},ebur128` : 'ebur128';
  const { stderr } = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-af', af, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = [...stderr.matchAll(/^\s+I:\s+(-?[\d.]+) LUFS/gm)].pop();
  return Number(m[1]);
}

/** 人聲的起訖（秒）：10 ms 一格，RMS 超過 -40 dBFS 的第一格到最後一格。 */
function speechBounds(file) {
  const pcm = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 1 << 28 });
  const x = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
  const win = 160; const th = 10 ** (-40 / 20);
  let first = -1; let last = -1;
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0; for (let k = i; k < i + win; k++) s += x[k] * x[k];
    if (Math.sqrt(s / win) < th) continue;
    if (first < 0) first = i; last = i + win;
  }
  return { start: Math.max(0, first / 16000 - PAD), end: last / 16000 + PAD, total: x.length / 16000 };
}

fs.mkdirSync(OUT, { recursive: true });
const limiter = `alimiter=limit=${(10 ** (PEAK / 20)).toFixed(4)}:level=0:latency=1`;
for (const { id } of script.lines) {
  const fixed = path.join(ROOT, 'recordings/fixed', `${id}.wav`); // tools/vo-declick.py 修過斷點的版本優先
  const src = fs.existsSync(fixed) ? fixed : path.join(IN, `${id}.wav`);
  if (!fs.existsSync(src)) { console.log(`${id}  沒有錄音，跳過`); continue; }
  const gain = LOUDNESS - integrated(src);
  const { start, end } = speechBounds(src);
  const af = `volume=${gain.toFixed(2)}dB,${limiter},atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=${Math.max(0, end - start - 0.04).toFixed(3)}:d=0.04`; // 頭尾不淡會在切點爆音
  const dst = path.join(OUT, `${id}.wav`);
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', src, '-af', af, '-ar', String(RATE), '-ac', '1', '-sample_fmt', 's16', dst]);
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', dst]));
  console.log(`${id}  增益 ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB  ${dur.toFixed(2)} 秒  完成後 ${integrated(dst).toFixed(1)} LUFS`);
}
