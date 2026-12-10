# 架構說明

花漾生活（Flower Life）是一個花卉電商示範專案。單一 Express 應用同時提供 REST API（`/api/*`）和 EJS 渲染的頁面，頁面上的互動由瀏覽器端的 Vue 3 呼叫同一組 API 完成。資料存在本機的 SQLite 檔案。

```
瀏覽器
  ├─ GET /、/cart、/admin/*  ──► pageRoutes ──► EJS（只輸出頁面外殼）
  └─ fetch /api/*            ──► API routes ──► better-sqlite3 ──► database.sqlite
       （Vue 3 發出，帶 Authorization 與 X-Session-Id）
```

## 目錄結構

```
.
├── app.js / server.js          # 應用組裝（.env、middleware、路由、404、錯誤處理）／啟動入口（檢查 JWT_SECRET 後 listen）
├── vitest.config.js            # 測試設定
├── swagger-config.js / generate-openapi.js   # OpenAPI 設定／掃描路由註解輸出 openapi.json
├── .env.example                # 環境變數範本（含綠界公開測試帳號）
├── src/
│   ├── database.js             # 開啟 SQLite、建表、種子資料（require 時立即執行）
│   ├── middleware/             # authMiddleware、adminMiddleware、sessionMiddleware、errorHandler
│   ├── services/ecpay.js       # 綠界 AIO：CheckMacValue、付款表單參數、QueryTradeInfo／QueryPaymentInfo
│   └── routes/                 # auth、product、cart（含 dualAuth）、order（含模擬與綠界付款）、
│                               # ecpay（/ecpay 導回與通知佔位）、adminProduct、adminOrder、page
├── views/
│   ├── layouts/                # front.ejs、admin.ejs（後台含管理員檢查）
│   ├── partials/               # head、header、footer、notification、admin-header、admin-sidebar
│   └── pages/                  # 每頁一個模板；admin/ 底下為後台頁
├── public/                     # 靜態檔案，掛在網站根路徑
│   ├── css/                    # input.css（Tailwind 入口與色票）、output.css（建置產物）
│   ├── stylesheets/style.css   # Express 產生器留下的樣式，沒有被引用
│   └── js/                     # api.js（apiFetch）、auth.js（Auth）、notification.js、header-init.js
│       └── pages/              # 每頁一支 Vue 應用，檔名對應 pageScript
└── tests/                      # setup.js（共用輔助）＋ 每個資源一支 *.test.js
```

執行後才出現的檔案：`database.sqlite`（以及 `-wal`、`-shm`）、`public/css/output.css`、`openapi.json`。其中 `openapi.json` 目前沒有列在 `.gitignore`。

## 啟動流程

`npm start` 等於 `npm run css:build && node server.js`：

1. Tailwind CLI 把 `public/css/input.css` 編譯成 `public/css/output.css`。
2. `server.js` require `app.js`。
3. `app.js` 第一行執行 `dotenv` 載入 `.env`。
4. require `sessionMiddleware`、`errorHandler`。
5. require `src/database`，**require 的當下就會**：開啟 `database.sqlite`、啟用 WAL 與外鍵、建表、建立管理員帳號（該 email 不存在時）、寫入 8 筆種子商品（`products` 表為空時）。
6. 設定 EJS、靜態檔案、CORS、body parser、session middleware。
7. 掛載 API 路由、頁面路由、404 處理、錯誤處理。
8. 回到 `server.js`：沒有 `JWT_SECRET` 就印出錯誤並結束；有的話監聽 `PORT`（預設 `3001`）。

需要注意：

- `JWT_SECRET` 檢查只在 `node server.js` 直接執行時發生。測試直接 require `app.js`，不經過這個檢查；缺少金鑰時會在簽發 token 時才失敗。
- 資料庫路徑寫死為專案根目錄的 `database.sqlite`，沒有環境變數可以改。
- `npm run dev:server` 不會建置 CSS。開發時要另開終端機跑 `npm run dev:css`，否則頁面沒有樣式。

## Middleware 順序

```
express.static(public)
  → cors({ origin: FRONTEND_URL || 'http://localhost:3001' })
  → express.json()
  → express.urlencoded({ extended: false })
  → sessionMiddleware
  → 各 API router（router 層級再掛 authMiddleware / adminMiddleware）
  → /ecpay（ecpayRoutes：綠界瀏覽器導回與通知佔位，不需認證）
  → pageRoutes
  → 404 處理
  → errorHandler
```

靜態檔案排在 CORS 之前，所以靜態資源不帶 CORS header。CORS 只允許單一來源。

## API 路由總覽

路由檔與前綴對應見目錄結構；`/ecpay/*` 不在 `/api` 底下，不需認證（瀏覽器或綠界直接 POST）。

| 方法 | 路徑 | 認證 | 成功狀態碼 |
|---|---|---|---|
| POST | `/api/auth/register` | 無 | 201 |
| POST | `/api/auth/login` | 無 | 200 |
| GET | `/api/auth/profile` | JWT | 200 |
| GET | `/api/products` | 無 | 200 |
| GET | `/api/products/:id` | 無 | 200 |
| GET | `/api/cart` | 雙模式 | 200 |
| POST | `/api/cart` | 雙模式 | 200（不是 201） |
| PATCH | `/api/cart/:itemId` | 雙模式 | 200 |
| DELETE | `/api/cart/:itemId` | 雙模式 | 200 |
| POST | `/api/orders` | JWT | 201 |
| GET | `/api/orders` | JWT | 200 |
| GET | `/api/orders/:id` | JWT | 200 |
| PATCH | `/api/orders/:id/pay` | JWT | 200 |
| POST | `/api/orders/:id/ecpay/checkout` | JWT | 200 |
| POST | `/api/orders/:id/ecpay/query` | JWT | 200 |
| POST | `/ecpay/result` | 無 | 302 |
| POST | `/ecpay/notify` | 無 | 200（純文字） |
| GET | `/api/admin/products` | admin | 200 |
| POST | `/api/admin/products` | admin | 201 |
| PUT | `/api/admin/products/:id` | admin | 200 |
| DELETE | `/api/admin/products/:id` | admin | 200 |
| GET | `/api/admin/orders` | admin | 200 |
| GET | `/api/admin/orders/:id` | admin | 200 |

後台沒有「單一商品詳情」端點，也沒有修改訂單的端點。

## 頁面路由

| 路徑 | 模板 | 前端 script | 前端權限檢查 |
|---|---|---|---|
| `/` | `index` | `index` | 無 |
| `/products/:id` | `product-detail` | `product-detail` | 無 |
| `/cart` | `cart` | `cart` | 無 |
| `/checkout` | `checkout` | `checkout` | `Auth.requireAuth()` |
| `/login` | `login` | `login` | 無 |
| `/orders` | `orders` | `orders` | `Auth.requireAuth()` |
| `/orders/:id` | `order-detail` | `order-detail` | `Auth.requireAuth()`；`?payment=return` 時自動向綠界查詢付款結果 |
| `/admin/products` | `admin/products` | `admin-products` | `Auth.requireAdmin()` |
| `/admin/orders` | `admin/orders` | `admin-orders` | `Auth.requireAdmin()` |

`POST /ecpay/result` 由瀏覽器送出但不是頁面（只做 302 轉址），列在 API 端點表。

**伺服器端不保護任何頁面**。任何人都能取得頁面的 HTML，權限檢查發生在瀏覽器；資料的保護完全依靠 API 端的 middleware。新增後台功能時，保護一定要做在 API。

## 頁面渲染機制

`pageRoutes.js` 用兩段式渲染取代 layout 套件：先把 `pages/*` 渲染成字串 `body`，再渲染 `layouts/*` 並插入 `<%- body %>`。

| locals | 用途 |
|---|---|
| `title` | 頁面標題，會接上「 - 花漾生活」 |
| `pageScript` | 要載入的 `/js/pages/<名稱>.js` |
| `currentPath` | 後台側欄標示目前頁面 |
| `productId`、`orderId`、`paymentResult` | 寫進 `#app` 的 `data-*` 屬性，由 Vue 讀取。`paymentResult`＝`?payment=`：`return` 觸發綠界查詢（查完清掉參數），其他值只顯示提示 |

前端沒有打包工具。Vue 3 從 unpkg CDN 載入，模板直接寫在 EJS 裡（`<% %>` 由伺服器處理，`{{ }}` 由 Vue 處理）。script 載入順序固定為 Vue → `auth.js` → `api.js` → `notification.js` →（前台）`header-init.js` → 頁面 script，彼此靠全域變數 `Auth`、`apiFetch`、`Notification` 溝通。

## 統一回應格式

所有 API 回應都是 `{ data, error, message }` 三個欄位：

```json
{ "data": { "id": "…", "product_id": "…", "quantity": 2 }, "error": null, "message": "已加入購物車" }
{ "data": null, "error": "STOCK_INSUFFICIENT", "message": "庫存不足" }
{ "data": { "products": [], "pagination": { "total": 8, "page": 1, "limit": 10, "totalPages": 1 } }, "error": null, "message": "成功" }
```

列表的陣列放在以資源命名的 key（`products`、`orders`、`items`），不是直接放在 `data`。

### 錯誤碼

| `error` | HTTP | 意義 |
|---|---|---|
| `VALIDATION_ERROR` | 400 | 缺欄位或格式錯誤 |
| `CART_EMPTY` | 400 | 購物車為空，無法建立訂單 |
| `STOCK_INSUFFICIENT` | 400 | 庫存不足 |
| `INVALID_STATUS` | 400 | 訂單狀態不允許此操作 |
| `UNAUTHORIZED` | 401 | 未登入、token 無效、帳密錯誤 |
| `FORBIDDEN` | 403 | 非管理員 |
| `NOT_FOUND` | 404 | 資源或路徑不存在 |
| `CONFLICT` | 409 | Email 重複、商品有待付款訂單 |
| `NO_PAYMENT` | 400 | 訂單尚未前往綠界付款就查詢 |
| `ECPAY_CONFIG_ERROR` | 500 | 綠界環境變數不完整 |
| `ECPAY_*`（`CHECKMAC_INVALID`、`RESPONSE_MISMATCH`、`AMOUNT_MISMATCH`、`RATE_LIMITED`、`NETWORK_ERROR`、`HTTP_ERROR`） | 502 | 綠界查詢失敗或回應驗證不通過 |
| `INTERNAL_ERROR` | 任何 | 由 `errorHandler` 接手的錯誤 |

`errorHandler` 一律回 `INTERNAL_ERROR`，即使狀態碼是 400。例如送出格式錯誤的 JSON 會得到 `400 { "error": "INTERNAL_ERROR", "message": "請求格式錯誤" }`。狀態碼為 500 時訊息固定為「伺服器內部錯誤」；其他狀態碼只有在 `err.isOperational` 為真時才回傳原始訊息。

非 `/api` 開頭的未知路徑回傳 404 HTML 頁面；`/api` 開頭則回傳 JSON。

## 認證與授權

### JWT 參數

| 項目 | 值 |
|---|---|
| 演算法 | HS256（驗證時限定 `algorithms: ['HS256']`） |
| 密鑰 | 環境變數 `JWT_SECRET` |
| 有效期 | `7d` |
| Payload | `userId`、`email`、`role`（加上 `iat`、`exp`） |
| 傳遞方式 | `Authorization: Bearer <token>` |

沒有 refresh token，也沒有登出端點或黑名單。登出只是前端刪除 localStorage。

### `authMiddleware`

1. 沒有 `Bearer ` header → 401「請先登入」。
2. 驗證簽章與效期，失敗 → 401「Token 無效或已過期」。
3. 用 `userId` 查資料庫，使用者不存在 → 401「使用者不存在，請重新登入」。
4. 設定 `req.user = { userId, email, role }`。

`role` 取自 **token 內容**，不是資料庫。在資料庫改了某人的角色後，舊 token 在過期前仍保有原本的權限。

### `adminMiddleware`

`req.user.role !== 'admin'` → 403「權限不足」。必須排在 `authMiddleware` 之後：`router.use(authMiddleware, adminMiddleware)`。

### 雙模式認證（購物車專用）

`dualAuth` 定義在 `cartRoutes.js` 內部，沒有放在 `src/middleware/`，驗證邏輯與 `authMiddleware` 重複。**修改 JWT 驗證規則時兩處都要改。**

```
有 Authorization: Bearer ？
 ├─ 是 → 驗證通過 → 會員模式（用 user_id）
 │       驗證失敗 → 401（不會退回訪客模式）
 └─ 否 → 有 X-Session-Id ？
          ├─ 是 → 訪客模式（用 session_id）
          └─ 否 → 401
```

- `X-Session-Id` 由前端用 `crypto.randomUUID()` 產生並存在 localStorage，伺服器不驗證格式也不簽章，知道 ID 就能存取該訪客購物車。
- 同時帶兩者時只看 `user_id`。
- **訪客購物車不會在登入或註冊時併入會員購物車。**

### 前端的認證處理

| localStorage key | 內容 |
|---|---|
| `flower_token` | JWT |
| `flower_user` | 使用者物件 JSON |
| `flower_session_id` | 訪客 session ID |

`apiFetch` 每個請求都帶 `X-Session-Id`，有 token 時加上 `Authorization`。收到任何 401 都會清除 token 並導向 `/login`，然後回傳 `undefined`。這也包含登入時帳密錯誤的 401，所以依原始碼推斷（未在瀏覽器實測），登入頁會重新載入，看不到後端的「Email 或密碼錯誤」訊息。

## 資料庫 Schema

SQLite，使用同步的 `better-sqlite3`。啟動時設定 `journal_mode = WAL`、`foreign_keys = ON`。主鍵一律是 UUID v4 字串，欄位用 snake_case。

### `users`

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `email` | TEXT | UNIQUE NOT NULL |
| `password_hash` | TEXT | NOT NULL（bcrypt，cost 10） |
| `name` | TEXT | NOT NULL |
| `role` | TEXT | NOT NULL DEFAULT `'user'`，CHECK IN (`user`, `admin`) |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |

種子管理員在 `NODE_ENV=test` 時用 cost 1；註冊 API 固定用 10。Email 比對區分大小寫，也不會去除空白。

### `products`

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `name` | TEXT | NOT NULL |
| `description` | TEXT | 可為 NULL |
| `price` | INTEGER | NOT NULL，CHECK > 0（新台幣整數） |
| `stock` | INTEGER | NOT NULL DEFAULT 0，CHECK >= 0 |
| `image_url` | TEXT | 可為 NULL |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |
| `updated_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |

`updated_at` 沒有 trigger，只有後台編輯 API 會手動更新；下單扣庫存不會更新它。

### `cart_items`

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `session_id` | TEXT | 可為 NULL |
| `user_id` | TEXT | 可為 NULL，FK → `users.id` |
| `product_id` | TEXT | NOT NULL，FK → `products.id` |
| `quantity` | INTEGER | NOT NULL DEFAULT 1，CHECK > 0 |

由程式保證 `session_id` 與 `user_id` 只填一個。「同一擁有者、同一商品只有一列」也只靠程式保證，沒有 UNIQUE 約束。

### `orders`

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `order_no` | TEXT | UNIQUE NOT NULL，格式 `ORD-YYYYMMDD-XXXXX` |
| `user_id` | TEXT | NOT NULL，FK → `users.id` |
| `recipient_name` | TEXT | NOT NULL |
| `recipient_email` | TEXT | NOT NULL |
| `recipient_address` | TEXT | NOT NULL |
| `total_amount` | INTEGER | NOT NULL（只含商品金額，不含運費） |
| `status` | TEXT | NOT NULL DEFAULT `'pending'`，CHECK IN (`pending`, `paid`, `failed`) |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |

### `order_items`

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `order_id` | TEXT | NOT NULL，FK → `orders.id` |
| `product_id` | TEXT | NOT NULL，**沒有** FK |
| `product_name` | TEXT | NOT NULL（下單當下快照） |
| `product_price` | INTEGER | NOT NULL（下單當下快照） |
| `quantity` | INTEGER | NOT NULL |

訂單明細保存名稱與價格的快照，商品之後改價或刪除不影響舊訂單。

### `ecpay_payments` 與 `ecpay_payment_info`

`ecpay_payments`：每次「前往綠界付款」新增一筆。欄位意義與狀態值見 [FEATURES.md](./FEATURES.md) 綠界 AIO 付款一節。

| 欄位 | 型別 | 約束 |
|---|---|---|
| `id` | TEXT | PRIMARY KEY |
| `order_id` | TEXT | NOT NULL，FK → `orders.id`，有索引 |
| `merchant_trade_no` | TEXT | UNIQUE NOT NULL（20 碼英數） |
| `total_amount` | INTEGER | NOT NULL |
| `trade_status`、`trade_no`、`payment_type`、`payment_date`、`last_queried_at` | TEXT | 可為 NULL |
| `created_at`、`updated_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |

`ecpay_payment_info`：ATM／超商取號後的繳費資訊。`payment_id` 為 PRIMARY KEY 並 FK → `ecpay_payments.id`；其餘 `payment_type`、`bank_code`、`v_account`、`payment_no`、`barcode_1`～`barcode_3`、`expire_date` 皆為可 NULL 的 TEXT，`updated_at` 同上。因為沒有 migration，獨立成表而不是在 `ecpay_payments` 加欄位。

### Schema 相關注意事項

- **沒有 migration 機制**。建表用 `CREATE TABLE IF NOT EXISTS`，修改欄位定義不會套用到已存在的資料庫，必須自行 `ALTER TABLE` 或刪除資料庫重建（資料會遺失）。
- 時間是 UTC 的 `YYYY-MM-DD HH:MM:SS` 字串，沒有時區標記。前端直接 `new Date()` 解析，瀏覽器通常視為本地時間，台灣時區的顯示日期可能差一天。
- `order_no` 的日期部分同樣是 UTC 日期。

## 訂單與付款流程

### 建立訂單

```
POST /api/orders
 1. 驗證收件人三欄與 Email 格式
 2. 讀取 user_id 的購物車（不含訪客購物車）→ 空的回 CART_EMPTY
 3. 檢查每項庫存 → 不足回 STOCK_INSUFFICIENT（訊息列出商品名）
 4. 計算 total_amount
 5. db.transaction：
      寫入 orders → 寫入 order_items → 扣 products.stock → 清空該使用者購物車
 6. 回傳訂單（status = pending）
```

庫存檢查在 transaction 之外。目前因為 `better-sqlite3` 是同步的、單一程序且中間沒有 `await`，不會被其他請求插入；若改成非同步或多程序部署，需要把檢查移進 transaction（`CHECK(stock >= 0)` 是最後防線）。

### 付款（綠界 AIO，主動查詢）

本機收不到綠界的 Server 通知，付款結果一律由本機主動查詢確認（判斷細節與錯誤碼見 FEATURES.md）：

```
POST /api/orders/:id/ecpay/checkout → 前端表單 POST 到綠界（ChoosePayment=ALL）
  → 信用卡 OrderResultURL／ATM・超商 ClientRedirectURL → POST /ecpay/result → 302 /orders/:id?payment=return
  → 訂單頁自動 POST /api/orders/:id/ecpay/query → QueryTradeInfo（驗 CMV、編號、金額）
      TradeStatus=1 → 付款紀錄＋訂單改 paid；ATM／超商已取號 → QueryPaymentInfo 存繳費資訊；其他 → 維持 pending
ReturnURL（/ecpay/notify）本機收不到，只驗 CMV 回 1|OK；ATM／超商繳費後需使用者手動查詢
```

### 付款（模擬）

```
pending ──PATCH /pay {action:"success"}──► paid
pending ──PATCH /pay {action:"fail"}─────► failed
```

- 只有 `pending` 可以變更，`paid` 與 `failed` 都是終態。
- 付款失敗**不會回補庫存**，也無法對同一張訂單重新付款。
- 庫存在建立訂單時就已扣除，與付款結果無關。

### 第三方整合

| 服務 | 狀態 | 說明 |
|---|---|---|
| ECPay 綠界金流 | 使用中 | AIO 全方位金流（CheckMacValue SHA256），付款結果以 `QueryTradeInfo/V5`、`QueryPaymentInfo` 主動查詢確認，見上方付款流程 |
| Unsplash | 使用中 | 種子商品與頁面圖片直接引用外部網址 |
| unpkg | 使用中 | 前端載入 Vue 3 |
| Google Fonts | 使用中 | Noto Sans TC、Noto Serif TC |

綠界設定與 `BASE_URL`（組回傳網址，預設 `http://localhost:3001`）見 [DEVELOPMENT.md](./DEVELOPMENT.md) 環境變數。

## 已知限制

| 項目 | 影響 | 驗證方式 |
|---|---|---|
| 刪除仍在任一購物車中的商品會回 500（`FOREIGN KEY constraint failed`） | 後台刪除失敗，訊息不明確 | 已實測 |
| 訪客購物車不併入會員購物車 | 訪客登入後看不到先前加入的商品 | 已實測 |
| 訂單金額不含運費，但前端顯示含 NT$150 運費（未滿 500） | 結帳畫面與訂單金額不一致 | 金額已實測，畫面依原始碼 |
| 付款失敗不回補庫存 | 庫存會持續減少 | 依原始碼 |
| 登入失敗的 401 觸發整頁導向 | 使用者看不到錯誤訊息 | 依原始碼 |
| 綠界 ATM／超商繳費後不會自動更新訂單 | 需使用者手動按「查詢付款結果」 | 架構限制（收不到通知） |
| ATM／超商「已付款」在本機無法實測 | 只能以自動化測試驗證（ATM 取號與導回已實測，見 FEATURES.md） | 未實測 |
