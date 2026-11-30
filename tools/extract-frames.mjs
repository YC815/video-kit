// 影片 → 逐格 jpg 到 .cache/frames/<名稱>/00001.jpg…，並寫 manifest.json。場景裡用 ctx.frame('<名稱>', 素材秒數) 取一格。
//   node tools/extract-frames.mjs footage/demo.mp4 demo
//   選用：--from=秒 --to=秒（只抽一段；ctx.frame 的秒數仍是素材原本的秒數）
// 影格率跟 script.json 的 fps、尺寸跟 style.json 的 width／height 走。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v]; }));
if (pos.length < 2) { console.error('用法：node tools/extract-frames.mjs <影片> <名稱> [--from=秒] [--to=秒]'); process.exit(1); }
const [src, name] = pos;
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const fps = read('script.json').fps || 30, { width, height } = read('style.json');
const dir = path.join(ROOT, '.cache/frames', name);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const from = parseFloat(opt.from || '0');
const args = ['-v', 'error', '-y'];
if (opt.from) args.push('-ss', String(from));
args.push('-i', path.resolve(ROOT, src));
if (opt.to) args.push('-t', String(parseFloat(opt.to) - from));
args.push('-vf', `fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},setsar=1`, '-q:v', '2', '-start_number', '1', path.join(dir, '%05d.jpg'));
const r = spawnSync('ffmpeg', args, { stdio: 'inherit' });
if (r.status !== 0) throw new Error('ffmpeg 失敗');
const frames = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length;
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ name, src, from, frames, fps }));
console.log(`${name}: ${frames} 格 → ${dir}`);
