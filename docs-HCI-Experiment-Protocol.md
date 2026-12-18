# SlideWave HCI 實驗流程

## 研究問題與假設

- RQ1：明確啟動與回程鎖定是否減少被研究人員標記的非預期翻頁？
- RQ2：三種方式在任務時間、預期命令成功率、SUS 與主觀工作負荷方面有何差異？
- H1：相較 Baseline，Pinch-to-Swipe 的人工標記非預期翻頁較少。
- H2：Pinch-to-Swipe 可能增加操作時間。
- H3：不同模式的 SUS 與身體負荷可能不同。以上均為待檢驗假設，不是研究結果。

## 變項與受試者

- 自變項：操作模式（Baseline、Flick & Return、Pinch-to-Swipe）及任務類型。
- 依變項：任務完成時間、人工標記預期命令成功率、人工標記誤觸次數、修正數、SUS、Raw NASA-TLX。
- 建議招募能安全使用簡報手勢的成年人，使用匿名 Participant ID；依課程規範完成知情同意與資料保存說明。不要收集姓名或影像。
- 同一參與者使用全部三種模式，採受試者內設計。均衡順序 ABC、ACB、BAC、BCA、CAB、CBA；按 Participant ID 依序分派，確保各順序人數平衡。

## 固定程序

1. 使用相同電腦、PDF、投影片起始頁、攝影機位置與解析度。主要比較採共用預設參數；如採校正，必須在所有模式前用相同流程校正一次並保存配置。
2. 說明模式、練習兩分鐘；練習資料不納入分析。
3. 依分派順序執行每一模式的五項任務，參與者每模式完成後立即填 SUS 及 Raw TLX。
4. 計時從研究人員按「開始任務」開始，到按「完成任務」停止。此時間包含完成任務與參與者思考，所有模式一律相同；中止 Trial 不算完成時間。
5. 研究人員按每次使用者預期命令前的「預期動作」標記；若觀察到非預期翻頁，按「標記誤觸」。按漏失指令、修正、無效 Trial 記錄其他 ground-truth。不可由翻頁方向自行推定意圖。
6. 完成全部任務、問卷及 debrief；匯出 event log、trial/session summaries 和配置 JSON。

## 任務

- Sequential Navigation：連續五次下一頁。
- Swipe and Return：向右翻頁並回原位，重複五次；記下回程觸發與否。
- Direction Reversal：下一頁後立即上一頁。Flick & Return 的回程限制可能把立即反向動作判為返回，明確記為方法限制與失敗/修正。
- Natural Presentation：依相同簡短講稿自然講解 60 秒；逐次人工標註非預期命令。
- Target Navigation：使用具至少七頁的同一 PDF，依序到達 3 → 4 → 6 → 5 → 7；若起始頁不是 3，先統一重設頁面。成功定義為最後到達 7 且順序完成。

## 問卷與分析

- SUS 使用 Brooke（1996）十題英文原版，五點同意量尺；偶數題反向，題目計分相加乘 2.5，0–100。應在該模式任務後、討論前填寫。未驗證中文譯本不可稱為標準翻譯。
- NASA-TLX 介面使用六構面 0–100 等級平均，明確標記 Raw NASA-TLX（未加權），不是 NASA 標準加權總分。Performance 題項在 UI 以需求感受描述，分析時須保留此版本限制。
- 報告每模式樣本數、個人配對數據、中位數、平均值、離散程度與缺失值。小樣本先做描述性分析，不宣稱統計顯著性。
- 誤觸次數只計人工 accidental-trigger 標記。成功率需將預期動作標記與其後命令逐一配對；若漏失或多重命令，人工審核原始事件後再計算。自然講解需另外報告操作機會數作分母。

## 限制與保護

- 目前任務時間由同一研究頁面的開始/完成按鈕計；若切頁或重載，正在進行的計時器不會跨頁恢復。避免任務中離開研究頁。
- 系統記錄匿名 ID、模式、任務、事件與答案於瀏覽器 localStorage；請在共用設備研究結束後由研究人員另行清除瀏覽資料。匯出檔由研究者自行保管。
- 目前 Dashboard 是描述性 summary；沒有推論統計或自動將所有缺漏標註轉成成功/失敗。

## 參考

- Brooke, J. (1996). SUS: A quick and dirty usability scale. [原文與標準計分說明](https://germanupa.de/sites/default/files/2021-12/brooke1996sus.pdf#page=5)
- NASA. [NASA Task Load Index (TLX)](https://www.nasa.gov/human-systems-integration-division/nasa-task-load-index-tlx/)（標準 TLX 是六構面加權；本工具報告 Raw TLX。）
