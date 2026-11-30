/**
 * 真人旁白錄音頁。
 * 執行 node tools/vo-record.mjs，用瀏覽器打開 http://localhost:4181（不會自己結束，Ctrl+C 關掉）。
 * - 句子讀 script.json；一句一檔存到 recordings/human/<句子編號>.wav（48 kHz、單聲道 16-bit），重錄會覆蓋。
 * - 存檔前裁掉頭尾靜音（含按鍵聲），前後各留 0.25 秒。
 * - AI 節奏參考放在 voice_ai/<句子編號>.wav（選用，自己產生），有的話頁面上可以播。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 4181;
const HUMAN = path.join(ROOT, 'recordings/human');
const AI = path.join(ROOT, 'voice_ai');
const PAGE = path.join(ROOT, 'tools/vo-narrate.html');
/** 只接受本機網址，擋掉把網域解析到 127.0.0.1 的網頁。 */
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
/** 32-bit 浮點、48 kHz 約可錄 5 分鐘，一句不到 15 秒。 */
const MAX_BYTES = 64 * 1024 * 1024;

const script = () => JSON.parse(readFileSync(path.join(ROOT, 'script.json'), 'utf8'));
const ids = () => new Set(script().lines.map((l) => l.id));

// ---------- 裁靜音、量峰值 ----------
/** 按下「錄音」「停止」的滑鼠聲落在頭尾這段時間內，找人聲時跳過（秒）。 */
const EDGE = 0.2;
/** 人聲前後各留的空白（秒）。 */
const PAD = 0.25;
/** 超過 -40 dBFS 才算有聲音。 */
const THRESHOLD = 10 ** (-40 / 20);

function trimSilence(samples, rate) {
  const edge = Math.round(EDGE * rate);
  let first = -1;
  let last = -1;
  for (let i = edge; i < samples.length - edge; i++) {
    if (Math.abs(samples[i]) < THRESHOLD) continue;
    if (first < 0) first = i;
    last = i;
  }
  if (first < 0) return samples;
  const pad = Math.round(PAD * rate);
  return samples.subarray(Math.max(0, first - pad), Math.min(samples.length, last + pad + 1));
}

function peakDb(samples) {
  let peak = 0;
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  return 20 * Math.log10(peak);
}

// ---------- 伺服器 ----------
function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** 瀏覽器送來的是 32-bit 浮點 PCM（單聲道），取樣率放在 ?rate=。 */
async function save(req, res, id, rate) {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) return send(res, 400, `取樣率不對：${rate}`);
  if (Number(req.headers['content-length']) > MAX_BYTES) return send(res, 413, '錄音太長');
  const body = await readBody(req);
  if (body.length === 0 || body.length % 4 !== 0) return send(res, 400, `資料長度不對：${body.length} bytes`);

  const samples = new Float32Array(body.length / 4);
  new Uint8Array(samples.buffer).set(body);
  const trimmed = trimSilence(samples, rate);
  mkdirSync(HUMAN, { recursive: true });
  // 先寫暫存檔再改名：ffmpeg 中途被砍掉時，不會留下 0 byte 的檔案蓋掉上一次錄好的
  const temp = path.join(HUMAN, `.${id}.tmp.wav`);
  // 原始取樣先寫成檔案再給 ffmpeg 讀：用 stdin 傳時 ffmpeg 會卡住，連帶整個伺服器停住
  const raw = path.join(HUMAN, `.${id}.tmp.f32`);
  try {
    writeFileSync(raw, Buffer.from(trimmed.buffer, trimmed.byteOffset, trimmed.byteLength));
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-nostdin', '-y', '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', raw,
        '-ar', '48000', '-ac', '1', '-sample_fmt', 's16', temp],
      { stdio: 'ignore', timeout: 15_000, killSignal: 'SIGKILL' },
    );
    renameSync(temp, path.join(HUMAN, `${id}.wav`));
  } finally {
    rmSync(temp, { force: true });
    rmSync(raw, { force: true });
  }
  const peak = peakDb(trimmed);
  send(res, 200, JSON.stringify({ seconds: trimmed.length / rate, peakDb: Number.isFinite(peak) ? peak : null }), 'application/json');
}

/** 檔案長度（秒），沒有或讀不了就是 null。 */
function length(file) {
  if (!existsSync(file)) return null;
  try {
    return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));
  } catch {
    return null;
  }
}

function lineList() {
  return script().lines.map((l) => ({
    id: l.id,
    scene: l.scene,
    text: l.text,
    seconds: length(path.join(HUMAN, `${l.id}.wav`)),
    ttsSeconds: length(path.join(AI, `${l.id}.wav`)),
  }));
}

/** `/` 錄音頁；`GET /lines`；`PUT /save/<id>?rate=`；`GET|HEAD /audio/<id>.wav` 我的錄音；`GET /tts/<id>.wav` AI 版。 */
async function route(req, res) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname === '/' || url.pathname === '/narrate') return send(res, 200, readFileSync(PAGE), 'text/html; charset=utf-8');
  if (url.pathname === '/words') return send(res, 200, JSON.stringify(script().words ?? []), 'application/json');
  if (url.pathname === '/lines') return send(res, 200, JSON.stringify(lineList()), 'application/json');
  const [, action, name = ''] = url.pathname.split('/');
  const id = name.replace(/\.wav$/, '');
  if (!ids().has(id)) return send(res, 404, 'not found');
  if (action === 'save' && req.method === 'PUT') return save(req, res, id, Number(url.searchParams.get('rate')));
  const file = path.join(action === 'tts' ? AI : HUMAN, `${id}.wav`);
  if ((action !== 'audio' && action !== 'tts') || !existsSync(file)) return send(res, 404, 'not found');
  send(res, 200, req.method === 'HEAD' ? '' : readFileSync(file), 'audio/wav');
}

createServer(async (req, res) => {
  if (!HOSTS.includes(req.headers.host ?? '')) return send(res, 403, 'forbidden');
  try {
    await route(req, res);
  } catch (err) {
    send(res, 500, err instanceof Error ? err.message : String(err));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`旁白錄音：http://localhost:${PORT}\n（Ctrl+C 結束）`));
