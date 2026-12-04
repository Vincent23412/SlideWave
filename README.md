# SlideWave

以 Webcam 手勢控制 PDF 簡報的本機 Web Application，適用於 HCI 課程展示與互動評估。PDF、相機畫面與手部追蹤都在瀏覽器端處理，不會上傳至伺服器。

## Features

- PDF.js 本機 PDF 檢視、上一頁／下一頁、頁數、全螢幕與鍵盤方向鍵。
- Webcam 預覽與 MediaPipe Hand Landmarker 即時手部偵測，支援 GPU 並在 GPU 初始化失敗時回退 CPU。
- 向右揮手下一頁、向左揮手上一頁；張開手掌停留約 1.2 秒切換手勢控制。
- 狀態面板、手部骨架開關、指令冷卻與姿勢重新觸發保護。
- 互動事件 CSV 匯出（時間、輸入方式、指令、成功狀態、頁碼、辨識狀態）。不記錄相機影像。

## Technology Stack

Vite、Vanilla JavaScript ES Modules、MediaPipe Tasks Vision、PDF.js、Vitest。

## Installation and Run

```bash
npm install
npm run dev
```

以瀏覽器開啟 Vite 顯示的 localhost 網址。攝影機需在 localhost 或 HTTPS 環境使用；首次啟動需允許瀏覽器存取相機。MediaPipe WASM 隨 npm 套件由本機提供；手部模型首次使用時由 Google Storage 載入，因此需要網路。

```bash
npm test
npm run build
```

## Gesture Instructions

1. 載入 PDF，按「開啟攝影機」並將手放在鏡頭前。
2. 勾選「啟用手勢翻頁」。食指伸出、其他手指收起，水平揮過約畫面寬度的 1/7，向右是下一頁、向左是上一頁。每次揮動只觸發一頁；收回食指約 0.25 秒後即可再揮，避免回手時誤判成反方向指令。
3. 張開手掌並保持 1.2 秒可切換手勢控制啟用狀態；需先收手回中立狀態才能再次觸發。
4. 每次翻頁後有 900ms 冷卻。預覽是鏡像畫面，手朝畫面右側揮動對應下一頁。
5. 沒有相機時可使用畫面按鈕或鍵盤左右鍵。按 F 或全螢幕按鈕放映。

## Project Structure

```text
index.html
src/
  main.js                    UI、PDF、相機生命週期與指令整合
  gesture-recognizer.js      姿態、揮手判斷與狀態驗證
  presentation-controller.js PDF 頁面與非同步繪製
  style.css                  響應式介面
  gesture-recognizer.test.js 手勢辨識單元測試
```

## Demo Guide

1. 展示初始畫面與本機隱私說明，載入一份 PDF。
2. 用鍵盤左右鍵及畫面按鈕切換，展示頁碼與首末頁邊界。
3. 開啟攝影機，展示即時預覽、手部偵測狀態及骨架開關。
4. 啟用手勢控制，分別向右與向左揮手，觀察翻頁與提示；連續快速揮手展示 cooldown。
5. 張開手掌保持約 1.2 秒，展示啟用／停用切換與同次持續手勢不重複觸發。
6. 展示全螢幕模式、CSV 匯出內容，最後關閉攝影機。

## Known Limitations

- 揮手辨識以單手食指姿態、手掌中心的 2D 水平軌跡為基礎；鏡頭距離、光線、背景及左右手方向可能影響穩定度，建議 Demo 前調整光線並校準距離。
- MediaPipe 手部模型從 Google Storage 載入，首次載入需網路；PDF 本身只在瀏覽器本機處理。
- Webcam 實際辨識效果需在展示設備上測試。本專案未執行實體攝影機硬體測試。
- CSV 記錄瀏覽器工作階段中的簡報指令，不包含任務完成時間、問卷或完整誤觸評估；這些應在受試者測試時另行蒐集。

## Future Improvements

- 加入可調整揮手距離與手勢靈敏度的校準流程。
- 在不同光線、使用者與手勢速度下進行 HCI 對照測試，評估任務時間、成功率、誤觸與主觀負荷。
- 增加載入進度、模型狀態與更多相機裝置選擇。
