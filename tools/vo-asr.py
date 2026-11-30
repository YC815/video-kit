# /// script
# requires-python = ">=3.11"
# dependencies = ["mlx-whisper>=0.4"]
# ///
"""把 voice/<id>.wav 轉成帶時間的字，存到 asr/<id>.json，並印出跟 script.json 原文的差異。

用 mlx-community/whisper-large-v3-turbo（只能在 Apple Silicon 跑；第一次會下載模型）。
語言與提示詞讀 script.json 的 asr：{ "lang": "zh", "prompt": "…列出專有名詞…" }。只跑幾句：--only=s02,s05
執行：uv run tools/vo-asr.py
"""
import difflib
import json
import re
from pathlib import Path

import mlx_whisper

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "asr"
strip = lambda s: re.sub(r"[，。、；？：「」！\s]", "", s)


import sys
ONLY = {i for a in sys.argv[1:] if a.startswith("--only=") for i in a.split("=", 1)[1].split(",")}


def main() -> None:
    script = json.loads((ROOT / "script.json").read_text())
    asr = script.get("asr", {})
    OUT.mkdir(exist_ok=True)
    for line in script["lines"]:
        if ONLY and line["id"] not in ONLY:
            continue
        audio = ROOT / "voice" / f"{line['id']}.wav"
        if not audio.exists():
            print(f"{line['id']}  沒有 voice 檔，跳過")
            continue
        r = mlx_whisper.transcribe(
            str(audio),
            path_or_hf_repo="mlx-community/whisper-large-v3-turbo",
            language=asr.get("lang", "zh"),
            initial_prompt=asr.get("prompt") or None,
            word_timestamps=True,
            condition_on_previous_text=False,
        )
        words = [{"word": w["word"], "start": round(w["start"], 3), "end": round(w["end"], 3)} for s in r["segments"] for w in s.get("words", [])]
        (OUT / f"{line['id']}.json").write_text(json.dumps({"words": words}, ensure_ascii=False, indent=2) + "\n")
        heard = "".join(w["word"] for w in words)
        a, b = strip(line.get("said") or line["text"]), strip(heard)
        ratio = difflib.SequenceMatcher(None, a, b).ratio()
        print(f"{line['id']}  相似度 {ratio:.2f}\n  稿：{line['text']}\n  聽：{heard}")


if __name__ == "__main__":
    main()
