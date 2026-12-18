# SlideWave

SlideWave 是以 Webcam 手勢控制 PDF 的本機 Web App，並提供 HCI 使用者測試與描述性結果工作台。手部影像在瀏覽器端處理，不錄影或上傳。

## 功能

- 三種共用 PDF Viewer、Webcam 與 Presentation Controller 的模式：Baseline（初始 commit 的原始辨識器）、Flick & Return、Pinch-to-Swipe。
- MediaPipe Hand Landmarker、左右手選擇、畫面邊界提示、骨架開關、手勢暫停/恢復、靈敏度與水平滑動門檻校正。
- HCI 研究工作台：匿名 Participant/Session、五類任務、Trial 計時與操作、研究人員 ground-truth 標記、SUS、Raw NASA-TLX、描述性 Dashboard 及 CSV/JSON 匯出。
- 操作事件和研究答案保存於瀏覽器 localStorage；無相機影像、姓名或遠端資料。

## 技術與架構

Vite、Vanilla JavaScript ES Modules、MediaPipe Tasks Vision、PDF.js、Vitest。核心檔案：

- `src/gesture-recognizer.js`：Baseline、Flick & Return、Pinch-to-Swipe。
- `src/presentation-controller.js`：共用 PDF 頁面狀態與渲染。
- `src/research-data.js`：本機事件資料、計分、統計與 CSV。
- `src/research.js`：研究任務、問卷、匯出與 Dashboard。
- `src/main.js`：一般簡報 UI、Camera loop 與命令整合。

## 安裝與執行

```bash
npm install
npm run dev
```

開啟 Vite 顯示的 localhost。攝影機需 localhost/HTTPS 與使用者授權；首次載入 MediaPipe 模型需連線 Google Storage。

- 一般簡報：`/`
- Demo Mode：`/demo.html`
- 研究工作台：`/research.html`

相機失效時仍可用 PDF 按鈕與鍵盤左右鍵。按 F 或全螢幕按鈕進入放映。MediaPipe handedness 標籤預設假設輸入鏡像；本程式送入未鏡像視訊，因此會交換 Left / Right，再與操作手選項比較。

## 手勢模式

Flick & Return 與 Pinch-to-Swipe 預設使用 Optimized，可在 Settings 切換 Legacy。進階設定另提供 Raw、EMA 和 One Euro。診斷、錄製、重播、合成 Benchmark 和實體驗證清單見 [手勢辨識驗證](GESTURE-VALIDATION.md)。

預覽是鏡像方向，畫面右移代表下一頁、左移代表上一頁。

- **Baseline**：`git` 初始提交內的食指滑動實作與參數，原始辨識器未加入新模式的返回鎖定。
- **Flick & Return**：一次滑動後鎖住命令，手部需回到滑動起始位置附近並低速停留才重新 READY。若使用者未回到起點就立即反向翻頁，2D 軌跡無法確知意圖，辨識器會將它當返回；需先回位穩定再開始相反方向操作。
- **Pinch-to-Swipe**：拇指/食指距離除以掌寬，使用 Pinch 與 Release 不同門檻和穩定時間；捏合期間最多一頁，放開後移動不執行命令。追蹤中斷會暫停或安全重置。

研究比較時，Baseline 固定原始參數；原始張開手掌停留 1.2 秒切換控制的方式亦保留。校正和滑動距離調整只影響兩個 Proposed 模式；Session 配置會保存當前值。滑動校正取三次水平行程估計值，Pinch 校正各取 20 個捏合/放開追蹤影格的掌寬比例；Sensitivity 提供 Default / Low / High。重新啟動間隔是額外的下限，模式仍需滿足回原位或放開等狀態條件。

### 介面與手勢回饋

Presentation 工具列提供 PDF、頁面控制、手勢模式和全螢幕。Settings 可調整操作手、骨架與進階辨識參數。Experiment 與 Results 在同一研究工作台內切換，切換時任務計時會繼續。

三種模式共用投影片下方的回饋列，顯示就緒、辨識中、追蹤中斷或暫停等狀態。成功翻頁會在投影片畫布內顯示方向與頁碼。全螢幕只保留投影片與操作提示。各模式的下一步提示如下：

| 模式 | 確認手勢後的提示 |
| --- | --- |
| Baseline | 收回食指後，可再次滑動。 |
| Flick & Return | 請移回起點並停穩。 |
| Pinch-to-Swipe | 請放開手指。 |

## Experiment Mode 與資料

在簡報頁開啟「HCI 研究工作台」，設定匿名 ID、Session、模式、任務、Trial 與順序組別，再按「開始任務」。計時起點為開始按鈕、終點為完成按鈕。任務包含連續翻頁、翻頁回手、快速反向、自然講解、指定頁面導航。研究人員需在每次預期操作前按「預期動作」，並依觀察標註誤觸、漏失、修正或無效 Trial；程式不推定使用者意圖。

研究頁提供 Event Log、Trial Summary、Session Summary CSV 及配置 JSON。SUS 以 Brooke（1996）英文十題計分，NASA-TLX 以未加權 Raw TLX 六項平均顯示。Dashboard 只做描述性比較，顯示樣本數、均值、中位數與個人資料；無資料時顯示空狀態，不產生合成結果。

更多操作步驟見 [HCI Experiment Protocol](docs-HCI-Experiment-Protocol.md) 與 [Demo Guide / 手動檢查清單](DEMO-GUIDE.md)。

## 開發驗證

```bash
npm run lint
npm test
npm run build
npm run benchmark
```

`lint` 使用 Node.js 語法檢查（專案目前沒有 ESLint 規則）。實體 Webcam、不同光線/距離、遮擋與左右手效果需依 Demo Guide 手動測試。Vite 可能提示 MediaPipe/PDF worker chunk 超過預設大小；目前 build 仍成功。

## 已知限制

- Flick & Return 無額外意圖訊號，無法在回程與即時反向操作完全重疊時判讀真實意圖。
- 校正值以單一 Webcam 環境中的短樣本估計；受追蹤抖動或遮擋影響，研究前應以統一校正流程驗證並記錄設定。
- 研究頁以人工 ground-truth 標記為準；成功率/誤觸的完整計算需要按 protocol 將標註與命令配對。自然講解操作機會數目前由研究者另行記錄。
- localStorage 為瀏覽器本機暫存；共用設備需由研究者負責匯出及清除，不支援跨裝置同步。
- 本專案不包含推論統計、自動樣本招募或相機硬體自動化測試。
