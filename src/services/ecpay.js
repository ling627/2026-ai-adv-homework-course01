/**
 * 綠界 ECPay AIO 全方位金流服務模組
 *
 * 本專案只在本機執行，收不到綠界的 Server Notify（ReturnURL），
 * 因此付款結果一律由本機主動呼叫 QueryTradeInfo/V5 查詢並驗證 CheckMacValue 後才更新訂單。
 *
 * 規格來源（web_fetch 2026-12-10）：
 * - 介接注意事項 https://developers.ecpay.com.tw/2858.md
 * - 產生訂單     https://developers.ecpay.com.tw/2862.md
 * - 查詢訂單     https://developers.ecpay.com.tw/2890.md
 * CheckMacValue 實作：.claude/skills/ecpay/guides/13-checkmacvalue.md（Node.js 段）
 */
const crypto = require('crypto');

const BASE_URLS = {
  staging: 'https://payment-stage.ecpay.com.tw',
  production: 'https://payment.ecpay.com.tw'
};

class EcpayError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'EcpayError';
    this.code = code;
  }
}

/**
 * 讀取綠界設定。金鑰只從環境變數讀取，不寫死在程式碼中。
 */
function getConfig() {
  const merchantId = process.env.ECPAY_MERCHANT_ID;
  const hashKey = process.env.ECPAY_HASH_KEY;
  const hashIv = process.env.ECPAY_HASH_IV;
  const env = process.env.ECPAY_ENV || 'staging';
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3001').replace(/\/+$/, '');

  if (!merchantId || !hashKey || !hashIv) {
    throw new EcpayError('ECPAY_CONFIG_ERROR', '綠界金流設定不完整（ECPAY_MERCHANT_ID / ECPAY_HASH_KEY / ECPAY_HASH_IV）');
  }
  if (!BASE_URLS[env]) {
    throw new EcpayError('ECPAY_CONFIG_ERROR', 'ECPAY_ENV 必須為 staging 或 production');
  }

  return { merchantId, hashKey, hashIv, ecpayBaseUrl: BASE_URLS[env], siteBaseUrl: baseUrl };
}

// ───────────────────────── CheckMacValue（CMV-SHA256） ─────────────────────────

/**
 * 綠界專用 URL encode（模擬 PHP urlencode → strtolower → .NET 字元還原）。
 * 注意：此函式只用於 CheckMacValue，不可與 AES 的 aesUrlEncode 混用。
 */
function ecpayUrlEncode(source) {
  let encoded = encodeURIComponent(source)
    .replace(/%20/g, '+')
    .replace(/~/g, '%7e')
    .replace(/'/g, '%27');
  encoded = encoded.toLowerCase();
  const replacements = {
    '%2d': '-', '%5f': '_', '%2e': '.', '%21': '!',
    '%2a': '*', '%28': '(', '%29': ')'
  };
  for (const [from, to] of Object.entries(replacements)) {
    encoded = encoded.split(from).join(to);
  }
  return encoded;
}

function generateCheckMacValue(params, hashKey, hashIv) {
  const filtered = Object.fromEntries(
    Object.entries(params).filter(([k]) => k !== 'CheckMacValue')
  );
  const sortedKeys = Object.keys(filtered)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const paramStr = sortedKeys.map((k) => `${k}=${filtered[k]}`).join('&');
  const raw = `HashKey=${hashKey}&${paramStr}&HashIV=${hashIv}`;
  return crypto
    .createHash('sha256')
    .update(ecpayUrlEncode(raw), 'utf8')
    .digest('hex')
    .toUpperCase();
}

/** timing-safe 比對 CheckMacValue */
function verifyCheckMacValue(params, hashKey, hashIv) {
  const received = Buffer.from(String(params.CheckMacValue || ''));
  const calculated = Buffer.from(generateCheckMacValue(params, hashKey, hashIv));
  if (received.length !== calculated.length) return false;
  return crypto.timingSafeEqual(received, calculated);
}

// ───────────────────────── 輔助函式 ─────────────────────────

/** 取得台灣時間（UTC+8）的各欄位，不受主機時區影響 */
function taipeiParts(date = new Date()) {
  const t = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    yyyy: String(t.getUTCFullYear()),
    MM: pad(t.getUTCMonth() + 1),
    dd: pad(t.getUTCDate()),
    HH: pad(t.getUTCHours()),
    mm: pad(t.getUTCMinutes()),
    ss: pad(t.getUTCSeconds())
  };
}

/** MerchantTradeDate 格式：yyyy/MM/dd HH:mm:ss（UTC+8） */
function formatTaipeiDate(date = new Date()) {
  const p = taipeiParts(date);
  return `${p.yyyy}/${p.MM}/${p.dd} ${p.HH}:${p.mm}:${p.ss}`;
}

/**
 * 產生 MerchantTradeNo：FL + yyMMddHHmmss（台灣時間）+ 6 碼英數 = 20 字元。
 * 綠界規定永久唯一、僅英數字、最長 20 字元。
 */
function generateMerchantTradeNo(date = new Date()) {
  const p = taipeiParts(date);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let random = '';
  for (const b of crypto.randomBytes(6)) random += chars[b % chars.length];
  return `FL${p.yyyy.slice(2)}${p.MM}${p.dd}${p.HH}${p.mm}${p.ss}${random}`;
}

/** 移除控制字元、HTML 角括號與 #（# 是 ItemName 的品項分隔符） */
function sanitizeText(text) {
  return String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[<>#]/g, '')
    .trim();
}

/**
 * ItemName：多項以 # 分隔。官方上限 400 字元，超過會被截斷造成 CheckMacValue 不符而掉單，
 * 因此主動截在 200 字元內（以字元為單位截斷，不會切壞 UTF-8）。
 */
function buildItemName(items) {
  const name = items
    .map((i) => `${sanitizeText(i.product_name)} x ${i.quantity}`)
    .join('#');
  const chars = Array.from(name);
  return chars.length > 200 ? chars.slice(0, 197).join('') + '...' : name;
}

// ───────────────────────── AIO 建立訂單 ─────────────────────────

/**
 * 產生送往 AioCheckOut/V5 的表單參數（含 CheckMacValue）。
 * 前端拿到後以隱藏 form 整頁 POST 到 action_url（不可用 iframe）。
 */
function buildCheckoutParams(order, items, merchantTradeNo) {
  const cfg = getConfig();
  const params = {
    MerchantID: cfg.merchantId,
    MerchantTradeNo: merchantTradeNo,
    MerchantTradeDate: formatTaipeiDate(),
    PaymentType: 'aio',
    TotalAmount: order.total_amount,
    TradeDesc: '花漾生活訂單',
    ItemName: buildItemName(items),
    // ReturnURL 為必填；本機收不到，只是佔位（實際結果以主動查詢為準）
    ReturnURL: `${cfg.siteBaseUrl}/ecpay/notify`,
    // OrderResultURL 由消費者瀏覽器 POST 回來，只用來導回訂單頁
    OrderResultURL: `${cfg.siteBaseUrl}/ecpay/result`,
    // 「返回商店」按鈕（OrderResultURL 存在時以其為準，作為備援）
    ClientBackURL: `${cfg.siteBaseUrl}/orders/${order.id}?payment=return`,
    // ATM／超商代碼／條碼取號完成後，由瀏覽器 POST 取號結果並導回（OrderResultURL 不支援非即時交易）。
    // 官方註明不可作為付款結果，因此同樣只用來導回訂單頁，繳費資訊改由 QueryPaymentInfo 主動查詢。
    // Source: web_fetch https://developers.ecpay.com.tw/2872.md、2874.md 2026-12-10
    ClientRedirectURL: `${cfg.siteBaseUrl}/ecpay/result`,
    // 全部付款方式（信用卡、ATM、超商代碼、條碼、數位支付等），ATM 期限預設 3 天、超商預設 7 天
    ChoosePayment: 'ALL',
    EncryptType: 1
  };
  params.CheckMacValue = generateCheckMacValue(params, cfg.hashKey, cfg.hashIv);

  return {
    action_url: `${cfg.ecpayBaseUrl}/Cashier/AioCheckOut/V5`,
    params
  };
}

// ───────────────────────── AIO 查詢 API ─────────────────────────

/**
 * 以 MerchantID + MerchantTradeNo + TimeStamp 呼叫綠界查詢類 API，並驗證回應。
 * - TimeStamp 為 Unix 秒，綠界驗證區間 3 分鐘，因此每次呼叫重新產生。
 * - 查詢過快會收到 HTTP 403，需等 30 分鐘。
 * - 回應為 URL-encoded 字串，必須驗證 CheckMacValue、MerchantID 與 MerchantTradeNo。
 */
async function postQueryWithCmv(path, merchantTradeNo) {
  const cfg = getConfig();
  const params = {
    MerchantID: cfg.merchantId,
    MerchantTradeNo: merchantTradeNo,
    TimeStamp: Math.floor(Date.now() / 1000)
  };
  params.CheckMacValue = generateCheckMacValue(params, cfg.hashKey, cfg.hashIv);

  let res;
  try {
    res = await fetch(`${cfg.ecpayBaseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(10000)
    });
  } catch (err) {
    throw new EcpayError('ECPAY_NETWORK_ERROR', `無法連線到綠界：${err.message}`);
  }

  if (res.status === 403) {
    throw new EcpayError('ECPAY_RATE_LIMITED', '查詢過於頻繁，綠界暫時拒絕請求（約 30 分鐘後恢復）');
  }
  if (!res.ok) {
    throw new EcpayError('ECPAY_HTTP_ERROR', `綠界回應 HTTP ${res.status}`);
  }

  const text = (await res.text()).trim();
  const result = Object.fromEntries(new URLSearchParams(text));

  if (!result.CheckMacValue || !verifyCheckMacValue(result, cfg.hashKey, cfg.hashIv)) {
    throw new EcpayError('ECPAY_CHECKMAC_INVALID', '綠界查詢回應的 CheckMacValue 驗證失敗');
  }
  if (result.MerchantID !== cfg.merchantId || result.MerchantTradeNo !== merchantTradeNo) {
    throw new EcpayError('ECPAY_RESPONSE_MISMATCH', '綠界查詢回應的特店或交易編號不符');
  }

  return result;
}

/**
 * 查詢訂單（QueryTradeInfo/V5）。TradeStatus '1' 代表已付款、'0' 代表未付款（含 ATM／超商已取號未繳費）。
 * Source: web_fetch https://developers.ecpay.com.tw/2890.md 2026-12-10
 */
function queryTradeInfo(merchantTradeNo) {
  return postQueryWithCmv('/Cashier/QueryTradeInfo/V5', merchantTradeNo);
}

/**
 * 查詢 ATM／超商代碼／條碼取號結果（QueryPaymentInfo）。
 * 取號成功：ATM RtnCode='2'；CVS／BARCODE RtnCode='10100073'（不是錯誤）。
 * 回傳欄位：ATM → BankCode、vAccount、ExpireDate；CVS → PaymentNo、ExpireDate；BARCODE → Barcode1~3、ExpireDate。
 * ⚠ 訂單已付款後此 API 不提供取號結果，應改用 QueryTradeInfo。
 * Source: web_fetch https://developers.ecpay.com.tw/5615.md、2881.md 2026-12-10
 */
function queryPaymentInfo(merchantTradeNo) {
  return postQueryWithCmv('/Cashier/QueryPaymentInfo', merchantTradeNo);
}

/** 是否為 ATM／超商代碼／條碼等「先取號、後繳費」的離線付款方式（依綠界回傳的 PaymentType） */
function isOfflinePaymentType(paymentType) {
  return /^(ATM|CVS|BARCODE)_/.test(String(paymentType || ''));
}

/** 取號成功的 RtnCode（ATM=2；CVS／BARCODE=10100073） */
function isPaymentInfoSuccess(result) {
  const code = String(result.RtnCode);
  return code === '2' || code === '10100073';
}

module.exports = {
  EcpayError,
  getConfig,
  ecpayUrlEncode,
  generateCheckMacValue,
  verifyCheckMacValue,
  formatTaipeiDate,
  generateMerchantTradeNo,
  buildItemName,
  buildCheckoutParams,
  queryTradeInfo,
  queryPaymentInfo,
  isOfflinePaymentType,
  isPaymentInfoSuccess
};
