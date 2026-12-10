# 更新日誌

格式參考 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)。新的紀錄加在最上方，分類使用：新增、變更、修正、移除、安全性。

## [未發布]

### 新增

- 2026-12-10：綠界 ECPay AIO 全方位金流（付款方式全部開放）。因本機收不到綠界通知，付款結果由本機主動呼叫 `QueryTradeInfo/V5` 確認；ATM／超商代碼／條碼取號後以 `QueryPaymentInfo` 取得繳費資訊顯示於訂單頁。新增 `POST /api/orders/:id/ecpay/checkout`、`POST /api/orders/:id/ecpay/query`、`POST /ecpay/result`、`POST /ecpay/notify`，資料表 `ecpay_payments`、`ecpay_payment_info`，服務模組 `src/services/ecpay.js`，測試 `tests/ecpay.test.js`（21 個）。
- 2026-12-10：專案文件 `docs/`（README、ARCHITECTURE、DEVELOPMENT、FEATURES、TESTING、CHANGELOG）與計畫目錄 `docs/plans/`、`docs/plans/archive/`。

### 修正

- 2026-12-10：測試重複執行會耗盡商品庫存。`tests/setup.js` 新增 `preserveProductStock()`，`orders`、`adminOrders`、`ecpay` 測試跑完自動改回原庫存。

### 變更

- 2026-12-10：`GET /api/orders/:id` 回應新增 `ecpay_payment`。訂單詳情頁新增「前往綠界付款」「查詢付款結果」與「繳費資訊」卡片，原模擬付款按鈕保留並標示為「模擬付款」。

## [1.0.0]

版本號取自 `package.json`。這是建立文件時的現有功能盤點，專案沒有版控歷史可考，因此不標示發布日期。

### 功能

- 會員註冊、登入、個人資料 API（JWT，有效期 7 天）。
- 商品列表（分頁）與詳情。
- 購物車：訪客（`X-Session-Id`）與會員雙模式，含庫存檢查與數量累加。
- 訂單：從購物車建立（transaction 扣庫存）、列表、詳情。
- 模擬付款（`pending` → `paid` / `failed`）。
- 後台商品新增、編輯、刪除、列表。
- 後台訂單列表（狀態篩選）與詳情。
- EJS + Vue 3 前台與後台頁面，Tailwind CSS 4。
- `@openapi` 註解與 `openapi.json` 產生指令。
- Vitest + Supertest API 測試（32 個）。

### 已知問題

詳細情境見 [FEATURES.md](./FEATURES.md) 與 [TESTING.md](./TESTING.md)。

- 安全性：登入頁的 `redirect` 參數未檢查，可導向外部網站。
- 刪除仍在購物車中的商品回 500。
- 後台編輯商品時 `name` 傳 `null` 或數字回 500。
- 訪客購物車不會併入會員購物車。
- 運費只在前端顯示，未計入訂單金額。
- 付款失敗不回補庫存。
- 登入失敗時看不到錯誤訊息。
- `vitest.config.js` 的 `sequence.files` 沒有作用。
- 測試共用開發資料庫，重複執行會耗盡庫存。

### 尚未實作

- ECPay 綠界金流（只有環境變數範本）。
