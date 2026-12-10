# 功能清單與行為說明

回應格式、錯誤碼總表、認證機制與資料表定義見 [ARCHITECTURE.md](./ARCHITECTURE.md)。本文件描述每個功能「實際怎麼運作」。

## 完成狀態

| 功能 | 狀態 | 備註 |
|---|---|---|
| 註冊、登入、個人資料 | ✅ 完成 | 個人資料只有 API，沒有頁面 |
| 商品列表與詳情 | ✅ 完成 | 沒有搜尋、分類、排序選項 |
| 購物車（訪客與會員） | ✅ 完成 | 登入時不合併訪客購物車 |
| 建立與查詢訂單 | ✅ 完成 | 沒有取消訂單 |
| 付款 | ✅ 綠界 AIO＋模擬 | 本機收不到綠界通知，付款結果靠主動查詢；ATM／超商繳費後需手動查詢 |
| 運費 | ⚠️ 僅前端顯示 | 不計入訂單金額 |
| 後台商品管理 | ✅ 完成 | 有已知錯誤，見該節 |
| 後台訂單查詢 | ✅ 完成 | 唯讀，不能改狀態 |
| 修改密碼、忘記密碼 | ❌ 未實作 | |
| 會員管理後台 | ❌ 未實作 | |
| Email 通知 | ❌ 未實作 | |

## 通用規則

**分頁參數**（`GET /api/products`、`GET /api/admin/products`、`GET /api/admin/orders`）

| 參數 | 預設 | 規則 |
|---|---|---|
| `page` | 1 | 無法解析時用 1；小於 1 視為 1 |
| `limit` | 10 | 無法解析或為 0 時用 10；負數視為 1；上限 100 |

超過最後一頁不是錯誤，回傳空陣列，`page` 照實回傳。

**認證失敗**（所有需要 JWT 的端點）

| 情境 | 狀態 | `message` |
|---|---|---|
| 沒有 `Authorization: Bearer` | 401 | 請先登入 |
| token 簽章錯誤或過期 | 401 | Token 無效或已過期 |
| token 內的使用者已不存在 | 401 | 使用者不存在，請重新登入 |
| 非管理員呼叫後台 API | 403 | 權限不足 |

---

## 1. 會員認證

### 註冊 `POST /api/auth/register`

建立一般會員並直接回傳登入 token，註冊完不需要再登入一次。角色固定為 `user`，body 裡傳 `role` 會被忽略；管理員只能由啟動時的種子資料建立。

| 欄位 | 必填 | 規則 |
|---|---|---|
| `email` | ✔ | 符合 `^[^\s@]+@[^\s@]+\.[^\s@]+$`，不可重複 |
| `password` | ✔ | 至少 6 個字元 |
| `name` | ✔ | 非空即可，沒有長度限制 |

回應 201：`data = { user: { id, email, name, role }, token }`。

| 情境 | 狀態 | `error` | `message` |
|---|---|---|---|
| 缺任一欄位 | 400 | `VALIDATION_ERROR` | email、password、name 為必填欄位 |
| Email 格式錯誤 | 400 | `VALIDATION_ERROR` | Email 格式不正確 |
| 密碼太短 | 400 | `VALIDATION_ERROR` | 密碼至少需要 6 個字元 |
| Email 已註冊 | 409 | `CONFLICT` | Email 已被註冊 |

Email 不做大小寫正規化，`A@x.com` 與 `a@x.com` 是兩個帳號。

### 登入 `POST /api/auth/login`

比對 bcrypt 雜湊，成功回傳與註冊相同結構的 `{ user, token }`。帳號不存在與密碼錯誤回傳同一個訊息，避免被用來探測 Email 是否註冊過。沒有嘗試次數限制。

| 欄位 | 必填 |
|---|---|
| `email` | ✔ |
| `password` | ✔ |

| 情境 | 狀態 | `error` | `message` |
|---|---|---|---|
| 缺欄位 | 400 | `VALIDATION_ERROR` | email 和 password 為必填欄位 |
| 帳號不存在或密碼錯誤 | 401 | `UNAUTHORIZED` | Email 或密碼錯誤 |

### 個人資料 `GET /api/auth/profile`

需要 JWT。回傳 `{ id, email, name, role, created_at }`，從資料庫即時讀取，所以這裡的 `role` 是最新值（授權判斷用的則是 token 內的值）。

### 登入頁面行為 `/login`

- 一個頁面以分頁切換「登入」與「註冊」。
- 前端先驗證：姓名與 Email 去空白後不可為空，註冊密碼至少 6 字元。Email 格式由後端把關。
- 成功後把 token 與使用者存進 localStorage，導向網址參數 `redirect`，沒有則到首頁。
- 登出（導覽列按鈕）只清除 localStorage 並回首頁，不呼叫 API。

已知問題（依原始碼）：

- `redirect` 參數未經檢查就指定給 `window.location.href`，可被用來導向外部網站（open redirect），也可能執行 `javascript:` 網址。修改登入流程時應限制為站內相對路徑。
- 帳密錯誤的 401 會被 `apiFetch` 攔截並重新導向 `/login`，錯誤訊息看不到。

---

## 2. 商品瀏覽

### 列表 `GET /api/products`

公開端點。依 `created_at` 由新到舊排序，接受 `page`、`limit`。售完商品（`stock = 0`）仍會列出。

回應：`data = { products: [...], pagination: { total, page, limit, totalPages } }`，每筆商品包含資料表的全部欄位（含實際庫存數量）。

種子商品在同一秒寫入，`created_at` 相同，彼此之間的順序沒有保證。

### 詳情 `GET /api/products/:id`

回傳單一商品物件。找不到回 404 `NOT_FOUND`「商品不存在」。

### 頁面行為

**首頁 `/`**

- 每頁 9 筆（`limit=9`），下方有頁碼按鈕。
- 「精選推薦」取**目前頁面**的前 4 筆，不是獨立的推薦清單，換頁時內容跟著換。
- 卡片上可直接加入購物車 1 件；`stock <= 0` 時按鈕顯示「已售完」並停用。
- 主視覺、品牌故事、顧客評價、服務特色是寫死的靜態內容。

**商品詳情 `/products/:id`**

- 數量選擇器下限 1、上限為庫存量。
- 顯示「尚有 N 件」；售完時按鈕停用。
- API 回錯誤時顯示「找不到此商品」。頁面本身仍是 HTTP 200。

---

## 3. 購物車

### 身分模式

購物車同時支援訪客與會員。帶有效 JWT 走會員模式（以 `user_id` 歸屬）；沒有 `Authorization` header 但有 `X-Session-Id` 走訪客模式（以 `session_id` 歸屬）。**帶了無效或過期的 token 會直接 401，即使同時帶了 session ID。** 兩者都沒有回 401「請提供有效的登入 Token 或 X-Session-Id」。

兩種模式的購物車完全獨立，登入時不會合併。登出後會再看到原本的訪客購物車。

所有以 `itemId` 操作的端點都會同時比對擁有者，操作別人的項目一律回 404。

### 查看 `GET /api/cart`

```json
{
  "data": {
    "items": [
      {
        "id": "購物車項目 ID",
        "product_id": "商品 ID",
        "quantity": 2,
        "product": { "name": "…", "price": 1680, "stock": 30, "image_url": "…" }
      }
    ],
    "total": 3360
  },
  "error": null,
  "message": "成功"
}
```

價格與庫存是即時讀取商品表，不是加入時的快照。`total` 不含運費。

### 加入 `POST /api/cart`

| 欄位 | 必填 | 預設 | 規則 |
|---|---|---|---|
| `productId` | ✔ | | 注意是 camelCase，回應則是 `product_id` |
| `quantity` | | 1 | 經 `parseInt` 後須 ≥ 1 |

**累加行為**：同一擁有者已有該商品時，數量**相加**到原項目（回傳原本的 `id`），不是覆蓋。庫存檢查針對相加後的總數；超過就整筆拒絕，原數量不變。加入購物車不會預扣庫存。

`quantity` 用 `parseInt` 解析，所以 `1.9` 會變成 1、`"2abc"` 會變成 2，不會報錯；`null`、`0`、負數、`"abc"` 會被拒絕。

回應 200：`data = { id, product_id, quantity }`，`quantity` 是累加後的結果。

| 情境 | 狀態 | `error` |
|---|---|---|
| 缺 `productId` 或數量不合法 | 400 | `VALIDATION_ERROR` |
| 商品不存在 | 404 | `NOT_FOUND` |
| 累加後超過庫存 | 400 | `STOCK_INSUFFICIENT` |

### 修改數量 `PATCH /api/cart/:itemId`

`quantity` 必填，是**覆蓋**成新值（與加入的累加不同）。不能用 0 刪除項目，要呼叫 DELETE。

| 情境 | 狀態 | `error` |
|---|---|---|
| 數量不合法 | 400 | `VALIDATION_ERROR` |
| 項目不存在或不屬於自己 | 404 | `NOT_FOUND`「購物車項目不存在」 |
| 超過庫存 | 400 | `STOCK_INSUFFICIENT` |

### 移除 `DELETE /api/cart/:itemId`

刪除單一項目，回傳 `data: null`。項目不存在或不屬於自己回 404。沒有「清空購物車」端點。

### 頁面行為 `/cart`

- 加減按鈕在 1 與庫存量之間；移除前會跳確認視窗。
- 運費提示：小計未滿 NT$500 加收 NT$150，並顯示「再買多少可免運」。**這只是畫面計算**，後端沒有運費概念。
- 「前往結帳」未登入時導向 `/login?redirect=/checkout`。由於購物車不合併，登入後結帳頁讀到的是會員購物車；若它是空的會被導回 `/cart`。
- 更新失敗只顯示「更新數量失敗」，不顯示後端訊息。

**導覽列徽章**：頁面載入時顯示購物車的**項目種類數**（不是總件數）。首頁與詳情頁加入購物車後直接把數字加 1，即使加的是已在車內的商品，重新整理後才會修正。

---

## 4. 訂單

以下端點全部需要 JWT，只能存取自己的訂單。

### 建立 `POST /api/orders`

把**會員購物車的全部內容**轉成一張訂單，不能只結帳部分項目，body 也不接受商品清單。

| 欄位 | 必填 | 規則 |
|---|---|---|
| `recipientName` | ✔ | 非空 |
| `recipientEmail` | ✔ | Email 格式 |
| `recipientAddress` | ✔ | 非空 |

後端不做 trim，全空白字串可以通過（前端有擋）。

**業務邏輯**，在一個資料庫 transaction 內完成，任一步失敗全部回復：

1. 寫入 `orders`（`status = pending`，`total_amount` = Σ 單價 × 數量）
2. 逐項寫入 `order_items`，保存商品名稱與價格快照
3. 逐項扣除 `products.stock`
4. 清空該使用者的購物車

庫存在**下單時**扣除，不是付款時。任一商品庫存不足會整張拒絕。

回應 201：`data = { id, order_no, total_amount, status, items: [{ product_name, product_price, quantity }], created_at }`。這裡不回傳收件資訊，需要時查詳情。

| 情境 | 狀態 | `error` | `message` |
|---|---|---|---|
| 缺收件欄位 | 400 | `VALIDATION_ERROR` | 收件人姓名、Email 和地址為必填欄位 |
| Email 格式錯誤 | 400 | `VALIDATION_ERROR` | Email 格式不正確 |
| 購物車為空 | 400 | `CART_EMPTY` | 購物車為空 |
| 庫存不足 | 400 | `STOCK_INSUFFICIENT` | 以下商品庫存不足：{商品名稱} |

### 列表 `GET /api/orders`

回傳自己的全部訂單（**沒有分頁**），依建立時間由新到舊。欄位：`id, order_no, total_amount, status, created_at`。

### 詳情 `GET /api/orders/:id`

回傳訂單全部欄位（含收件資訊與 `user_id`）加上 `items`（含 `id, order_id, product_id` 等全部欄位）。不存在或屬於別人都回 404「訂單不存在」。

### 模擬付款 `PATCH /api/orders/:id/pay`

由使用者自己決定付款結果，用於示範流程，**沒有任何真實扣款**。

| 欄位 | 必填 | 值 |
|---|---|---|
| `action` | ✔ | `success` → `paid`；`fail` → `failed` |

回應包含更新後的完整訂單與 `items`，`message` 為「付款成功」或「付款失敗」（`fail` 也是 HTTP 200）。

檢查順序：`action` → 訂單是否存在 → 狀態是否為 `pending`。

| 情境 | 狀態 | `error` |
|---|---|---|
| `action` 不合法 | 400 | `VALIDATION_ERROR` |
| 訂單不存在或屬於別人 | 404 | `NOT_FOUND` |
| 訂單已是 `paid` 或 `failed` | 400 | `INVALID_STATUS` |

付款失敗後不能重試，庫存也不回補。

### 綠界 AIO 付款

本專案只在本機執行，綠界的 Server 通知（`ReturnURL`、`PaymentInfoURL`）連不進來，所以**付款結果一律由本機主動呼叫綠界查詢 API 確認**，不採信任何回傳到本站的付款內容。付款方式全部開放（`ChoosePayment=ALL`）。

**產生付款表單 `POST /api/orders/:id/ecpay/checkout`**（JWT）

- 訂單須屬於本人且為 `pending`。每次呼叫都建立一筆新的 `ecpay_payments`，並產生新的 `MerchantTradeNo`（`FL` + 台灣時間 `yyMMddHHmmss` + 6 碼英數，共 20 碼）。
- 回傳 `{ action_url, merchant_trade_no, params }`，前端以隱藏表單整頁 POST 到綠界（不可用 iframe）。
- `ItemName` 為「商品名 x 數量」以 `#` 串接，移除 `<>#` 與控制字元，截到 200 字內。

**查詢付款結果 `POST /api/orders/:id/ecpay/query`**（JWT）

1. 取該訂單最新一筆 `ecpay_payments`；沒有則 400 `NO_PAYMENT`。
2. 訂單已非 `pending` → 不呼叫綠界，直接回目前狀態。
3. 同一筆 5 秒內重複查詢 → 直接回上次結果（綠界查太快會 HTTP 403 並封鎖 30 分鐘）。
4. 呼叫 `QueryTradeInfo/V5`，驗證 `CheckMacValue`、`MerchantID`、`MerchantTradeNo`。
5. `TradeStatus=1` 且 `TradeAmt` 等於訂單金額 → transaction 內把付款紀錄與訂單改為 `paid`（只改 `pending`，重複查詢不重複處理）。
6. `TradeStatus=0` 且付款方式為 `ATM_*`／`CVS_*`／`BARCODE_*` → 另呼叫 `QueryPaymentInfo` 取得繳費資訊（ATM 取號成功 `RtnCode=2`、超商 `10100073`），存入 `ecpay_payment_info`。這一步失敗只記錄警告，不影響查詢結果。
7. 其他結果訂單維持 `pending`，可重新付款。

回應 `{ order(含 items), payment }`，`payment` 含 `trade_status`、`payment_type`、`payment_date`、`payment_info`。`trade_status` 存的是最後一次查到的 `TradeStatus`：`null` 尚未查詢、`0` 未付款（含 ATM／超商已取號未繳費）、`1` 已付款，其他為綠界代碼（例如 `10200095` 交易未成立）；`last_queried_at` 為最後查詢時間，用於 5 秒節流。`message` 依狀態：「付款成功」、「已取號，請於 … 前完成繳費…」、「尚未完成付款…」、「交易未成立，可重新付款」等。

| 情境 | 狀態 | `error` |
|---|---|---|
| 訂單不存在或屬於別人 | 404 | `NOT_FOUND` |
| 尚未前往綠界付款 | 400 | `NO_PAYMENT` |
| checkout 時訂單非 `pending` | 400 | `INVALID_STATUS` |
| 綠界設定不完整 | 500 | `ECPAY_CONFIG_ERROR` |
| 綠界回應 `CheckMacValue` 不符 | 502 | `ECPAY_CHECKMAC_INVALID` |
| 綠界回應特店或交易編號不符 | 502 | `ECPAY_RESPONSE_MISMATCH` |
| 已付款但金額與訂單不符 | 502 | `ECPAY_AMOUNT_MISMATCH` |
| 綠界回 HTTP 403（查太快） | 502 | `ECPAY_RATE_LIMITED` |
| 連線失敗或其他 HTTP 錯誤 | 502 | `ECPAY_NETWORK_ERROR`／`ECPAY_HTTP_ERROR` |

**訂單詳情**：`GET /api/orders/:id` 另回傳 `ecpay_payment`（最新一筆付款與繳費資訊，沒有則 `null`），只讀本機資料庫。

**綠界導回端點**（不需 JWT，不改訂單狀態）

- `POST /ecpay/result`：信用卡等即時付款完成（`OrderResultURL`）或 ATM／超商取號完成（`ClientRedirectURL`）時，瀏覽器 POST 到此。只用 `MerchantTradeNo` 找訂單，302 到 `/orders/:id?payment=return`；找不到導 `/orders`。
- `POST /ecpay/notify`：`ReturnURL` 是綠界必填參數，本機收不到，只驗證 `CheckMacValue` 並回純文字 `1|OK`（失敗回 `0|CheckMacValue Error`）。

**測試環境注意**

- 測試卡：`4311-9522-2222-2222`，有效期限任意未來日期，安全碼 `222`，3D 驗證碼 `1234`。
- 信用卡頁右側「綠界支付掃碼」區塊的「測試付款請點此」是綠界Pay App 掃碼的模擬，實測按「交易成功」後不會導回本站，查詢結果仍為未付款。測信用卡請填左側表單。
- 綠界信用卡頁也會出現 Apple Pay、iPASS MONEY、街口等頁籤，查詢結果的 `payment_type` 可能不是 `Credit_CreditCard`。
- ATM 取號已實測（2026-12-10，測試環境，以腳本直接下單並指定台灣銀行，未經付款方式選擇頁）：
  - 綠界先 302 到 `/Cashier/RetainPaymentType` 完成取號，再以「交易資料傳輸中」頁面自動 POST 到 `ClientRedirectURL`（`http://localhost:3001/ecpay/result`），帶回 `RtnCode=2`、`BankCode`、`vAccount`、`ExpireDate` 等欄位，`localhost:3001` 可被接受。
  - 取號後 `QueryTradeInfo` 回 `TradeStatus=0`、`PaymentType=ATM_BOT`；`QueryPaymentInfo` 回 `RtnCode=2`、`BankCode=004`、16 碼 `vAccount`、`ExpireDate`（`yyyy/MM/dd`，預設 3 天後）。兩者回應皆為 URL-encoded 字串，CheckMacValue 驗證通過，欄位名稱與程式一致。
  - 進入綠界頁面但尚未取號時，兩支查詢的 `PaymentType` 皆為空字串，程式視為「尚未完成付款」，不會呼叫 `QueryPaymentInfo`。
  - 超商代碼／條碼未實測，回應格式依官方文件。
- ATM／超商在本機無法真的繳費。綠界後台的模擬付款主要觸發 `ReturnURL` 通知，是否會讓查詢變成已付款**未實測**；已付款分支由自動化測試涵蓋。

`action` 的檢查用物件查表，像 `constructor` 這類物件內建屬性名稱會通過驗證，依原始碼推斷在有效訂單上會變成 500。

### 頁面行為

- **`/checkout`**：需登入；購物車為空自動導回 `/cart`。右側摘要含運費顯示。送出成功導向訂單詳情，**頁面顯示的總計（含運費）可能比訂單金額多 NT$150**。失敗時顯示後端訊息。
- **`/orders`**：需登入；狀態顯示為待付款／已付款／付款失敗。
- **`/orders/:id`**：需登入；`pending` 訂單顯示「前往綠界付款」「查詢付款結果」，以及標示為「模擬付款」的「付款成功」「付款失敗」按鈕。已取號未繳費時顯示「繳費資訊」卡片（ATM 銀行代碼與虛擬帳號、超商繳費代碼、條碼三段、繳費期限）。網址帶 `?payment=return`（綠界導回）時自動查詢一次並清掉參數。

---

## 5. 後台：商品管理

所有端點需要 admin。

### 列表 `GET /api/admin/products`

行為與前台列表完全相同（分頁、排序、欄位）。

### 新增 `POST /api/admin/products`

| 欄位 | 必填 | 規則 |
|---|---|---|
| `name` | ✔ | 非空字串 |
| `price` | ✔ | JSON **數字**型別的正整數（`"100"` 會被拒絕） |
| `stock` | ✔ | JSON 數字型別的非負整數 |
| `description` | | 空值存成 NULL |
| `image_url` | | 空值存成 NULL，不檢查網址格式 |

回應 201 與完整商品。驗證失敗回 400 `VALIDATION_ERROR`。新增時全空白的 `name` 會被接受（編輯時則會擋）。

### 編輯 `PUT /api/admin/products/:id`

雖然是 PUT，實際是**部分更新**：沒傳的欄位保留原值。會更新 `updated_at`。傳 `description: ""` 會存成空字串。

| 情境 | 狀態 | `error` |
|---|---|---|
| 商品不存在（最先檢查） | 404 | `NOT_FOUND` |
| `name` 為空白字串 | 400 | `VALIDATION_ERROR`「商品名稱不能為空」 |
| `price`、`stock` 不合法 | 400 | `VALIDATION_ERROR` |
| `name` 傳 `null` 或數字 | **500** | `INTERNAL_ERROR`（已知錯誤） |

直接改 `stock` 不會同步調整購物車裡的數量，超量的項目要到下單時才會被擋下。

### 刪除 `DELETE /api/admin/products/:id`

硬刪除。

| 情境 | 狀態 | 說明 |
|---|---|---|
| 商品不存在 | 404 | `NOT_FOUND` |
| 有 `pending` 訂單含此商品 | 409 | `CONFLICT`「此商品存在未完成的訂單，無法刪除」 |
| 商品在任何人的購物車中 | **500** | 外鍵約束失敗（已知錯誤，已實測） |

只有 `paid`／`failed` 訂單引用的商品可以刪除，舊訂單靠快照保留名稱與價格。

### 頁面行為 `/admin/products`

- 每頁 10 筆，新增與編輯共用同一個視窗，刪除前確認。
- 前端只檢查名稱非空與價格大於 0。
- 儲存或刪除失敗只顯示「儲存失敗」「刪除失敗」，**不顯示後端原因**（例如 409 的待付款訂單）。

---

## 6. 後台：訂單查詢

唯讀，需要 admin。

### 列表 `GET /api/admin/orders`

| 參數 | 說明 |
|---|---|
| `page`、`limit` | 見通用規則 |
| `status` | `pending`、`paid`、`failed`；**其他值會被忽略**（回全部，不報錯） |

回傳所有使用者的訂單全部欄位，依建立時間由新到舊，附 `pagination`（`total` 反映篩選後的筆數）。不含明細。

### 詳情 `GET /api/admin/orders/:id`

回傳訂單全部欄位加上 `items` 與下單者 `user: { name, email }`。不存在回 404。

### 頁面行為 `/admin/orders`

- 狀態下拉選單改變時回到第 1 頁重新查詢。
- 列表的「買家」欄顯示的是**收件人姓名**；下單會員資料要點開詳情才看得到。

---

## 7. API 文件產生

`npm run openapi` 掃描 `src/routes/*.js` 的 `@openapi` 註解，在根目錄產生 `openapi.json`（OpenAPI 3.0.3）。專案沒有提供 Swagger UI 頁面，需要用外部工具開啟該檔案。
