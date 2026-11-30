# 用程式做旁白影片：給 agent 的工作指南

這包是一套「旁白先行、畫面用程式逐格渲染」的影片工具，加上做完一支片學到的流程。
它不帶任何美術風格。風格由第 1 節的訪談決定，訪談沒做完 `render.mjs` 不會渲染。

## 0. 環境

- 需要：Node 20+、pnpm、ffmpeg／ffprobe（在 PATH）、uv、系統裝的 Google Chrome。
- `tools/vo-asr.py` 用 mlx-whisper，只能在 Apple Silicon 跑。其他機器改用 faster-whisper，輸出同格式：`asr/<id>.json` = `{ "words": [{ "word", "start", "end" }] }`。
- 安裝與自測：

```bash
pnpm install
node build-timeline.mjs
node render.mjs --demo --stills=1@4.5,3@1
```

抽出的 png 在 `.cache/stills/`。`--demo` 只給自測用，正式渲染不准加。

## 1. 風格訪談（第一件事，不准跳過）

範例場景和空白的 `style.json` 都不是建議風格。不准自己挑一個「看起來不錯」的樣子就開工，也不准沿用你看過的其他成品的配色、字型、動畫手法。

做法：

1. 一次問一組，每組最多 5 題。有提問工具就用提問工具，選項之外留自由填寫。
2. 使用者答「隨便」「你決定」時，改成給 2～3 個彼此差很多的方向讓他選，不要自己決定。
3. 五組問完，寫 2～3 份差異明顯的 `style.json` 草案，各渲染 2 格樣張（一格純動畫、一格帶字幕），給使用者看圖選。
4. 選定後才把 `style.json` 的 `interviewed` 改成 `true`，並把訪談答案寫進 `STYLE.md`（之後每一場都照它做）。

A 組：內容

1. 這支片給誰看？在哪裡播（比賽評審、社群、課堂、產品頁）？
2. 看完只記得一件事的話，是哪一件？
3. 長度與規格限制是什麼（最短、最長、解析度、直式或橫式、檔案大小、截止日）？
4. 手上有哪些素材（實拍、螢幕錄影、截圖、logo）？還缺什麼要拍？
5. 旁白用什麼語言？稿裡有哪些專有名詞？

B 組：視覺

1. 給 2 支你喜歡的影片和 1 支你討厭的，各說一句原因。
2. 有既定的品牌色、字型、logo 嗎？沒有的話，底色要亮還是暗？
3. 畫面質感偏哪種：平面圖形、手繪、3D、實拍為主、螢幕畫面為主、文字排版為主？
4. 畫面上的字要多還是少？要不要大標題？
5. 絕對不要出現的東西有哪些（例如 emoji、漸層、卡通人物、某個顏色）？

C 組：節奏與動態

1. 整體節奏：快剪、穩定、慢而留白？
2. 場與場之間怎麼換：直接切、淡入淡出、推移、其他？
3. 動畫的性格：俐落精準、有彈性、柔和緩慢、幾乎不動？
4. 字幕要不要？要的話：位置、大小、有沒有底色或描邊？
5. 需要提示觀眾「看這裡」時用什麼手法（放大、框線、壓暗其他地方、箭頭）？

D 組：聲音

1. 誰配音：本人錄、別人錄、語音合成？
2. 語氣：像跟朋友聊、正式簡報、新聞播報、其他？
3. 要不要配樂？要的話是什麼類型、情緒？有沒有已取得授權的曲子？
4. 要不要音效（點擊、轉場）？
5. 影片會不會在靜音狀態下被看？（會的話字幕和畫面要能獨立講清楚）

E 組：合作方式

1. 草稿想怎麼看：連結、檔案、每場單獨看還是只看整片？
2. 回饋會怎麼給：逐秒列點、口頭大方向？
3. 哪些決定要先問你，哪些可以先做再說？

`style.json` 欄位：`width`、`height`、`colors`（bg、fg、accent、muted，可再加）、`fonts`（`[{ family, weight, file }]`，字型檔自己放進 `fonts/`，確認授權可用）、`fontFamily`、`sceneFadeIn`（秒，0＝直接切）、`subtitle`（enabled、size、weight、bottom、color、shadow、box、maxWidth）。不夠用就加欄位，場景從 `ENGINE.STYLE` 讀。

## 2. 流程

每一步做完給使用者看到東西再往下。

1. **寫稿。** 改 `script.json` 的 `lines`：一句一個 `id`，`scene` 開頭的數字是場次編號。請使用者逐句確認。稿沒定不要做畫面。
2. **排時間。** `node build-timeline.mjs`。還沒錄音時用字數估計長度，可以先拿來排分鏡。把每場起訖秒數列成分鏡表給使用者確認。有長度規定就填 `timing.minTotal`／`maxTotal`，超過會報錯。
3. **定風格。** 第 1 節的樣張步驟。
4. **錄音。** 見第 4 節。錄完跑後製與對字，再跑一次 `node build-timeline.mjs`，之後所有時間都以真人聲音為準。
5. **做場景。** 一場一個 `scenes/sNN.js`。邊做邊 `node render.mjs --stills=場次@秒數,...` 抽格自己看，不要沒看過就交。
6. **出整片。** 下面三行。每一版用新檔名。

```bash
node audio/mix.mjs
node render.mjs
bash tools/assemble.sh out/v1.mp4
```

7. **交片。** 連同三張清單一起交：這版改了什麼、我自己不滿意的地方、我驗不到的地方（見第 6 節）。
8. **收意見、改、出下一版。** 回到 5 或 4。

## 3. 引擎規則

- `window.renderAt(t)` 必須是時間的純函數：同一個 t 永遠畫出同一格。不准用 `Math.random`、`Date`、`setTimeout`、CSS animation／transition。要亂數用 `ENGINE.hash`／`ENGINE.noise`。
- 動作的時間點掛在旁白的詞上：`ctx.at('詞')`、`ctx.at('詞', 1)`（第二次出現）。不准把秒數寫死，重錄之後時間會變。詞找不到會直接丟錯。
- 顏色、字型、尺寸只從 `ENGINE.COL`／`ENGINE.STYLE`／`ENGINE.W`／`ENGINE.H` 讀，場景檔裡不寫色碼。
- 場景註冊：`window.SCENES[場次編號] = { draw(lt, ctx) { return '<svg 內容字串>'; }, subs: false }`。`lt` 是場次內秒數；`subs: false` 表示這場不出字幕。
- 影片素材（實拍、螢幕錄影）：先 `node tools/extract-frames.mjs <影片> <名稱>`，場景裡用 `ctx.frame('<名稱>', 素材秒數)` 取一格當底圖，上面再疊自己畫的東西。逐格圖在 `.cache/`，刪掉要重抽。
- 字幕文字＝`said`（有的話）否則 `text`。使用者實際唸的跟稿不同、又不想重錄時，在該句加 `said` 寫他唸的字。
- 場長：`timing.padEnd` 是每場旁白講完後的留白，`timing.scenes["3"]` 可以單獨設某場的 `padEnd`／`min`／`max`。要湊到指定總長時設 `target` 與 `fill`（補在哪幾場）。

## 4. 錄音

```bash
node tools/vo-record.mjs
```

開 `http://localhost:4181`（換埠：`PORT=4190 node tools/vo-record.mjs`）。伺服器不會自己結束，放背景跑。它每次請求都重讀 `script.json`，改稿後重新整理頁面就好。

- 一句一檔，存到 `recordings/human/<id>.wav`，重錄覆蓋。重錄前自己先把舊檔備份到別的資料夾。
- 稿裡有難唸的詞，寫進 `script.json` 的 `words`：`[{ "word": "Kubernetes", "say": "Kubernetes", "lang": "en-US", "ipa": "…", "tip": "…" }]`，錄音頁會出現發音表。
- 錄完依序跑：

```bash
uv run tools/vo-declick.py
node tools/vo-process.mjs
uv run tools/vo-asr.py
node build-timeline.mjs
```

- `vo-asr.py` 會印出每句「稿」與「聽」的差異。相似度低的句子列給使用者，請他聽是唸錯還是辨識錯。辨識出簡體字時，在 `script.json` 的 `asr.prompt` 寫一句目標語言的提示並列出專有名詞。
- 改稿只重錄改到的句子：`uv run tools/vo-asr.py --only=s02,s05`。重錄後檢查全片長度有沒有掉出規定範圍。

錄音頁的寫法（要改或重寫時照這些做，每一條都是踩過的坑）：

- `getUserMedia` 關掉 `echoCancellation`、`noiseSuppression`、`autoGainControl`，不然聲音被處理得忽大忽小。
- 用 AudioWorklet 把原始 float32 取樣傳回主執行緒，整段以 PCM 上傳，不用 MediaRecorder（會被壓成有損格式）。
- 伺服器把取樣先寫成暫存檔再給 ffmpeg 讀；用 stdin 傳會卡住整個伺服器。輸出先寫暫存檔再改名，失敗時不會蓋掉上一次錄好的。
- 裁靜音時跳過頭尾 0.2 秒（按鍵聲），人聲前後留 0.25 秒。
- 只接受 Host 是 localhost 的請求。
- 偵測到藍牙麥克風要警告（窄頻，音質差）。

## 5. 踩過的坑

- **句子切點有爆音。** 根因：每句頭尾硬切。修法：`vo-process.mjs` 已加 20 ms 淡入、40 ms 淡出，不要拿掉。
- **錄音中間有喀聲。** 根因：瀏覽器錄音偶爾掉資料，波形跳一階。修法：`vo-declick.py`，它只修孤立的跳變，輸出到 `recordings/fixed/`，原檔不動。
- **響度每句不一樣。** 不要用 ffmpeg `loudnorm` 的動態模式處理短句（誤差可到 8 dB）。`vo-process.mjs` 是量完算單一增益。
- **渲染出來有格子沒畫完。** 根因：圖片還沒載入就截圖。`renderAt` 回傳的 Promise 會等圖片，新加的非同步資源也要接進這個 Promise。
- **字型沒套到。** 字型要寫進 `style.json` 的 `fonts`，引擎會等它載入完才開始。
- **Chrome 用 GPU 渲染時偶爾每次結果不同。** `render.mjs` 已加 `--disable-gpu`，不要拿掉。
- **改了場長之後，寫死秒數的 ffmpeg 濾鏡落在片段外。** 所有時間都從 `timeline.json` 算，不手寫。

## 6. 跟使用者合作的規則

- 先做出一版完整的整片再收意見。不要一場一場磨到完美才往下，使用者看到整片才知道哪裡真的有問題。
- 每次交片都列「我自己不滿意的地方」。使用者沒回應的項目留在清單上，下次再列。
- 你聽不到聲音。配樂好不好聽、音量平衡、有沒有唸錯，只能報量測值（LUFS、峰值、對字差異）然後請使用者聽。交片時明講哪幾秒需要他聽。
- 你只看得到抽格的靜態圖。動態順不順沒有驗過，交片時明講。
- 試作、大改都另存新版號，舊版留著。使用者說「留用」才算定案。
- 改稿、重錄、改場長之後，重跑 `build-timeline.mjs` 看總長。
- 配樂用使用者提供且有授權的檔案（放 `music/`，路徑填 `script.json` 的 `audio.music`），或依訪談結果自己寫合成器輸出成 wav。這包不附配樂。
- 成品檔大於 10 MB 時，多數聊天與雲端連接器傳不上去。用 `assemble.sh` 順便產生的 720p 預覽給使用者看，原檔請他自己搬。

## 7. 檔案

| 檔案 | 用途 |
|---|---|
| `script.json` | 旁白稿、時間參數、聲音參數、發音表。唯一的內容來源 |
| `style.json`、`STYLE.md` | 訪談結果。唯一的美術來源 |
| `build-timeline.mjs` | 稿＋錄音＋對字 → `timeline.json` |
| `engine.js`、`index.html` | 畫面引擎（字幕、場次切換、`ctx.at`、`ctx.frame`） |
| `scenes/sNN.js` | 每場的畫面。附的三個是寫法範例，開工後刪掉 |
| `render.mjs` | 逐格截圖 → mp4 |
| `tools/vo-record.mjs`、`tools/vo-narrate.html` | 錄音網站 |
| `tools/vo-declick.py`、`tools/vo-process.mjs`、`tools/vo-asr.py` | 修喀聲、統一響度、對字 |
| `tools/extract-frames.mjs` | 影片素材 → 逐格圖 |
| `audio/mix.mjs`、`audio/dsp.mjs` | 人聲＋配樂混音、響度與限幅 |
| `tools/assemble.sh` | 畫面＋聲音 → 成品與 720p 預覽 |
