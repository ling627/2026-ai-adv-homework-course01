const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const authMiddleware = require('../middleware/authMiddleware');
const ecpay = require('../services/ecpay');

const router = express.Router();

router.use(authMiddleware);

function generateOrderNo() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = uuidv4().slice(0, 5).toUpperCase();
  return `ORD-${dateStr}-${random}`;
}

/**
 * @openapi
 * /api/orders:
 *   post:
 *     summary: 從購物車建立訂單
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [recipientName, recipientEmail, recipientAddress]
 *             properties:
 *               recipientName:
 *                 type: string
 *               recipientEmail:
 *                 type: string
 *                 format: email
 *               recipientAddress:
 *                 type: string
 *     responses:
 *       201:
 *         description: 訂單建立成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     order_no:
 *                       type: string
 *                     total_amount:
 *                       type: integer
 *                     status:
 *                       type: string
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           product_name:
 *                             type: string
 *                           product_price:
 *                             type: integer
 *                           quantity:
 *                             type: integer
 *                     created_at:
 *                       type: string
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 購物車為空或庫存不足或收件資訊缺失
 */
router.post('/', (req, res) => {
  const { recipientName, recipientEmail, recipientAddress } = req.body;
  const userId = req.user.userId;

  if (!recipientName || !recipientEmail || !recipientAddress) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: '收件人姓名、Email 和地址為必填欄位'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(recipientEmail)) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: 'Email 格式不正確'
    });
  }

  // Get cart items with product info
  const cartItems = db.prepare(
    `SELECT ci.id, ci.product_id, ci.quantity,
            p.name as product_name, p.price as product_price, p.stock as product_stock
     FROM cart_items ci
     JOIN products p ON ci.product_id = p.id
     WHERE ci.user_id = ?`
  ).all(userId);

  if (cartItems.length === 0) {
    return res.status(400).json({
      data: null,
      error: 'CART_EMPTY',
      message: '購物車為空'
    });
  }

  // Check stock
  const insufficientItems = cartItems.filter(item => item.quantity > item.product_stock);
  if (insufficientItems.length > 0) {
    const names = insufficientItems.map(i => i.product_name).join(', ');
    return res.status(400).json({
      data: null,
      error: 'STOCK_INSUFFICIENT',
      message: `以下商品庫存不足：${names}`
    });
  }

  // Calculate total
  const totalAmount = cartItems.reduce(
    (sum, item) => sum + item.product_price * item.quantity, 0
  );

  const orderId = uuidv4();
  const orderNo = generateOrderNo();

  // Transaction: create order, order items, deduct stock, clear cart
  const createOrder = db.transaction(() => {
    db.prepare(
      `INSERT INTO orders (id, order_no, user_id, recipient_name, recipient_email, recipient_address, total_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(orderId, orderNo, userId, recipientName, recipientEmail, recipientAddress, totalAmount);

    const insertItem = db.prepare(
      `INSERT INTO order_items (id, order_id, product_id, product_name, product_price, quantity)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const updateStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

    for (const item of cartItems) {
      insertItem.run(uuidv4(), orderId, item.product_id, item.product_name, item.product_price, item.quantity);
      updateStock.run(item.quantity, item.product_id);
    }

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
  });

  createOrder();

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const orderItems = db.prepare(
    'SELECT product_name, product_price, quantity FROM order_items WHERE order_id = ?'
  ).all(orderId);

  res.status(201).json({
    data: {
      id: order.id,
      order_no: order.order_no,
      total_amount: order.total_amount,
      status: order.status,
      items: orderItems,
      created_at: order.created_at
    },
    error: null,
    message: '訂單建立成功'
  });
});

/**
 * @openapi
 * /api/orders:
 *   get:
 *     summary: 自己的訂單列表
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     orders:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           order_no:
 *                             type: string
 *                           total_amount:
 *                             type: integer
 *                           status:
 *                             type: string
 *                           created_at:
 *                             type: string
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 */
router.get('/', (req, res) => {
  const orders = db.prepare(
    'SELECT id, order_no, total_amount, status, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC'
  ).all(req.user.userId);

  res.json({
    data: { orders },
    error: null,
    message: '成功'
  });
});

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
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     order_no:
 *                       type: string
 *                     recipient_name:
 *                       type: string
 *                     recipient_email:
 *                       type: string
 *                     recipient_address:
 *                       type: string
 *                     total_amount:
 *                       type: integer
 *                     status:
 *                       type: string
 *                     created_at:
 *                       type: string
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           product_id:
 *                             type: string
 *                           product_name:
 *                             type: string
 *                           product_price:
 *                             type: integer
 *                           quantity:
 *                             type: integer
 *                     ecpay_payment:
 *                       $ref: '#/components/schemas/EcpayPayment'
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       404:
 *         description: 訂單不存在
 */
router.get('/:id', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.user.userId);

  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  // 最新一筆綠界付款（含 ATM／超商繳費資訊），只讀本機資料庫，不呼叫綠界
  const latestPayment = getLatestPayment(order.id);

  res.json({
    data: { ...order, items, ecpay_payment: latestPayment ? formatPayment(latestPayment) : null },
    error: null,
    message: '成功'
  });
});

/**
 * @openapi
 * /api/orders/{id}/pay:
 *   patch:
 *     summary: 模擬付款（更新訂單付款狀態）
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [success, fail]
 *     responses:
 *       200:
 *         description: 付款狀態更新成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     order_no:
 *                       type: string
 *                     total_amount:
 *                       type: integer
 *                     status:
 *                       type: string
 *                     created_at:
 *                       type: string
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           product_name:
 *                             type: string
 *                           product_price:
 *                             type: integer
 *                           quantity:
 *                             type: integer
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: action 無效或訂單狀態不是 pending
 *       404:
 *         description: 訂單不存在
 */
router.patch('/:id/pay', (req, res) => {
  const { action } = req.body;
  const userId = req.user.userId;

  const actionMap = { success: 'paid', fail: 'failed' };
  if (!action || !actionMap[action]) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: 'action 必須為 success 或 fail'
    });
  }

  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, userId);
  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }

  if (order.status !== 'pending') {
    return res.status(400).json({
      data: null,
      error: 'INVALID_STATUS',
      message: '訂單狀態不是 pending，無法付款'
    });
  }

  const newStatus = actionMap[action];
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(newStatus, order.id);

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.json({
    data: { ...updated, items },
    error: null,
    message: action === 'success' ? '付款成功' : '付款失敗'
  });
});

// ───────────────────────── 綠界 AIO 付款 ─────────────────────────

/**
 * @openapi
 * components:
 *   schemas:
 *     EcpayPayment:
 *       type: object
 *       nullable: true
 *       description: 最新一筆綠界付款紀錄（沒有則為 null）
 *       properties:
 *         merchant_trade_no:
 *           type: string
 *         trade_status:
 *           type: string
 *           nullable: true
 *           description: QueryTradeInfo 的 TradeStatus（null=尚未查詢、0=未付款、1=已付款、其他=錯誤碼）
 *         trade_no:
 *           type: string
 *           nullable: true
 *         payment_type:
 *           type: string
 *           nullable: true
 *         payment_date:
 *           type: string
 *           nullable: true
 *         payment_info:
 *           type: object
 *           nullable: true
 *           description: ATM／超商代碼／條碼取號後的繳費資訊（由 QueryPaymentInfo 取得）
 *           properties:
 *             payment_type:
 *               type: string
 *             bank_code:
 *               type: string
 *               nullable: true
 *             v_account:
 *               type: string
 *               nullable: true
 *             payment_no:
 *               type: string
 *               nullable: true
 *             barcode_1:
 *               type: string
 *               nullable: true
 *             barcode_2:
 *               type: string
 *               nullable: true
 *             barcode_3:
 *               type: string
 *               nullable: true
 *             expire_date:
 *               type: string
 *               nullable: true
 */

// 同一筆付款紀錄在此秒數內重複查詢，直接回上次結果（避免綠界因查詢過快回 HTTP 403）
const QUERY_THROTTLE_MS = 5000;

const TRADE_STATUS_MESSAGES = {
  '1': '付款成功',
  '0': '尚未完成付款，可稍後再查詢或重新付款',
  '10200095': '交易未成立，可重新付款',
  '10200047': '查無此筆綠界交易，可重新付款'
};

function tradeStatusMessage(status, paymentInfo) {
  if (status === null || status === undefined) return '尚未查詢付款結果';
  if (status === '0' && paymentInfo) {
    const deadline = paymentInfo.expire_date ? `請於 ${paymentInfo.expire_date} 前完成繳費` : '請於期限內完成繳費';
    return `已取號，${deadline}，繳費後再按「查詢付款結果」`;
  }
  return TRADE_STATUS_MESSAGES[status] || `付款未完成（綠界狀態碼 ${status}），可重新付款`;
}

function getPaymentInfo(paymentId) {
  const info = db.prepare('SELECT * FROM ecpay_payment_info WHERE payment_id = ?').get(paymentId);
  if (!info) return null;
  return {
    payment_type: info.payment_type,
    bank_code: info.bank_code,
    v_account: info.v_account,
    payment_no: info.payment_no,
    barcode_1: info.barcode_1,
    barcode_2: info.barcode_2,
    barcode_3: info.barcode_3,
    expire_date: info.expire_date
  };
}

function getLatestPayment(orderId) {
  return db.prepare(
    'SELECT * FROM ecpay_payments WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
  ).get(orderId);
}

function formatPayment(payment) {
  return {
    merchant_trade_no: payment.merchant_trade_no,
    trade_status: payment.trade_status,
    trade_no: payment.trade_no,
    payment_type: payment.payment_type,
    payment_date: payment.payment_date,
    payment_info: getPaymentInfo(payment.id)
  };
}

/**
 * ATM／超商代碼／條碼已取號未繳費時，主動呼叫 QueryPaymentInfo 取得繳費資訊並存檔。
 * 本機收不到綠界的 PaymentInfoURL 通知，因此改為主動查詢。
 * 失敗（含 CheckMacValue 不符）不影響付款查詢結果，只是不更新繳費資訊。
 */
async function refreshPaymentInfo(payment) {
  let info;
  try {
    info = await ecpay.queryPaymentInfo(payment.merchant_trade_no);
  } catch (err) {
    console.warn(`[ECPay] QueryPaymentInfo 失敗（${payment.merchant_trade_no}）：${err.message}`);
    return;
  }
  if (!ecpay.isPaymentInfoSuccess(info)) return;

  db.prepare(
    `INSERT INTO ecpay_payment_info
       (payment_id, payment_type, bank_code, v_account, payment_no, barcode_1, barcode_2, barcode_3, expire_date, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(payment_id) DO UPDATE SET
       payment_type = excluded.payment_type, bank_code = excluded.bank_code, v_account = excluded.v_account,
       payment_no = excluded.payment_no, barcode_1 = excluded.barcode_1, barcode_2 = excluded.barcode_2,
       barcode_3 = excluded.barcode_3, expire_date = excluded.expire_date, updated_at = excluded.updated_at`
  ).run(
    payment.id,
    info.PaymentType || null,
    info.BankCode || null,
    info.vAccount || null,
    info.PaymentNo || null,
    info.Barcode1 || null,
    info.Barcode2 || null,
    info.Barcode3 || null,
    info.ExpireDate || null
  );
}

function ecpayErrorResponse(res, err) {
  if (err instanceof ecpay.EcpayError) {
    const status = err.code === 'ECPAY_CONFIG_ERROR' ? 500 : 502;
    return res.status(status).json({ data: null, error: err.code, message: err.message });
  }
  throw err;
}

/**
 * @openapi
 * /api/orders/{id}/ecpay/checkout:
 *   post:
 *     summary: 產生綠界 AIO 付款表單參數
 *     description: 每次呼叫都會建立一筆新的綠界付款紀錄（新的 MerchantTradeNo）。前端需以隱藏表單將 params 整頁 POST 到 action_url。僅開放信用卡付款。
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
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     action_url:
 *                       type: string
 *                     merchant_trade_no:
 *                       type: string
 *                     params:
 *                       type: object
 *                       additionalProperties: true
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 訂單狀態不是 pending
 *       404:
 *         description: 訂單不存在
 *       500:
 *         description: 綠界設定不完整（ECPAY_CONFIG_ERROR）
 */
router.post('/:id/ecpay/checkout', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.user.userId);
  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }
  if (order.status !== 'pending') {
    return res.status(400).json({
      data: null,
      error: 'INVALID_STATUS',
      message: '訂單狀態不是 pending，無法付款'
    });
  }

  const items = db.prepare('SELECT product_name, quantity FROM order_items WHERE order_id = ?').all(order.id);
  const merchantTradeNo = ecpay.generateMerchantTradeNo();

  let checkout;
  try {
    checkout = ecpay.buildCheckoutParams(order, items, merchantTradeNo);
  } catch (err) {
    return ecpayErrorResponse(res, err);
  }

  db.prepare(
    `INSERT INTO ecpay_payments (id, order_id, merchant_trade_no, total_amount)
     VALUES (?, ?, ?, ?)`
  ).run(uuidv4(), order.id, merchantTradeNo, order.total_amount);

  res.json({
    data: {
      action_url: checkout.action_url,
      merchant_trade_no: merchantTradeNo,
      params: checkout.params
    },
    error: null,
    message: '成功'
  });
});

/**
 * @openapi
 * /api/orders/{id}/ecpay/query:
 *   post:
 *     summary: 主動向綠界查詢付款結果
 *     description: 以該訂單最新一筆綠界付款紀錄呼叫 QueryTradeInfo/V5，驗證 CheckMacValue 與金額後，TradeStatus=1 時將訂單更新為 paid；其他狀態訂單維持 pending。若為 ATM／超商代碼／條碼且已取號未繳費，另呼叫 QueryPaymentInfo 取得繳費資訊（失敗不影響查詢結果）。5 秒內重複查詢會直接回上次結果。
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
 *         description: 查詢完成（不代表已付款，請看 payment.trade_status 與 order.status）
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     order:
 *                       type: object
 *                     payment:
 *                       $ref: '#/components/schemas/EcpayPayment'
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 此訂單尚未建立綠界付款（NO_PAYMENT）
 *       404:
 *         description: 訂單不存在
 *       502:
 *         description: 綠界查詢失敗、CheckMacValue 驗證失敗或金額不符
 */
router.post('/:id/ecpay/query', async (req, res, next) => {
  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.user.userId);
    if (!order) {
      return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
    }

    const payment = getLatestPayment(order.id);
    if (!payment) {
      return res.status(400).json({ data: null, error: 'NO_PAYMENT', message: '此訂單尚未前往綠界付款' });
    }

    const respond = (latestPayment, message) => {
      const latestOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
      const formatted = formatPayment(latestPayment);
      res.json({
        data: { order: { ...latestOrder, items }, payment: formatted },
        error: null,
        message: message || tradeStatusMessage(formatted.trade_status, formatted.payment_info)
      });
    };

    // 訂單已不是 pending（已付款或模擬失敗），不再打綠界
    if (order.status !== 'pending') {
      return respond(payment, order.status === 'paid' ? '付款成功' : '訂單狀態不是 pending');
    }

    // 節流：短時間內重複查詢直接回上次結果
    if (payment.last_queried_at && Date.now() - new Date(payment.last_queried_at).getTime() < QUERY_THROTTLE_MS) {
      return respond(payment);
    }

    let result;
    try {
      result = await ecpay.queryTradeInfo(payment.merchant_trade_no);
    } catch (err) {
      return ecpayErrorResponse(res, err);
    }

    const tradeStatus = String(result.TradeStatus);
    if (tradeStatus === '1' && Number(result.TradeAmt) !== payment.total_amount) {
      return res.status(502).json({
        data: null,
        error: 'ECPAY_AMOUNT_MISMATCH',
        message: '綠界回傳的交易金額與訂單金額不符，未更新付款狀態'
      });
    }

    const applyResult = db.transaction(() => {
      db.prepare(
        `UPDATE ecpay_payments
         SET trade_status = ?, trade_no = ?, payment_type = ?, payment_date = ?,
             last_queried_at = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        tradeStatus,
        result.TradeNo || null,
        result.PaymentType || null,
        result.PaymentDate || null,
        new Date().toISOString(),
        payment.id
      );

      if (tradeStatus === '1') {
        // 只有 pending 才改為 paid，重複查詢不會重複處理
        db.prepare("UPDATE orders SET status = 'paid' WHERE id = ? AND status = 'pending'").run(order.id);
      }
    });
    applyResult();

    // ATM／超商已取號未繳費：補查繳費資訊（已付款後 QueryPaymentInfo 不再提供取號結果）
    if (tradeStatus === '0' && ecpay.isOfflinePaymentType(result.PaymentType)) {
      await refreshPaymentInfo(payment);
    }

    const updatedPayment = db.prepare('SELECT * FROM ecpay_payments WHERE id = ?').get(payment.id);
    respond(updatedPayment);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
