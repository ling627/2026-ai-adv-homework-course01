# 花漾生活 Flower Life

花卉電商示範專案。前台提供商品瀏覽、購物車（訪客與會員）、下單、綠界（ECPay）測試環境付款與模擬付款；後台提供商品管理與訂單查詢。單一 Express 應用同時服務 REST API 與網頁，資料存在 SQLite，不需要另外安裝資料庫。

> 付款串接綠界 AIO 全方位金流（預設為**測試環境**）。專案只在本機執行、收不到綠界通知，付款結果由本機主動向綠界查詢確認，ATM／超商繳費後需在訂單頁手動按「查詢付款結果」。原本的模擬付款按鈕仍保留。

## 技術棧

| 分類 | 使用技術 |
|---|---|
| 執行環境 | Node.js（已在 v25.9.0 驗證） |
| Web 框架 | Express 4.16 |
| 資料庫 | SQLite（`better-sqlite3` 12） |
| 認證 | JWT（`jsonwebtoken` 9）、`bcrypt` 6 |
| 模板 | EJS 5 |
| 前端互動 | Vue 3（CDN 載入，無打包步驟） |
| 樣式 | Tailwind CSS 4 |
| API 文件 | `swagger-jsdoc` 6（OpenAPI 3.0.3） |
| 測試 | Vitest 2、Supertest 7 |
| 其他 | `cors`、`dotenv`、`uuid` |

## 快速開始

在專案根目錄執行：

```bash
npm install
cp -n .env.example .env      # -n：已有 .env 時不覆蓋
```

編輯 `.env`，把 `JWT_SECRET` 設成一串夠長的隨機字串。可以用這個指令產生：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

綠界付款需要 `.env` 中的 `ECPAY_MERCHANT_ID`、`ECPAY_HASH_KEY`、`ECPAY_HASH_IV`、`ECPAY_ENV`。`.env.example` 已填入綠界官方**公開共用的測試帳號**（`ECPAY_ENV=staging`），本機測試直接沿用即可；正式環境必須換成自己的帳號，且金鑰不可進版控。缺少這些設定時，按「前往綠界付款」會得到 `ECPAY_CONFIG_ERROR`，其他功能不受影響。

啟動：

```bash
npm start
```

看到 `Server running on port 3001` 後開啟：

| 網址 | 內容 |
|---|---|
| <http://localhost:3001/> | 前台首頁 |
| <http://localhost:3001/login> | 登入／註冊 |
| <http://localhost:3001/admin/products> | 後台（需管理員） |

第一次啟動會自動建立 `database.sqlite`、一個管理員帳號和 8 筆商品。

管理員帳號是 `.env` 中的 `ADMIN_EMAIL` / `ADMIN_PASSWORD`；沒有設定時使用 `src/database.js` 中的示範預設值。**不要用預設密碼部署到公開環境。**

### 走一遍完整流程

1. 在 `/login` 註冊一個會員。
2. 在首頁把商品加入購物車（**要先登入再加**，訪客購物車不會併入會員）。
3. 到 `/cart` → 前往結帳 → 填收件資訊送出。
4. 在訂單詳情按「前往綠界付款」，左側信用卡表單填測試卡 `4311-9522-2222-2222`、任意未來有效期限、安全碼 `222`，3D 驗證碼 `1234`，完成後會導回並自動查詢結果。（右側「測試付款請點此」是綠界Pay 掃碼模擬，不會導回本站。）也可以改按「模擬付款」的「付款成功」或「付款失敗」。
5. 用管理員登入，到後台查看訂單。

## 常用指令

| 指令 | 說明 |
|---|---|
| `npm start` | 建置 CSS 後啟動伺服器 |
| `npm run dev:server` | 只啟動伺服器（不建置 CSS、不自動重啟） |
| `npm run dev:css` | 監看並建置 Tailwind CSS |
| `npm run css:build` | 建置壓縮版 CSS |
| `npm test` | 執行測試（**會寫入開發資料庫**） |
| `npm run openapi` | 產生 `openapi.json` |

## 常見問題

| 狀況 | 原因與處理 |
|---|---|
| `Fatal: JWT_SECRET is not set` | `.env` 沒有 `JWT_SECRET` |
| 頁面沒有樣式 | 用 `dev:server` 啟動但沒建置 CSS，執行 `npm run css:build` |
| `EADDRINUSE` | 3001 埠被占用，在 `.env` 設定 `PORT` |
| 前端畫面空白或出現 `{{ }}` | 無法載入 unpkg 上的 Vue，檢查網路 |
| `better-sqlite3` 或 `bcrypt` 載入失敗 | Node 版本變動，執行 `npm rebuild` |
| 測試突然出現 400 | 第一筆商品庫存不足。測試跑完會自動補回庫存，通常是測試被中途中斷或在瀏覽器買光了，從後台把庫存改回即可，見 [TESTING.md](./TESTING.md) |
| 綠界付款按了「前往綠界付款」出現 `ECPAY_CONFIG_ERROR` | `.env` 缺少 `ECPAY_MERCHANT_ID`／`ECPAY_HASH_KEY`／`ECPAY_HASH_IV` |
| 綠界付款後沒有回到本站 | 回到訂單頁按「查詢付款結果」即可 |

## 文件索引

| 文件 | 內容 |
|---|---|
| [README.md](./README.md) | 本文件：介紹與快速開始 |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 目錄結構、啟動流程、API 路由、認證、資料庫 schema、付款流程、已知限制 |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | 命名規則、模組系統、環境變數、新增功能步驟、計畫歸檔 |
| [FEATURES.md](./FEATURES.md) | 功能清單、行為描述、參數與錯誤情境 |
| [TESTING.md](./TESTING.md) | 測試檔案、依賴關係、撰寫方式、常見陷阱 |
| [CHANGELOG.md](./CHANGELOG.md) | 更新日誌 |
| [plans/](./plans/) | 進行中的開發計畫，完成後移到 `plans/archive/` |
