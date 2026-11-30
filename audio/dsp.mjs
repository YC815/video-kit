// 共用的小型 DSP 工具：濾波、殘響、響度量測、WAV 讀寫。全部確定性（固定亂數種子）。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export const SR = 48000;
export const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const db = (x) => 20 * Math.log10(Math.max(1e-12, x));
export const undb = (d) => Math.pow(10, d / 20);

export function rng(seed = 12345) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// 把 src 疊到 dst（t0 秒起），可乘增益
export function add(dst, src, t0, gain = 1) {
  const o = Math.round(t0 * SR);
  const i0 = Math.max(0, -o), i1 = Math.min(src.length, dst.length - o);
  for (let i = i0; i < i1; i++) dst[o + i] += src[i] * gain;
}

// RBJ biquad，就地處理
function biquad(buf, b0, b1, b2, a0, a1, a2) {
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; buf[i] = y;
  }
  return buf;
}
const wq = (f0, q) => { const w = (2 * Math.PI * f0) / SR; return [Math.cos(w), Math.sin(w) / (2 * q)]; };
export function lowpass(buf, f0, q = 0.707) { const [c, al] = wq(f0, q); return biquad(buf, (1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
export function highpass(buf, f0, q = 0.707) { const [c, al] = wq(f0, q); return biquad(buf, (1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
export function bandpass(buf, f0, q = 1) { const [c, al] = wq(f0, q); return biquad(buf, al, 0, -al, 1 + al, -2 * c, 1 - al); }

// Freeverb（Schroeder／Moorer）：8 個梳狀＋4 個全通，左右聲道錯開 23 樣本做寬度
export function freeverb(inL, inR, { room = 0.84, damp = 0.4 } = {}) {
  const scale = SR / 44100;
  const combT = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((v) => Math.round(v * scale));
  const apT = [556, 441, 341, 225].map((v) => Math.round(v * scale));
  const run = (input, spread) => {
    const n = input.length, out = new Float32Array(n);
    const combs = combT.map((t) => ({ b: new Float32Array(t + spread), i: 0, f: 0 }));
    const aps = apT.map((t) => ({ b: new Float32Array(t + spread), i: 0 }));
    for (let k = 0; k < n; k++) {
      const x = input[k] * 0.015;
      let s = 0;
      for (const c of combs) {
        const y = c.b[c.i];
        c.f = y * (1 - damp) + c.f * damp;
        c.b[c.i] = x + c.f * room;
        if (++c.i >= c.b.length) c.i = 0;
        s += y;
      }
      for (const a of aps) {
        const bo = a.b[a.i];
        a.b[a.i] = s + bo * 0.5;
        if (++a.i >= a.b.length) a.i = 0;
        s = bo - s;
      }
      out[k] = s;
    }
    return out;
  };
  return [run(inL, 0), run(inR, 23)];
}

// ITU-R BS.1770-4 整合響度（K 加權＋閘門），channels = [L, R] 或 [mono]
export function lufs(channels, from = 0, to = Infinity) {
  const i0 = Math.max(0, Math.round(from * SR));
  const i1 = Math.min(channels[0].length, Math.round(to * SR));
  const kw = channels.map((ch) => {
    const b = ch.slice(i0, i1);
    biquad(b, 1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, 0.73248077421585);
    biquad(b, 1, -2, 1, 1, -1.99004745483398, 0.99007225036621);
    return b;
  });
  const n = i1 - i0, blk = Math.round(0.4 * SR), hop = Math.round(0.1 * SR);
  const zs = [];
  for (let s = 0; s + blk <= n; s += hop) {
    let z = 0;
    for (const b of kw) { let acc = 0; for (let i = s; i < s + blk; i++) acc += b[i] * b[i]; z += acc / blk; }
    zs.push(z);
  }
  if (!zs.length) return -Infinity;
  const L = (z) => -0.691 + 10 * Math.log10(Math.max(1e-20, z));
  const abs = zs.filter((z) => L(z) > -70);
  if (!abs.length) return -Infinity;
  const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const g = abs.filter((z) => L(z) > rel);
  return L(g.reduce((a, b) => a + b, 0) / g.length);
}

// 4 倍超取樣的真峰值（windowed-sinc 內插），回傳每個原始樣本附近的最大絕對值
const OS = 4, TAPS = 16;
const PHASES = (() => {
  const ph = [];
  for (let p = 1; p < OS; p++) {
    const frac = p / OS, k = [];
    for (let j = -TAPS + 1; j <= TAPS; j++) {
      const x = j - frac;
      const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS + 0.5));
      k.push(sinc * w);
    }
    ph.push(k);
  }
  return ph;
})();
export function truePeakEnvelope(ch) {
  const n = ch.length, env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = Math.abs(ch[i]);
    for (const k of PHASES) {
      let s = 0;
      for (let j = 0; j < k.length; j++) { const idx = i + j - TAPS + 1; if (idx >= 0 && idx < n) s += ch[idx] * k[j]; }
      if (Math.abs(s) > m) m = Math.abs(s);
    }
    env[i] = m;
  }
  return env;
}

// 前瞻限幅：把真峰值壓在 ceiling（線性）以下。回傳最大壓縮量（dB）
export function limit(chs, ceiling, { look = 0.002, release = 0.08 } = {}) {
  const n = chs[0].length;
  const envs = chs.map(truePeakEnvelope);
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (const e of envs) m = Math.max(m, e[i]); need[i] = m > ceiling ? ceiling / m : 1; }
  const L = Math.round(look * SR);
  // 前瞻：每個位置取 [i, i+L] 內最小增益，再做平滑（起音用移動平均、釋放用一階）
  const minAhead = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) { let m = need[i]; for (let j = 1; j <= L && i + j < n; j++) m = Math.min(m, need[i + j]); minAhead[i] = m; }
  const g = new Float32Array(n), rel = Math.exp(-1 / (release * SR));
  let cur = 1, worst = 1, acc = 0;
  for (let i = 0; i < n; i++) {
    acc += minAhead[i] - (i >= L ? minAhead[i - L] : 1); // 往回 L 個樣本的移動平均（開頭補 1）
    const t = (acc + L) / L;
    cur = t < cur ? t : t + (cur - t) * rel; g[i] = cur; worst = Math.min(worst, cur);
  }
  for (const ch of chs) for (let i = 0; i < n; i++) ch[i] *= g[i];
  return db(worst);
}

export function readMono(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

// 16-bit 立體聲 WAV，TPDF 抖動
export function writeWav16(file, L, R) {
  const n = L.length, data = Buffer.alloc(n * 4), r = rng(777);
  const q = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767 + (r() - r()))));
  for (let i = 0; i < n; i++) { data.writeInt16LE(q(L[i]), i * 4); data.writeInt16LE(q(R[i]), i * 4 + 2); }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
