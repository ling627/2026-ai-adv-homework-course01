# 綠界 AIO：改為全部付款方式（含 ATM／超商）＋ 取號資訊顯示

## Context

步驟 1–6 已完成：AIO 信用卡付款 + 本機主動查詢（`QueryTradeInfo/V5`）可運作，`npm test` 48/48 通過。

### 實測「點交易成功沒反應」的診斷結論（不需改程式）
- 使用者點的橘色「測試付款請點此」位於右側 **「綠界支付掃碼」（綠界Pay App 掃碼）** 區塊，是 App 掃碼付款的模擬，不是信用卡付款。
- 唯讀查資料庫：該筆（FL261210153713OHQNQ7，Ling2）本站從未收到導回；使用者手動查詢結果為「尚未完成付款」（綠界 TradeStatus=0），代表該模擬沒有讓訂單在綠界變成已付款，也不會導回本站。
- 另一張（Ling）已成功：查詢回 `TradeStatus=1`、`PaymentType=DigitalPayment_IPASS`，證明「導回 → 主動查詢 → 改 paid」流程正常。
- 正確測法：在左側信用卡表單填測試卡 `4311-9522-2222-2222`、到期日任意未來、CVV `222`，3D 驗證碼 `1234`。
- 補充：綠界 2025/4 起信用卡頁也會顯示 Apple Pay／iPASS／街口／綠界Pay 頁籤，所以 `ChoosePayment=Credit` 仍可能用其他方式付款。

### 本次需求
使用者決定：
- 付款方式 **全部開放**（`ChoosePayment=ALL`，不設 `IgnorePayment`）。
- ATM／超商取號後，**主動查詢取號結果並在訂單頁顯示繳費資訊**（因本機收不到 `PaymentInfoURL`）。
- 查詢後非已付款 → 訂單維持 pending、可重新付款（沿用）。

規格來源（web_fetch 2026-12-10）：2864 全方位付款、2872 ATM、2874 超商代碼、2881 取號結果通知、5615 QueryPaymentInfo、5740 交易狀態代碼。

## 流程變更

```
前往綠界付款（ChoosePayment=ALL）
├ 信用卡／數位支付：付款完成 → OrderResultURL POST /ecpay/result → 訂單頁自動查詢（不變）
└ ATM／超商代碼／條碼：取號完成
    → ClientRedirectURL POST /ecpay/result（瀏覽器帶回，只取 MerchantTradeNo 導回訂單頁；
      官方明示不可當付款結果，body 一律不採信）
    → 訂單頁自動查詢：
        QueryTradeInfo → TradeStatus=0 且 PaymentType 為 ATM_* / CVS_* / BARCODE_*
        → 再呼叫 QueryPaymentInfo（驗 CMV、MerchantID、MerchantTradeNo；
          RtnCode ATM=2、CVS/BARCODE=10100073 為取號成功）→ 存繳費資訊
    → 顯示「已取號，請於期限前繳費，繳費後再按查詢付款結果」＋ 繳費資訊
    → 使用者繳費後手動按「查詢付款結果」→ TradeStatus=1 → paid
```

## 實作步驟（每步完成後回報並詢問是否繼續）

### 步驟 A：服務模組 `src/services/ecpay.js`
- `buildCheckoutParams`：`ChoosePayment` 改 `'ALL'`；新增 `ClientRedirectURL: ${BASE_URL}/ecpay/result`（ATM/CVS 取號後導回；官方註明設定後 ClientBackURL 失效，僅影響取號流程）。ATM `ExpireDate`／CVS `StoreExpireDate` 用綠界預設（ATM 3 天、CVS 7 天），不傳。
- 抽出共用的 `postWithCmv(path, merchantTradeNo)`（現有 `queryTradeInfo` 內的 fetch／403／CMV／MerchantID 檢查邏輯），`queryTradeInfo` 與新的 `queryPaymentInfo` 共用。
- 新增 `queryPaymentInfo(merchantTradeNo)` → `POST /Cashier/QueryPaymentInfo`，回傳解析後物件。
- 新增 `isOfflinePaymentType(type)`：`/^(ATM|CVS|BARCODE)_/`。

### 步驟 B：資料表 `src/database.js`
既有 `ecpay_payments` 已建立且沒有 migration，**不改它**，另以 `CREATE TABLE IF NOT EXISTS` 新增：
```
ecpay_payment_info (
  payment_id TEXT PK → ecpay_payments(id),
  payment_type, bank_code, v_account, payment_no,
  barcode_1, barcode_2, barcode_3, expire_date, updated_at
)
```

### 步驟 C：API `src/routes/orderRoutes.js`
- `POST /:id/ecpay/query`：TradeStatus=`0` 且 PaymentType 為離線付款時，呼叫 `queryPaymentInfo`；取號成功則 upsert `ecpay_payment_info`。`QueryPaymentInfo` 失敗（含 CMV 不符）**不讓整個查詢失敗**，只是不更新繳費資訊。回應 `payment` 增加 `payment_info`（無則 `null`）。
- 新訊息：已取號 → 「已取號，請於 {expire_date} 前完成繳費，繳費後再按查詢付款結果」。
- `GET /:id`：回應增加 `ecpay_payment`（最新一筆付款＋繳費資訊，只讀資料庫，不呼叫綠界），讓重新開啟訂單頁也看得到繳費資訊。
- 更新 `@openapi` 註解。
- `src/routes/ecpayRoutes.js` 不需改（`/ecpay/result` 已只讀 MerchantTradeNo 導回），只更新註解說明也用於 ClientRedirectURL。

### 步驟 D：前端 `order-detail.ejs` / `order-detail.js`
- pending 且有 `payment_info` 時顯示「繳費資訊」卡片：
  - ATM：銀行代碼、虛擬帳號、繳費期限
  - 超商代碼：繳費代碼、期限
  - 條碼：三段條碼文字、期限
- 載入訂單時從 `ecpay_payment` 帶入；查詢後以回應更新。
- 綠界付款卡片說明文字改為「可選擇信用卡、ATM、超商等方式」，並提示「ATM／超商繳費完成後請按查詢付款結果」。
- 若用到新 class 需 `npm run css:build`。

### 步驟 E：測試 `tests/ecpay.test.js`
- fetch mock 依 URL 分流 QueryTradeInfo／QueryPaymentInfo。
- 更新：checkout 斷言 `ChoosePayment=ALL`、`ClientRedirectURL`。
- 新增：ATM 取號（TradeStatus 0 + `ATM_TAISHIN` + RtnCode 2）→ 訂單 pending、回傳 bank_code/v_account/expire_date，`GET /api/orders/:id` 也帶出；CVS（10100073）→ payment_no；QueryPaymentInfo CMV 被竄改 → 查詢仍 200、`payment_info` 為 null；之後 TradeStatus 1 → paid。
- 執行 `npm test`（會寫入 `database.sqlite`，並自動建立 `ecpay_payment_info`）。

### 步驟 F：文件（原步驟 7）
- 更新 `docs/FEATURES.md`、`ARCHITECTURE.md`、`CHANGELOG.md`、`README.md`、專案 `CLAUDE.md`（含測試卡填法、勿用「綠界支付掃碼」的測試付款按鈕當信用卡測試）。
- `npm run openapi`；計畫文件更新後移至 `docs/plans/archive/`。

## 關鍵檔案
- 修改：`src/services/ecpay.js`、`src/database.js`、`src/routes/orderRoutes.js`、`src/routes/ecpayRoutes.js`（註解）、`views/pages/order-detail.ejs`、`public/js/pages/order-detail.js`、`tests/ecpay.test.js`、docs
- 同步更新 `docs/plans/2026-12-10-ecpay-aio-query.md`

## 驗證
1. `npm test` 全部通過。
2. 實測信用卡：左側表單填測試卡 → 導回 → 已付款。
3. 實測 ATM：選 ATM 取號 → 由「取號完成」頁導回（或手動回訂單頁按查詢）→ 訂單頁顯示銀行代碼／虛擬帳號／期限，訂單仍待付款。
4. 實測超商代碼：同上，顯示繳費代碼。

## 已知風險
- **ATM／超商的「已付款」在本機難以實測**：真實繳費不可能，綠界測試後台的「模擬付款」主要是觸發 ReturnURL 通知（本機收不到），是否會讓 `QueryTradeInfo` 變成 `TradeStatus=1` 未經證實（剛才 App 掃碼模擬就沒有）。已付款分支以自動化測試覆蓋。
- 官方建議 ATM／超商「等待通知、不需主動查詢」；本架構只能主動查詢，需靠使用者手動按，並保留 5 秒節流，避免 HTTP 403（封鎖 30 分鐘）。
- `ClientRedirectURL` 是否接受 `localhost:3001` 未驗證；若無法導回，使用者可手動回訂單頁按「查詢付款結果」，流程仍可完成。
- `QueryPaymentInfo` 對已付款訂單不提供取號資訊（官方註明），因此已付款後不再顯示繳費資訊屬正常。
