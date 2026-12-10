# CLAUDE.md

## 專案概述

花漾生活（Flower Life）花卉電商 — Node.js + Express 4 + SQLite（`better-sqlite3`）+ EJS + Vue 3（CDN）+ Tailwind CSS 4，JWT 認證，Vitest + Supertest 測試。後端使用 CommonJS。付款串接綠界 ECPay AIO（測試環境），因只在本機執行、收不到綠界通知，付款結果一律由本機主動呼叫查詢 API 確認；模擬付款保留。

## 常用指令

| 指令 | 說明 |
|---|---|
| `npm start` | 建置 CSS 後啟動伺服器（預設 3001 埠） |
| `npm run dev:server` | 只啟動伺服器（不自動重啟） |
| `npm run dev:css` | 監看並建置 Tailwind CSS |
| `npm run css:build` | 建置壓縮版 CSS |
| `npm test` | 執行全部測試（會寫入開發資料庫 `database.sqlite`） |
| `npm run openapi` | 由路由註解產生 `openapi.json` |

## 關鍵規則

- API 回應一律為 `{ data, error, message }`；請求 body 用 camelCase（`productId`），回應資料欄位用 snake_case（`product_id`）。
- JWT 驗證邏輯有兩份：`src/middleware/authMiddleware.js` 與 `src/routes/cartRoutes.js` 的 `dualAuth`，修改時必須同步。
- 頁面沒有伺服器端權限保護，任何權限控管都要做在 API（`authMiddleware`、`adminMiddleware`）。
- 沒有 migration 機制，修改 `CREATE TABLE` 不會套用到既有資料庫；刪除 `database.sqlite` 前要先確認。
- SQL 一律用 `?` 參數化；多筆寫入用 `db.transaction()`。
- 綠界：不可採信任何回傳到本站的付款內容（`/ecpay/result`、`/ecpay/notify` 不改訂單狀態），只有 `QueryTradeInfo` 驗證 CheckMacValue 與金額後才能改 `paid`；HashKey/HashIV 只從環境變數讀、不可出現在前端。
- 功能開發使用 docs/plans/ 記錄計畫；完成後移至 docs/plans/archive/

## 詳細文件

- ./docs/README.md — 項目介紹與快速開始
- ./docs/ARCHITECTURE.md — 架構、目錄結構、資料流
- ./docs/DEVELOPMENT.md — 開發規範、命名規則
- ./docs/FEATURES.md — 功能列表與完成狀態
- ./docs/TESTING.md — 測試規範與指南
- ./docs/CHANGELOG.md — 更新日誌
