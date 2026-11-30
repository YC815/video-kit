#!/bin/bash
# 組片：out/full.mp4（畫面）＋ out/mix.wav（聲音）→ 指定的輸出檔，另外壓一份 720p 預覽。
# 用法：bash tools/assemble.sh out/v1.mp4      （在工具包根目錄跑；每一版用新檔名，不要覆蓋舊版）
set -euo pipefail
OUT="${1:?用法：bash tools/assemble.sh out/v1.mp4}"
ffmpeg -v error -y -i out/full.mp4 -i out/mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -ar 48000 -shortest -movflags +faststart "$OUT"
ffmpeg -v error -y -i "$OUT" -vf scale=-2:720 -c:v libx264 -crf 27 -preset medium -c:a aac -b:a 128k -movflags +faststart "${OUT%.mp4}_720.mp4"
ffprobe -v error -show_entries format=duration,size:stream=codec_name,width,height,r_frame_rate,nb_frames -of default=nw=1 "$OUT"
ffmpeg -nostdin -hide_banner -i "$OUT" -af ebur128 -f null - 2>&1 | grep -E "^\s+I:" | tail -1
