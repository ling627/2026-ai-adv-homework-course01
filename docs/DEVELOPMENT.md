# 開發規範

架構見 [ARCHITECTURE.md](./ARCHITECTURE.md)，功能行為見 [FEATURES.md](./FEATURES.md)。

## 開發環境

專案沒有指定 Node.js 版本（`package.json` 無 `engines`）。已在 Node v25.9.0 上通過全部測試。`bcrypt` 與 `better-sqlite3` 是原生模組，切換 Node 版本後如果載入失敗，需要重新安裝或 `npm rebuild`。

開發時開兩個終端機：

```bash
npm run dev:css      # 終端機 1：監看並建置 Tailwind
npm run dev:server   # 終端機 2：啟動伺服器
```

`dev:server` 不會自動重啟，修改後端程式後要手動停掉再啟動。EJS 與 `public/` 的修改重新整理瀏覽器即可。

專案沒有設定 linter 或 formatter，請照現有程式的風格：2 格縮排、單引號、句尾分號。

## 模組系統

| 範圍 | 系統 | 寫法 |
|---|---|---|
| 後端（`app.js`、`src/`） | CommonJS | `require` / `module.exports` |
| 測試（`tests/`） | CommonJS | `require`；`describe`、`it`、`expect` 是 Vitest 全域變數，不用引入 |
| `vitest.config.js` | ES Module 語法 | `import` / `export default`（唯一例外） |
| 前端（`public/js/`） | 無模組系統 | 一般 `<script>`，用全域變數 |

- `package.json` 沒有 `"type": "module"`，後端不要使用 `import`。
- `require('../database')` 回傳同一個 `better-sqlite3` 實例（Node 模組快取），不要自己另開連線。
- 前端的全域物件 `Auth`、`apiFetch`、`Notification`、`Vue` 靠版型中的 script 順序提供。`Notification` 會蓋掉瀏覽器內建的 Notification API。

## 命名規則

| 對象 | 規則 | 範例 |
|---|---|---|
| 路由檔 | camelCase + `Routes.js` | `adminProductRoutes.js` |
| Middleware 檔 | camelCase + `Middleware.js` | `authMiddleware.js`（例外：`errorHandler.js`） |
| 測試檔 | camelCase + `.test.js` | `adminOrders.test.js` |
| 頁面模板 | kebab-case `.ejs` | `product-detail.ejs` |
| 前端頁面 script | kebab-case，與 `pageScript` 一致；後台加 `admin-` | `admin-products.js` |
| 函式、變數 | camelCase | `generateOrderNo` |
| 常數 | UPPER_SNAKE_CASE | `SAFE_MESSAGES` |
| 資料表 | snake_case 複數 | `cart_items` |
| 資料欄位 | snake_case | `recipient_name` |
| API 路徑 | 小寫複數資源 | `/api/admin/orders` |
| 錯誤碼 | UPPER_SNAKE_CASE | `STOCK_INSUFFICIENT` |
| 環境變數 | UPPER_SNAKE_CASE | `JWT_SECRET` |
| localStorage key | `flower_` 前綴 | `flower_token` |
| Tailwind 自訂色 | kebab-case | `rose-primary` |

### 請求與回應的大小寫不一致

這是現有 API 的既定介面，整合時要特別注意：

| 方向 | 慣例 | 範例 |
|---|---|---|
| 請求 body | camelCase | `productId`、`recipientName` |
| 回應 `data` | snake_case（直接來自資料表） | `product_id`、`recipient_name` |
| 回應 `pagination` | camelCase | `totalPages` |
| 商品新增／編輯的 body | 與欄位同名 | `image_url` |

新端點請沿用這個慣例，不要單獨改某一支。

## 環境變數

複製 `.env.example` 成 `.env` 後填值。`.env` 已列在 `.gitignore`，不可提交。

| 變數 | 用途 | 必要性 | 預設值 |
|---|---|---|---|
| `JWT_SECRET` | JWT 簽章與驗證 | **必要**，缺少時 `server.js` 拒絕啟動 | 無 |
| `PORT` | 監聽埠號（不在 `.env.example` 中） | 選填 | `3001` |
| `FRONTEND_URL` | CORS 允許的來源 | 選填 | `http://localhost:3001` |
| `ADMIN_EMAIL` | 種子管理員 Email | 選填 | `admin@hexschool.com` |
| `ADMIN_PASSWORD` | 種子管理員密碼 | 選填，正式環境務必設定 | 示範用弱密碼，定義於 `src/database.js` |
| `NODE_ENV` | 為 `test` 時種子密碼用較低的雜湊成本 | 選填（Vitest 自動設為 `test`） | 無 |
| `BASE_URL` | 保留，**目前沒有程式讀取** | — | — |
| `ECPAY_MERCHANT_ID` | 保留給綠界金流，**尚未使用** | — | — |
| `ECPAY_HASH_KEY` | 同上 | — | — |
| `ECPAY_HASH_IV` | 同上 | — | — |
| `ECPAY_ENV` | 同上 | — | — |

注意：

- 管理員只在該 Email **不存在時**建立。資料庫建好後再改 `ADMIN_PASSWORD` 不會更新密碼；改 `ADMIN_EMAIL` 會多建一個管理員，舊的仍在。
- 測試寫死使用預設的管理員帳密。`.env` 若改了這兩個值，在全新資料庫上跑測試時，依原始碼推斷管理員相關測試會失敗。

## 新增 API 的步驟

1. **決定位置**：既有資源加到對應的 `src/routes/*.js`；新資源建立 `src/routes/<resource>Routes.js`。
2. **掛載**（僅新檔案）：在 `app.js` 的 `// API Routes` 區塊加入 `app.use('/api/<resource>', require('./src/routes/<resource>Routes'));`。必須在 404 handler 之前。
3. **選擇認證**：

   | 需求 | 寫法 |
   |---|---|
   | 公開 | 不加 |
   | 全部路由需登入 | `router.use(authMiddleware);` |
   | 單一路由需登入 | `router.get('/x', authMiddleware, handler)` |
   | 管理員 | `router.use(authMiddleware, adminMiddleware);` |

4. **寫 handler**：先驗證輸入，再查資源，最後操作。回應一律 `{ data, error, message }`，`message` 用繁體中文。
5. **SQL 一律用 `?` 參數化**。`cartRoutes.js` 把欄位名插進字串（`ci.${owner.field}`）之所以安全，是因為值只可能是程式寫死的兩個欄位名；不要把使用者輸入插進 SQL。
6. **多筆寫入用 `db.transaction()`**。transaction 內只能放同步程式。
7. **加上 `@openapi` 註解**（格式見下節）。
8. **寫測試**，見 [TESTING.md](./TESTING.md)。
9. **更新文件**：`FEATURES.md`、`ARCHITECTURE.md` 路由表、`CHANGELOG.md`。

範例：

```js
const express = require('express');
const db = require('../database');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/:id', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);

  if (!row) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '商品不存在' });
  }

  res.json({ data: row, error: null, message: '成功' });
});

module.exports = router;
```

目前的 handler 都是同步函式。專案用 Express 4，`async` handler 拋出的錯誤**不會**自動進到 `errorHandler`，若需要非同步操作，要自行 `try/catch` 並呼叫 `next(err)`。

需要由 `errorHandler` 回傳自訂訊息時，設定 `err.status` 與 `err.isOperational = true`（`error` 欄位仍會是 `INTERNAL_ERROR`，要自訂錯誤碼就直接在 handler 回應）。

## 新增 Middleware 的步驟

1. 建立 `src/middleware/<name>Middleware.js`。
2. 匯出 `(req, res, next)` 函式；要中止請求就回傳統一格式並 `return`，否則呼叫 `next()`。
3. 決定掛載層級：全域掛在 `app.js`（注意順序，要在 API 路由之前）；局部用 `router.use()` 或路由參數。
4. 依賴 `req.user` 的 middleware 必須排在 `authMiddleware` 之後。

```js
function exampleMiddleware(req, res, next) {
  if (!req.sessionId) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: '缺少 X-Session-Id'
    });
  }
  next();
}

module.exports = exampleMiddleware;
```

修改 JWT 驗證邏輯時，記得 `cartRoutes.js` 內的 `dualAuth` 也要同步改。

## 修改資料庫的步驟

專案沒有 migration 工具。

**新增資料表**

1. 在 `src/database.js` 的 `initializeDatabase()` SQL 中加入 `CREATE TABLE IF NOT EXISTS`。
2. 主鍵用 `TEXT PRIMARY KEY`，值用 `uuidv4()`；時間欄位用 `TEXT NOT NULL DEFAULT (datetime('now'))`。
3. 被參照的表要寫在前面。
4. 重啟伺服器即建立。

**修改既有資料表**

只改 `CREATE TABLE` 語句**不會**影響已存在的資料庫。二選一：

- 保留資料：在 `initializeDatabase()` 加上可重複執行的 `ALTER TABLE`（先用 `PRAGMA table_info(<表名>)` 檢查欄位是否存在），同時更新 `CREATE TABLE`。
- 開發環境可丟棄資料：停止伺服器，刪除 `database.sqlite`、`database.sqlite-shm`、`database.sqlite-wal`，重啟。**所有資料會遺失且無法復原。**

SQLite 無法直接修改 `CHECK` 約束。例如要新增訂單狀態，需要重建 `orders` 表，同時要改 `adminOrderRoutes.js` 的狀態白名單，以及前端 `orders.js`、`order-detail.js`、`admin-orders.js` 的 `statusMap` 和後台下拉選單。

**加上參照 `products` 的外鍵前**，要想好商品刪除時的行為（現在 `cart_items` 的外鍵就導致刪除回 500）。

## 新增頁面的步驟

1. 建立 `views/pages/<name>.ejs`，根元素用 `<div id="app">`。
2. 建立 `public/js/pages/<name>.js`，用 `createApp(...).mount('#app')`。
3. 在 `src/routes/pageRoutes.js` 用 `renderFront` 或 `renderAdmin` 註冊，傳入 `title`、`pageScript`（後台另傳 `currentPath`）。
4. 需要登入時，在 `setup()` 開頭寫 `if (!Auth.requireAuth()) return {};`。後台版型已自動檢查管理員。
5. 伺服器端資料用 `data-*` 屬性傳給 Vue，並用 `<%= %>`（會跳脫），不要用 `<%- %>` 輸出使用者資料。
6. API 呼叫一律用 `apiFetch`；錯誤物件是 `{ status, data }`，後端訊息在 `err.data.message`。
7. 使用新的 Tailwind class 後要重新建置 CSS。class 名稱要寫成完整字串，不要用字串拼接組出來，否則建置時掃不到。

色票與字型定義在 `public/css/input.css` 的 `@theme`（Tailwind 4 沒有 `tailwind.config.js`）。

## 註解格式

### 路由：`@openapi`

每支路由上方放 `@openapi` 區塊，內容是 YAML。`swagger-config.js` 只掃描 `./src/routes/*.js`。YAML 縮排錯誤會讓 `npm run openapi` 失敗或漏掉端點。

```js
/**
 * @openapi
 * /api/orders/{id}:
 *   get:
 *     summary: 訂單詳情
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 成功
 *       404:
 *         description: 訂單不存在
 */
```

- 路徑參數寫 `{id}`，不是 Express 的 `:id`。
- 可用的 `security`：`bearerAuth`、`sessionId`。兩個都列代表任一即可。
- `tags` 現有：`Auth`、`Products`、`Cart`、`Orders`、`Admin Products`、`Admin Orders`。
- 現有端點的註解都寫出完整回應結構，新端點請比照。

### 一般函式：JSDoc

用於共用輔助函式，說明做什麼與回傳什麼。

```js
/**
 * 註冊一個新使用者。
 *
 * @param {{ email?: string, password?: string, name?: string }} [overrides] - 覆蓋預設值
 * @returns {Promise<{ token: string, user: object }>}
 */
async function registerUser(overrides = {}) { /* … */ }
```

行內註解說明「為什麼」，不要重述程式在做什麼。

## 計畫歸檔流程

1. 計畫檔案命名格式：`YYYY-MM-DD-<feature-name>.md`
2. 計畫文件結構：User Story → Spec → Tasks
3. 功能完成後：移至 `docs/plans/archive/`
4. 更新 `docs/FEATURES.md` 和 `docs/CHANGELOG.md`

進行中的計畫放在 `docs/plans/`。範本：

```markdown
# <功能名稱>

## User Story
身為 <角色>，我想要 <行為>，以便 <目的>。

## Spec
- API：方法、路徑、認證、請求欄位、回應、錯誤情境
- 資料庫變更
- 前端頁面變更
- 不在本次範圍

## Tasks
- [ ] 資料庫
- [ ] API 與 @openapi 註解
- [ ] 前端
- [ ] 測試
- [ ] 更新 FEATURES.md、ARCHITECTURE.md、CHANGELOG.md
```
