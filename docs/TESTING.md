# 測試規範與指南

使用 Vitest 2 + Supertest 做 API 整合測試。Supertest 直接掛載 `app.js`，不需要先啟動伺服器。目前共 7 個檔案、53 個測試。沒有前端測試，也沒有覆蓋率設定。

## 執行

```bash
npm test                                   # 全部執行一次
npx vitest run tests/cart.test.js          # 單一檔案
npx vitest run -t "guest mode"             # 依測試名稱篩選
npx vitest                                 # watch 模式（每次存檔重跑，注意下述庫存問題）
```

前置條件：`.env` 要有 `JWT_SECRET`。

> **⚠️ 測試直接寫入開發用的 `database.sqlite`。** 沒有獨立的測試資料庫，也不會清理。每次執行都會留下新使用者與訂單。會下單的測試檔（`orders`、`adminOrders`、`ecpay`）用 `preserveProductStock()` 在跑完後把商品庫存改回原值，所以庫存不會越跑越少。

## 測試檔案

| 檔案 | 測試數 | 涵蓋內容 | 未涵蓋 |
|---|---|---|---|
| `auth.test.js` | 6 | 註冊、重複 Email、管理員登入、錯誤密碼、profile（有／無 token） | 欄位驗證的 400、過期 token |
| `products.test.js` | 4 | 列表、分頁、詳情、404 | `limit` 邊界值 |
| `cart.test.js` | 6 | 訪客模式增查改刪、會員模式加入、不存在的商品 | 數量累加、庫存不足、跨擁有者存取、無效 token |
| `orders.test.js` | 6 | 建立訂單、空購物車、未登入、列表、詳情、404 | **模擬付款**、庫存扣除、收件欄位驗證 |
| `adminProducts.test.js` | 6 | 列表、新增、編輯、刪除、一般使用者 403、未登入 401 | 欄位驗證、409 與 500 的刪除情境 |
| `adminOrders.test.js` | 4 | 列表、狀態篩選、詳情、一般使用者 403 | 不存在訂單的 404 |
| `ecpay.test.js` | 21 | CheckMacValue 官方向量與竄改偵測、交易編號、ItemName；checkout 參數；查詢的未付款／已付款／節流／CMV 竄改／金額不符／403；ATM 與超商取號資訊、取號查詢竄改、取號後付款；`/ecpay/result` 導回、`/ecpay/notify` 回應 | 真實連線綠界、前端頁面 |
| `setup.js` | — | 共用輔助函式（不是測試檔） | |

## 執行順序與依賴關係

### 檔案之間

`vitest.config.js` 設定了 `fileParallelism: false`（檔案逐一執行，避免同時寫 SQLite），並用 `sequence.files` 列出預期順序：

```
auth → products → cart → orders → adminProducts → adminOrders
```

**這份順序實際上不會生效。** Vitest 2 的 `sequence` 沒有 `files` 這個選項。預設排序器依快取決定順序：上次失敗的優先，其次耗時長的優先；沒有快取時依檔案大小由大到小。實測無快取時從 `orders.test.js` 開始執行。

因此**新測試不可依賴其他檔案先執行**。現有 7 個檔案各自準備所需資料，彼此沒有程式上的依賴，只透過資料庫狀態互相影響。若真的需要固定順序，要自訂 `sequence.sequencer`。

`hookTimeout` 設為 10000 毫秒。

### 檔案之內

同一檔案內的測試依撰寫順序執行，而且**有前後依賴**。用 `-t` 單獨執行後段測試會失敗。

| 檔案 | 依賴 |
|---|---|
| `auth` | 第 1 個測試產生的 `registeredEmail`、`userToken` 供重複註冊與 profile 使用 |
| `products` | 列表測試取得的 `productId` 供詳情使用 |
| `cart` | 訪客加入 → 查看 → 修改 → 刪除，共用 `cartItemId` |
| `orders` | 建立訂單後購物車被清空，下一個「空購物車」測試依賴此結果；`orderId` 供詳情使用 |
| `adminProducts` | 新增 → 編輯 → 刪除，共用 `createdProductId` |
| `adminOrders` | `beforeAll` 建立一張訂單供全部測試使用 |
| `ecpay` | `beforeAll` 註冊使用者；每個 API 測試自建訂單，測試之間不互相依賴 |

`ecpay.test.js` 在檔案開頭設定綠界公開測試帳號的環境變數（必須在 `require('./setup')` 之前，`dotenv` 不會覆寫已存在的值），並用 `vi.spyOn(globalThis, 'fetch')` 模擬綠界回應，**不會真的連線綠界**。模擬回應依 URL 分流 `QueryTradeInfo/V5` 與 `QueryPaymentInfo`，並以 `generateCheckMacValue` 算出合法檢查碼。

## 輔助函式（`tests/setup.js`）

| 匯出 | 說明 |
|---|---|
| `app` | Express 應用 |
| `request` | Supertest |
| `getAdminToken()` | 用寫死的預設管理員帳密登入，回傳 token 字串 |
| `registerUser(overrides?)` | 註冊新使用者，回傳 `{ token, user }`；`overrides` 可指定 `email`、`password`、`name`。預設 Email 含時間戳與亂數，不會重複 |
| `preserveProductStock()` | 在 `describe` 內呼叫：`beforeAll` 記下所有商品庫存，`afterAll` 改回原值。必須寫在該 `describe` 其他 `beforeAll` 之前（hook 依註冊順序執行）。直接讀寫 `src/database.js` 的連線 |

`setup.js` 沒有設定在 `setupFiles`，每個測試檔要自行 `require('./setup')`。`getAdminToken`、`registerUser` 都不檢查回應狀態，失敗時會出現 `Cannot read properties of null (reading 'token')`。

## 撰寫新測試

1. 建立 `tests/<name>.test.js`。
2. `require('./setup')`；`describe`、`it`、`expect`、`beforeAll` 是全域變數。
3. 在 `beforeAll` 建立**自己的**使用者和商品，不要依賴種子商品。若必須用種子商品下單，在 `describe` 開頭呼叫 `preserveProductStock()`。
4. 同時驗證狀態碼與回應格式（`data`、`error`、`message`）。
5. 在 `afterAll` 刪除建立的商品。
6. `vitest.config.js` 的 `sequence.files` 不需要更新（沒有作用）。

範例（已在暫存複本執行通過）：

```js
const { app, request, getAdminToken, registerUser } = require('./setup');

describe('Example API', () => {
  let adminToken;
  let userToken;
  let productId;

  beforeAll(async () => {
    adminToken = await getAdminToken();
    ({ token: userToken } = await registerUser());

    const res = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '範例測試商品', price: 100, stock: 5 });
    productId = res.body.data.id;
  });

  afterAll(async () => {
    await request(app)
      .delete(`/api/admin/products/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`);
  });

  it('should reject quantity over stock', async () => {
    const res = await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 6 });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error', 'STOCK_INSUFFICIENT');
  });
});
```

訪客模式改用 `.set('X-Session-Id', 'test-session-' + Date.now())`。

## 常見陷阱

### 1. 商品庫存不足導致購物車／訂單測試失敗

`cart`、`orders`、`adminOrders`、`ecpay` 都使用 `GET /api/products` 的第一筆商品下單，一次完整執行約扣 16 件（`ecpay` 14、`orders` 與 `adminOrders` 各 1）。2026-12-10 起這三個檔案使用 `preserveProductStock()`，跑完自動改回原庫存；實測連續執行 3 次，53 個測試全過，庫存維持 30。

仍可能被扣光的情況：

- 測試中途被中斷（Ctrl+C、程序被殺），`afterAll` 沒機會執行。
- 編輯器外掛（例如 VS Code 的 Vitest 擴充）在存檔時自動跑測試，可能跑到修改到一半的舊版測試檔。
- 在瀏覽器實際下單買光第一筆商品（不是測試造成，但效果相同）。
- 新增會下單的測試檔卻沒有呼叫 `preserveProductStock()`。

庫存不足時的失敗長這樣：

```
× Cart API > should update cart item quantity (guest mode)      expected 400 to be 200
× Cart API > should add product to cart (authenticated mode)    expected 400 to be 200
```

原因是第一筆種子商品（庫存 30）用完。看到非預期的 400 時先檢查庫存。處理方式：用後台把庫存補回，或在可以丟棄資料時刪除 `database.sqlite*`（**所有資料會遺失**）。

### 2. 修改過 `ADMIN_EMAIL` / `ADMIN_PASSWORD`

測試寫死預設管理員帳密（`setup.js` 與 `auth.test.js`）。`app.js` 會載入 `.env`，如果改過管理員設定且資料庫是用新設定建立的，管理員相關測試會失敗。實測改用其他 `ADMIN_EMAIL` 的全新資料庫時，6 個檔案中有 3 個失敗。

### 3. 新增的商品沒有清掉

商品列表按建立時間由新到舊排序，殘留的測試商品會變成「第一筆」，影響其他檔案。

### 4. 刪除商品前購物車要先清空

商品仍在購物車中時刪除會回 500。測試若成功把商品加入購物車，`afterAll` 要先刪購物車項目（或下單）再刪商品。

### 5. 固定的 Email

資料不會清理，寫死 Email 第二次執行就會得到 409。用 `registerUser()` 或加上時間戳。

### 6. 密碼雜湊較慢

註冊 API 固定用 bcrypt cost 10（`NODE_ENV=test` 只影響種子管理員）。不要在迴圈中大量註冊。

### 7. 啟動訊息

目前會出現 `The CJS build of Vite's Node API is deprecated` 警告，不影響測試結果。
