# 綠界 AIO 金流串接（本地主動查詢版）

## Context

目前付款是模擬的（`PATCH /api/orders/:id/pay`），`.env.example` 已有 `ECPAY_*` 變數但沒有任何程式讀取。要改成串接綠界 AIO 讓使用者真的去綠界付款頁刷卡。

限制：專案只在本機跑（localhost:3001），綠界的 Server Notify（ReturnURL）打不進來，所以**付款結果改由本機主動呼叫 `QueryTradeInfo/V5` 查詢並驗證 CheckMacValue 後才更新訂單**。

已確認的選擇：
- 方案：**AIO 全方位金流**（整頁跳轉綠界付款頁）
- 付款方式：**只開信用卡**（`ChoosePayment=Credit`）
- 模擬付款：**與綠界付款並存**（API 和按鈕都保留）
- 查詢結果非「已付款」：**訂單維持 pending，可重新付款**（每次產生新的 MerchantTradeNo）

規格來源（已 web_fetch，2026-12-10）：介接注意事項 2858、產生訂單 2862、查詢訂單 2890；CheckMacValue 實作取自 skill `guides/13-checkmacvalue.md` Node.js 段。

## 整體流程

```
訂單頁「前往綠界付款」
  → POST /api/orders/:id/ecpay/checkout（JWT）
      後端建立 ecpay_payments 紀錄、產生 MerchantTradeNo、算 CheckMacValue
      回傳 { action_url, params }
  → 前端動態產生 <form> 自動 submit → 綠界付款頁（測試卡 4311-9522-2222-2222 / 3DS 1234）
  → 付款完成，瀏覽器被導回：
      OrderResultURL = POST /ecpay/result → 只用 MerchantTradeNo 找訂單，302 到 /orders/:id?payment=return（不改狀態）
      ClientBackURL  = /orders/:id?payment=return（「返回商店」按鈕，備援）
  → 訂單頁看到 payment=return 自動呼叫 POST /api/orders/:id/ecpay/query（JWT）
      後端呼叫 QueryTradeInfo/V5 → 驗證 CheckMacValue、MerchantID、金額
      TradeStatus='1' → 交易內把 payment 與 order 改為 paid（只在 pending 時更新，冪等）
      其他 → 訂單維持 pending，回傳狀態讓前端顯示
  → 訂單頁另有「查詢付款結果」按鈕可手動再查
ReturnURL（必填參數）= POST /ecpay/notify：本機收不到，只做 CMV 驗證並回 `1|OK`，不改狀態
```

## 實作步驟（每步完成後回報並詢問是否繼續）

### 步驟 1：計畫文件
- 新增 `docs/plans/2026-12-10-ecpay-aio-query.md`（本計畫內容），完成後移到 `docs/plans/archive/`。

### 步驟 2：綠界服務模組 `src/services/ecpay.js`（新檔）
- 讀 `process.env.ECPAY_MERCHANT_ID / ECPAY_HASH_KEY / ECPAY_HASH_IV / ECPAY_ENV / BASE_URL`；缺值時丟錯（路由回 500 `ECPAY_CONFIG_ERROR`）。**不在程式碼寫死金鑰，也不碰 `.env`**。
- `ECPAY_ENV=staging` → `https://payment-stage.ecpay.com.tw`，`production` → `https://payment.ecpay.com.tw`。
- `ecpayUrlEncode`、`generateCheckMacValue`、`verifyCheckMacValue`（timing-safe）照 guides/13 Node.js 版翻譯。
- `generateMerchantTradeNo()`：`FL` + 台灣時間 `yyMMddHHmmss` + 6 碼英數 = 20 字元（純英數，符合規格）。現有 `order_no` 含 `-` 不能直接用。
- `formatTaipeiDate(date)`：UTC+8 的 `yyyy/MM/dd HH:mm:ss`。
- `buildCheckoutParams(order, items, merchantTradeNo)`：
  `MerchantID, MerchantTradeNo, MerchantTradeDate, PaymentType=aio, TotalAmount, TradeDesc=花漾生活訂單, ItemName, ReturnURL, OrderResultURL, ClientBackURL, ChoosePayment=Credit, EncryptType=1, CheckMacValue`。
  ItemName = `商品名 x 數量` 以 `#` 串接，移除 `<>`、控制字元、名稱內的 `#`，截到 200 字元內（避免截斷亂碼掉單）。
- `queryTradeInfo(merchantTradeNo)`：Node 25 內建 `fetch` POST form-urlencoded（`MerchantID, MerchantTradeNo, TimeStamp=Math.floor(Date.now()/1000)` + CMV），用 `URLSearchParams` 解析回應、驗證 CheckMacValue；HTTP 403（查太快）與 CMV 不符分別丟出可辨識錯誤。
- 不需安裝任何套件（`crypto`、`fetch` 皆內建）。

### 步驟 3：資料表 `ecpay_payments`（`src/database.js`）
用 `CREATE TABLE IF NOT EXISTS` 新增獨立表，**既有 `database.sqlite` 啟動時會自動建立，不必刪庫、不動 `orders` 表**：
```
id TEXT PK, order_id TEXT NOT NULL FK, merchant_trade_no TEXT UNIQUE NOT NULL,
total_amount INTEGER NOT NULL, trade_status TEXT (NULL=尚未查詢),
trade_no TEXT, payment_type TEXT, payment_date TEXT,
last_queried_at TEXT, created_at, updated_at
```

### 步驟 4：API 路由
`src/routes/orderRoutes.js`（沿用 `authMiddleware`、`{data,error,message}` 格式、`?` 參數化）：
- `POST /api/orders/:id/ecpay/checkout`：訂單須屬於本人且 `pending`（否則 404 / 400 `INVALID_STATUS`）；新增 payment 紀錄；回 `{ action_url, params }`。
- `POST /api/orders/:id/ecpay/query`：取該訂單最新一筆 payment（沒有則 400 `NO_PAYMENT`）；同一筆 5 秒內重複查詢直接回上次結果（防綠界 403）；驗證回應的 `MerchantID`、`MerchantTradeNo`、`TradeAmt === total_amount`；`TradeStatus === '1'` 時 `db.transaction()` 更新 payment 與 `orders.status='paid' WHERE status='pending'`；回 `{ order(含 items), payment: { trade_status, payment_type, payment_date } }`，message 依狀態（已付款／尚未完成付款／查無交易）。CMV 不符或綠界錯誤 → 502 `ECPAY_QUERY_FAILED`，訂單不變。
- 原 `PATCH /api/orders/:id/pay` 保留不動。
- 加 `@openapi` 註解。

新檔 `src/routes/ecpayRoutes.js`，在 `app.js` 掛在 `/ecpay`（無 JWT，因為是瀏覽器或綠界直接 POST）：
- `POST /ecpay/result`（OrderResultURL）：只讀 `MerchantTradeNo` 查 `ecpay_payments` → 302 `/orders/:order_id?payment=return`；查不到導 `/orders`。**不採信 body 的付款結果**。
- `POST /ecpay/notify`（ReturnURL 佔位）：驗證 CMV，成功回純文字 `1|OK`（HTTP 200），否則 `0|CheckMacValue Error`；不改狀態。

### 步驟 5：前端（`views/pages/order-detail.ejs`、`public/js/pages/order-detail.js`）
- pending 時新增「前往綠界付款」主按鈕：呼叫 checkout API → 建立隱藏 form（`method=POST`、`action=action_url`、params 轉 hidden input）→ submit。保留原「付款成功／付款失敗」模擬按鈕（標示為「模擬付款」）。
- 新增「查詢付款結果」按鈕（pending 時顯示）。
- `onMounted` 若 `paymentResult === 'return'` 自動查詢一次；`paymentMessages` 增加 `checking`、`pending`（「尚未完成付款，可稍後再查詢或重新付款」）。
- 不需重建 CSS 以外的設定；若用到新 class 需 `npm run css:build`。

### 步驟 6：測試 `tests/ecpay.test.js`（新檔，加進 `vitest.config.js` 的 sequence）
- 測試檔內設定公開測試帳號環境變數（3002607 / pwFHCqoQZGmho4w6 / EkRm7iFT261dpevs）。
- CheckMacValue 用 skill `test-vectors/checkmacvalue.json` 的向量驗證（向量內容複製進測試）。
- 用 `vi.spyOn(globalThis, 'fetch')` 模擬綠界回應（以自家函式算出合法 CMV）：
  checkout 回傳參數與 CMV 正確 / 非 pending 被拒 / 查到 `TradeStatus=1` → paid / `0` → 仍 pending / CMV 被竄改 → 502 且不變 / 金額不符 → 不改 paid / `/ecpay/result` 302 導向 / `/ecpay/notify` 回 `1|OK`。
- 執行 `npm test`（注意：會寫入開發資料庫 `database.sqlite`）。

### 步驟 7：文件
- 更新 `docs/FEATURES.md`、`docs/ARCHITECTURE.md`（付款流程、路由表、schema、移除「ECPay 尚未實作」）、`docs/CHANGELOG.md`、`docs/README.md`、`CLAUDE.md` 專案概述（「ECPay 尚未串接」改為 AIO + 主動查詢）。
- `npm run openapi` 重產 `openapi.json`。
- 計畫文件移到 `docs/plans/archive/`。

## 關鍵檔案
- 新增：`src/services/ecpay.js`、`src/routes/ecpayRoutes.js`、`tests/ecpay.test.js`、`docs/plans/2026-12-10-ecpay-aio-query.md`
- 修改：`src/database.js`、`src/routes/orderRoutes.js`、`app.js`、`views/pages/order-detail.ejs`、`public/js/pages/order-detail.js`、`vitest.config.js`、docs 各檔

## 驗證
1. `npm test` 全部通過（含新的 ecpay 測試）。
2. 手動端對端（測試環境）：請你確認 `.env` 內有 `ECPAY_*` 與 `BASE_URL=http://localhost:3001`（我不會讀或改 `.env`）→ `npm start` → 登入、加購物車、結帳 → 訂單頁按「前往綠界付款」→ 卡號 `4311-9522-2222-2222`、到期日任意未來、CVV `222`、3DS `1234` → 導回訂單頁自動查詢 → 狀態變「已付款」。
3. 另測：進綠界頁後直接返回不付款 → 查詢顯示尚未付款、訂單仍 pending，可再次付款。

## 已知風險與注意事項
- 官方文件稱 ReturnURL / OrderResultURL 只支援 80/443 port。OrderResultURL 是**瀏覽器**送出的 POST，預期 localhost:3001 可用，但若實測無法自動導回，備援是 ClientBackURL「返回商店」按鈕或手動按「查詢付款結果」，流程仍可完成。
- 官方建議信用卡若銀行尚未回覆會是 `TradeStatus=0`，需稍後再查；前端會提示可再查詢。
- 查詢太頻繁會被綠界 HTTP 403 並封鎖 30 分鐘，已加 5 秒節流。
- 測試帳號為公開共用帳號，正式環境需換專屬帳號並放在環境變數。
