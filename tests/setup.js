const request = require('supertest');
const app = require('../app');

/**
 * Login with the seed admin account and return the JWT token.
 */
async function getAdminToken() {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@hexschool.com', password: '12345678' });
  return res.body.data.token;
}

/**
 * Register a new user and return { token, user }.
 */
async function registerUser(overrides = {}) {
  const email = overrides.email || `test-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email,
      password: overrides.password || 'password123',
      name: overrides.name || '測試使用者',
    });
  return { token: res.body.data.token, user: res.body.data.user };
}

/**
 * 測試共用開發資料庫，下單會扣商品庫存。在 describe 內呼叫此函式：
 * beforeAll 記下所有商品庫存，afterAll 改回原值，避免重複執行後庫存被扣光。
 * 必須放在該 describe 其他 beforeAll 之前（hook 依註冊順序執行）。
 */
function preserveProductStock() {
  const db = require('../src/database');
  let snapshot = [];

  beforeAll(() => {
    snapshot = db.prepare('SELECT id, stock FROM products').all();
  });

  afterAll(() => {
    const restore = db.prepare('UPDATE products SET stock = ? WHERE id = ?');
    db.transaction(() => {
      for (const p of snapshot) restore.run(p.stock, p.id);
    })();
  });
}

module.exports = { app, request, getAdminToken, registerUser, preserveProductStock };
