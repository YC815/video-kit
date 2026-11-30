# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "soundfile"]
# ///
"""修補錄音裡的波形斷點（瀏覽器錄音掉資料：波形突然跳一階再繼續），不動原檔。
recordings/human/<id>.wav → recordings/fixed/<id>.wav；vo-process 有 fixed 就吃 fixed。
用法：uv run tools/vo-declick.py
斷點＝相鄰取樣差 > 0.03 且 > 前後 2 ms 內相鄰差第 95 百分位的 8 倍（孤立的一階）。修法：把那一階的落差攤到前後各 4 ms（半餘弦），波形變連續。
"""
import glob, os
import numpy as np, soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "recordings", "fixed"); os.makedirs(OUT, exist_ok=True)
for f in sorted(glob.glob(os.path.join(ROOT, "recordings", "human", "*.wav"))):
    x, sr = sf.read(f, always_2d=True); x = x.copy()
    m = x.mean(axis=1); d = np.diff(m); a = np.abs(d)
    w, n = int(0.002 * sr), int(0.004 * sr)
    hits = []
    for i in np.where(a > 0.03)[0]:
        ctx = np.concatenate([a[max(0, i - w):i], a[i + 1:i + 1 + w]])
        if len(ctx) and a[i] > 8 * max(np.percentile(ctx, 95), 1e-4): hits.append(int(i))   # 跟鄰近第 95 百分位比（容許旁邊還有另一個斷點）：只抓孤立的一階，不碰齒音、爆破音
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n))          # 0→1
    for i in hits:                                              # 落差在 i 與 i+1 之間
        for c in range(x.shape[1]):
            step = x[i + 1, c] - x[i, c] - (x[i, c] - x[i - 1, c])  # 扣掉原本的斜率
            lo = max(0, i + 1 - n); x[lo:i + 1, c] += 0.5 * step * ramp[n - (i + 1 - lo):]
            hi = min(len(x), i + 1 + n); x[i + 1:hi, c] -= 0.5 * step * ramp[::-1][:hi - i - 1]
    sf.write(os.path.join(OUT, os.path.basename(f)), x, sr, subtype="PCM_16")
    after = np.abs(np.diff(x.mean(axis=1))).max()
    print(f"{os.path.basename(f)[:-4]}  斷點 {len(hits)} 處 {[round(i / sr, 3) for i in hits]}  最大跳變 {a.max():.3f} → {after:.3f}")
