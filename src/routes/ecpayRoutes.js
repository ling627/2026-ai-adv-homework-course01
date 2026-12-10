/**
 * 綠界回傳端點（不需 JWT：由消費者瀏覽器或綠界主機直接 POST）
 *
 * 本專案只在本機執行，付款結果「一律」以 POST /api/orders/:id/ecpay/query 主動查詢為準，
 * 這裡收到的內容都不會用來改變訂單狀態。
 */
const express = require('express');
const db = require('../database');
const ecpay = require('../services/ecpay');

const router = express.Router();

/**
 * @openapi
 * /ecpay/result:
 *   post:
 *     summary: 綠界 OrderResultURL／ClientRedirectURL（瀏覽器導回）
 *     description: 信用卡等即時付款完成（OrderResultURL）或 ATM／超商取號完成（ClientRedirectURL）後，瀏覽器會 POST 到此。只讀取 MerchantTradeNo 找到訂單後 302 導向 /orders/{id}?payment=return，由訂單頁主動查詢付款結果與繳費資訊。不採信 body 中的付款或取號結果（官方亦註明 ClientRedirectURL 不可作為付款結果）。
 *     tags: [ECPay]
 *     requestBody:
 *       content:
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             properties:
 *               MerchantTradeNo:
 *                 type: string
 *     responses:
 *       302:
 *         description: 導向訂單詳情頁（找不到時導向 /orders）
 */
router.post('/result', (req, res) => {
  const merchantTradeNo = String((req.body && req.body.MerchantTradeNo) || '');

  if (/^[A-Za-z0-9]{1,20}$/.test(merchantTradeNo)) {
    const payment = db.prepare(
      'SELECT order_id FROM ecpay_payments WHERE merchant_trade_no = ?'
    ).get(merchantTradeNo);
    if (payment) {
      return res.redirect(302, `/orders/${encodeURIComponent(payment.order_id)}?payment=return`);
    }
  }

  res.redirect(302, '/orders');
});

/**
 * @openapi
 * /ecpay/notify:
 *   post:
 *     summary: 綠界 ReturnURL（Server 端付款通知，佔位用）
 *     description: AioCheckOut 必填參數。本機環境綠界無法連入，僅驗證 CheckMacValue 並回應純文字 1|OK，不更新訂單狀態。
 *     tags: [ECPay]
 *     responses:
 *       200:
 *         description: 純文字 `1|OK`（驗證成功）或 `0|CheckMacValue Error`
 */
router.post('/notify', (req, res) => {
  let valid = false;
  try {
    const cfg = ecpay.getConfig();
    valid = ecpay.verifyCheckMacValue(req.body || {}, cfg.hashKey, cfg.hashIv);
  } catch (err) {
    valid = false;
  }

  res.status(200).type('text/plain').send(valid ? '1|OK' : '0|CheckMacValue Error');
});

module.exports = router;
