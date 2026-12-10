// 綠界公開測試帳號（必須在載入 app 之前設定；dotenv 不會覆寫已存在的環境變數）
process.env.ECPAY_MERCHANT_ID = '3002607';
process.env.ECPAY_HASH_KEY = 'pwFHCqoQZGmho4w6';
process.env.ECPAY_HASH_IV = 'EkRm7iFT261dpevs';
process.env.ECPAY_ENV = 'staging';
process.env.BASE_URL = 'http://localhost:3001';

const { app, request, registerUser, preserveProductStock } = require('./setup');
const ecpay = require('../src/services/ecpay');

const HASH_KEY = 'pwFHCqoQZGmho4w6';
const HASH_IV = 'EkRm7iFT261dpevs';

/**
 * 模擬綠界查詢 API（URL-encoded 字串 + CheckMacValue），依 URL 分流：
 * - QueryTradeInfo/V5：fields / tamper / status
 * - QueryPaymentInfo：paymentInfo = { fields, tamper, status }（未提供則回 HTTP 500）
 * MerchantTradeNo 取自實際送出的請求 body。
 */
function signedResponse(result, tamperField) {
  result.CheckMacValue = ecpay.generateCheckMacValue(result, HASH_KEY, HASH_IV);
  if (tamperField) Object.assign(result, tamperField);
  return new Response(new URLSearchParams(result).toString(), {
    status: 200,
    headers: { 'Content-Type': 'text/html' }
  });
}

function mockEcpayQuery({ fields = {}, tamper = false, status = 200, paymentInfo } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const sent = Object.fromEntries(new URLSearchParams(init.body));

    if (String(url).endsWith('/Cashier/QueryPaymentInfo')) {
      if (!paymentInfo) return new Response('error', { status: 500 });
      if (paymentInfo.status && paymentInfo.status !== 200) return new Response('error', { status: paymentInfo.status });
      return signedResponse({
        MerchantID: '3002607',
        MerchantTradeNo: sent.MerchantTradeNo,
        StoreID: '',
        RtnCode: '2',
        RtnMsg: 'Get VirtualAccount Succeeded',
        TradeNo: '2412101500005678',
        TradeAmt: '0',
        PaymentType: 'ATM_TAISHIN',
        TradeDate: '2026/12/10 14:59:00',
        CustomField1: '',
        CustomField2: '',
        CustomField3: '',
        CustomField4: '',
        ...paymentInfo.fields
      }, paymentInfo.tamper ? { vAccount: '9999999999999999' } : null);
    }

    if (status !== 200) return new Response('Forbidden', { status });
    return signedResponse({
      MerchantID: '3002607',
      MerchantTradeNo: sent.MerchantTradeNo,
      StoreID: '',
      TradeNo: '2412101500001234',
      TradeAmt: '0',
      PaymentDate: '2026/12/10 15:00:00',
      PaymentType: 'Credit_CreditCard',
      HandlingCharge: '0',
      PaymentTypeChargeFee: '0',
      TradeDate: '2026/12/10 14:59:00',
      TradeStatus: '0',
      ItemName: 'test',
      CustomField1: '',
      CustomField2: '',
      CustomField3: '',
      CustomField4: '',
      ...fields
    }, tamper ? { TradeStatus: '1' } : null);
  });
}

describe('ECPay service', () => {
  it('CheckMacValue 符合官方 AIO 測試向量', () => {
    const params = {
      MerchantID: '3002607',
      MerchantTradeNo: 'Test1234567890',
      MerchantTradeDate: '2025/01/01 12:00:00',
      PaymentType: 'aio',
      TotalAmount: '100',
      TradeDesc: '測試',
      ItemName: '測試商品',
      ReturnURL: 'https://example.com/notify',
      ChoosePayment: 'ALL',
      EncryptType: '1'
    };
    expect(ecpay.generateCheckMacValue(params, HASH_KEY, HASH_IV))
      .toBe('291CBA324D31FB5A4BBBFDF2CFE5D32598524753AFD4959C3BF590C5B2F57FB2');
  });

  it('verifyCheckMacValue 能偵測竄改', () => {
    const params = { MerchantID: '3002607', TradeStatus: '0' };
    params.CheckMacValue = ecpay.generateCheckMacValue(params, HASH_KEY, HASH_IV);
    expect(ecpay.verifyCheckMacValue(params, HASH_KEY, HASH_IV)).toBe(true);
    expect(ecpay.verifyCheckMacValue({ ...params, TradeStatus: '1' }, HASH_KEY, HASH_IV)).toBe(false);
    expect(ecpay.verifyCheckMacValue({ ...params, CheckMacValue: 'ABC' }, HASH_KEY, HASH_IV)).toBe(false);
  });

  it('MerchantTradeNo 為 20 碼英數且不重複', () => {
    const a = ecpay.generateMerchantTradeNo();
    const b = ecpay.generateMerchantTradeNo();
    expect(a).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(a).not.toBe(b);
  });

  it('ItemName 移除特殊字元並限制長度', () => {
    const name = ecpay.buildItemName([
      { product_name: '粉色<玫瑰>#花束', quantity: 2 },
      { product_name: '多肉', quantity: 1 }
    ]);
    expect(name).toBe('粉色玫瑰花束 x 2#多肉 x 1');
    const long = ecpay.buildItemName([{ product_name: '花'.repeat(300), quantity: 1 }]);
    expect(Array.from(long).length).toBeLessThanOrEqual(200);
  });
});

describe('ECPay API', () => {
  preserveProductStock();

  let token;
  let productId;

  async function createOrder() {
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId, quantity: 1 });
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        recipientName: '綠界測試',
        recipientEmail: 'ecpay@example.com',
        recipientAddress: '台北市測試路 1 號'
      });
    return res.body.data;
  }

  function checkout(orderId) {
    return request(app)
      .post(`/api/orders/${orderId}/ecpay/checkout`)
      .set('Authorization', `Bearer ${token}`);
  }

  function query(orderId) {
    return request(app)
      .post(`/api/orders/${orderId}/ecpay/query`)
      .set('Authorization', `Bearer ${token}`);
  }

  beforeAll(async () => {
    ({ token } = await registerUser());
    const prodRes = await request(app).get('/api/products');
    productId = prodRes.body.data.products[0].id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checkout 回傳綠界表單參數且 CheckMacValue 正確', async () => {
    const order = await createOrder();
    const res = await checkout(order.id);

    expect(res.status).toBe(200);
    expect(res.body.error).toBeNull();
    const { action_url, params, merchant_trade_no } = res.body.data;
    expect(action_url).toBe('https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5');
    expect(params.MerchantTradeNo).toBe(merchant_trade_no);
    expect(params.ChoosePayment).toBe('ALL');
    expect(params.ClientRedirectURL).toBe('http://localhost:3001/ecpay/result');
    expect(params.PaymentType).toBe('aio');
    expect(params.EncryptType).toBe(1);
    expect(params.TotalAmount).toBe(order.total_amount);
    expect(params.MerchantTradeDate).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(params.OrderResultURL).toBe('http://localhost:3001/ecpay/result');
    expect(ecpay.verifyCheckMacValue(params, HASH_KEY, HASH_IV)).toBe(true);
  });

  it('checkout 未登入回 401', async () => {
    const order = await createOrder();
    const res = await request(app).post(`/api/orders/${order.id}/ecpay/checkout`);
    expect(res.status).toBe(401);
  });

  it('checkout 不存在的訂單回 404', async () => {
    const res = await checkout('not-exist');
    expect(res.status).toBe(404);
  });

  it('query 尚未前往綠界回 400 NO_PAYMENT', async () => {
    const order = await createOrder();
    const res = await query(order.id);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('NO_PAYMENT');
  });

  it('query 查到未付款（TradeStatus=0）訂單維持 pending，且 5 秒內不重複呼叫綠界', async () => {
    const order = await createOrder();
    await checkout(order.id);
    const fetchSpy = mockEcpayQuery({ fields: { TradeStatus: '0', TradeAmt: String(order.total_amount) } });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('pending');
    expect(res.body.data.payment.trade_status).toBe('0');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const sent = Object.fromEntries(new URLSearchParams(fetchSpy.mock.calls[0][1].body));
    expect(fetchSpy.mock.calls[0][0]).toBe('https://payment-stage.ecpay.com.tw/Cashier/QueryTradeInfo/V5');
    expect(ecpay.verifyCheckMacValue(sent, HASH_KEY, HASH_IV)).toBe(true);
    expect(Number(sent.TimeStamp)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));

    const again = await query(order.id);
    expect(again.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('query CheckMacValue 被竄改回 502 且訂單不變', async () => {
    const order = await createOrder();
    await checkout(order.id);
    mockEcpayQuery({ fields: { TradeAmt: String(order.total_amount) }, tamper: true });

    const res = await query(order.id);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('ECPAY_CHECKMAC_INVALID');

    const detail = await request(app).get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${token}`);
    expect(detail.body.data.status).toBe('pending');
  });

  it('query 金額不符回 502 且不改為 paid', async () => {
    const order = await createOrder();
    await checkout(order.id);
    mockEcpayQuery({ fields: { TradeStatus: '1', TradeAmt: String(order.total_amount + 1) } });

    const res = await query(order.id);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('ECPAY_AMOUNT_MISMATCH');

    const detail = await request(app).get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${token}`);
    expect(detail.body.data.status).toBe('pending');
  });

  it('query 綠界回 HTTP 403 時回 502 ECPAY_RATE_LIMITED', async () => {
    const order = await createOrder();
    await checkout(order.id);
    mockEcpayQuery({ status: 403 });

    const res = await query(order.id);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('ECPAY_RATE_LIMITED');
  });

  it('query 查到已付款（TradeStatus=1）訂單改為 paid，之後不能再 checkout', async () => {
    const order = await createOrder();
    await checkout(order.id); // 第一次放棄付款
    await checkout(order.id); // 重新付款（新的 MerchantTradeNo）
    mockEcpayQuery({ fields: { TradeStatus: '1', TradeAmt: String(order.total_amount) } });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('paid');
    expect(res.body.data.payment.trade_status).toBe('1');
    expect(res.body.data.payment.payment_type).toBe('Credit_CreditCard');
    expect(res.body.message).toBe('付款成功');

    const again = await checkout(order.id);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('INVALID_STATUS');
  });

  it('ATM 已取號未繳費：查詢回傳繳費資訊、訂單維持 pending，訂單詳情也帶出', async () => {
    const order = await createOrder();
    await checkout(order.id);
    const fetchSpy = mockEcpayQuery({
      fields: { TradeStatus: '0', PaymentType: 'ATM_TAISHIN', TradeAmt: String(order.total_amount) },
      paymentInfo: {
        fields: {
          RtnCode: '2',
          PaymentType: 'ATM_TAISHIN',
          TradeAmt: String(order.total_amount),
          BankCode: '812',
          vAccount: '9103522175887271',
          ExpireDate: '2026/12/13'
        }
      }
    });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('pending');
    expect(res.body.data.payment.trade_status).toBe('0');
    expect(res.body.data.payment.payment_info).toMatchObject({
      payment_type: 'ATM_TAISHIN',
      bank_code: '812',
      v_account: '9103522175887271',
      expire_date: '2026/12/13',
      payment_no: null
    });
    expect(res.body.message).toContain('已取號');
    expect(res.body.message).toContain('2026/12/13');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toBe('https://payment-stage.ecpay.com.tw/Cashier/QueryPaymentInfo');
    const sent = Object.fromEntries(new URLSearchParams(fetchSpy.mock.calls[1][1].body));
    expect(ecpay.verifyCheckMacValue(sent, HASH_KEY, HASH_IV)).toBe(true);

    const detail = await request(app).get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${token}`);
    expect(detail.body.data.ecpay_payment.payment_info.v_account).toBe('9103522175887271');
  });

  it('超商代碼已取號（RtnCode=10100073）回傳繳費代碼', async () => {
    const order = await createOrder();
    await checkout(order.id);
    mockEcpayQuery({
      fields: { TradeStatus: '0', PaymentType: 'CVS_CVS', TradeAmt: String(order.total_amount) },
      paymentInfo: {
        fields: {
          RtnCode: '10100073',
          PaymentType: 'CVS_CVS',
          PaymentNo: 'LLL22251222',
          ExpireDate: '2026/12/17 15:00:00'
        }
      }
    });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('pending');
    expect(res.body.data.payment.payment_info).toMatchObject({
      payment_no: 'LLL22251222',
      expire_date: '2026/12/17 15:00:00',
      v_account: null
    });
  });

  it('信用卡未付款不會呼叫 QueryPaymentInfo', async () => {
    const order = await createOrder();
    await checkout(order.id);
    const fetchSpy = mockEcpayQuery({ fields: { TradeStatus: '0', PaymentType: 'Credit_CreditCard' } });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.payment.payment_info).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('QueryPaymentInfo 回應被竄改時查詢仍成功，但不存繳費資訊', async () => {
    const order = await createOrder();
    await checkout(order.id);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockEcpayQuery({
      fields: { TradeStatus: '0', PaymentType: 'ATM_TAISHIN' },
      paymentInfo: {
        fields: { RtnCode: '2', BankCode: '812', vAccount: '9103522175887271', ExpireDate: '2026/12/13' },
        tamper: true
      }
    });

    const res = await query(order.id);
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('pending');
    expect(res.body.data.payment.payment_info).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('ATM 取號後繳費完成，再查詢改為 paid', async () => {
    const order = await createOrder();
    await checkout(order.id);
    mockEcpayQuery({
      fields: { TradeStatus: '0', PaymentType: 'ATM_TAISHIN' },
      paymentInfo: { fields: { RtnCode: '2', BankCode: '812', vAccount: '9103522175887271', ExpireDate: '2026/12/13' } }
    });
    const first = await query(order.id);
    expect(first.body.data.payment.payment_info.v_account).toBe('9103522175887271');

    // 跳過 5 秒節流：把上次查詢時間往前調
    const db = require('../src/database');
    db.prepare('UPDATE ecpay_payments SET last_queried_at = ? WHERE merchant_trade_no = ?')
      .run('2000-01-01T00:00:00.000Z', first.body.data.payment.merchant_trade_no);

    vi.restoreAllMocks();
    mockEcpayQuery({ fields: { TradeStatus: '1', PaymentType: 'ATM_TAISHIN', TradeAmt: String(order.total_amount) } });
    const second = await query(order.id);
    expect(second.status).toBe(200);
    expect(second.body.data.order.status).toBe('paid');
    expect(second.body.message).toBe('付款成功');
  });

  it('POST /ecpay/result 依 MerchantTradeNo 導回訂單頁', async () => {
    const order = await createOrder();
    const co = await checkout(order.id);

    const res = await request(app)
      .post('/ecpay/result')
      .type('form')
      .send({ MerchantTradeNo: co.body.data.merchant_trade_no, RtnCode: '1' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/orders/${order.id}?payment=return`);

    const detail = await request(app).get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${token}`);
    expect(detail.body.data.status).toBe('pending');
  });

  it('POST /ecpay/result 查無交易時導回 /orders', async () => {
    const res = await request(app).post('/ecpay/result').type('form').send({ MerchantTradeNo: 'UNKNOWN123' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/orders');
  });

  it('POST /ecpay/notify 驗證成功回 1|OK，失敗回 0|CheckMacValue Error', async () => {
    const body = { MerchantID: '3002607', MerchantTradeNo: 'FLTEST', RtnCode: '1', TradeAmt: '100' };
    body.CheckMacValue = ecpay.generateCheckMacValue(body, HASH_KEY, HASH_IV);

    const ok = await request(app).post('/ecpay/notify').type('form').send(body);
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('1|OK');

    const bad = await request(app).post('/ecpay/notify').type('form').send({ ...body, TradeAmt: '1' });
    expect(bad.status).toBe(200);
    expect(bad.text).toBe('0|CheckMacValue Error');
  });
});
