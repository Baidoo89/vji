const axios = require('axios');
const http = require('http');
const https = require('https');

const API_BASE = process.env.API_BASE || 'http://127.0.0.1:5000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@example.com';
const ADMIN_PASS = process.env.ADMIN_PASS || 'Password123!';
const timeout = 15000;
const request = axios.create({
  timeout,
  httpAgent: new http.Agent({ keepAlive: false }),
  httpsAgent: new https.Agent({ keepAlive: false }),
  headers: { Connection: 'close' },
});

async function login() {
  const url = `${API_BASE}/api/auth/login`;
  const resp = await request.post(url, { email: ADMIN_EMAIL, password: ADMIN_PASS });
  if (!resp.data || !resp.data.token) throw new Error('Login did not return token');
  return resp.data.token;
}

describe('SKPlug integration (strict)', () => {
  let token;

  beforeAll(async () => {
    token = await login();
  });

  test('admin/public endpoints respond with 2xx', async () => {
    const checks = [
      ['get', '/api/skplug/networks'],
      ['get', '/api/skplug/callback'],
      ['get', '/api/skplug/offers'],
      ['get', '/api/skplug/stats'],
      ['get', '/api/skplug/webhook/logs'],
    ];

    for (const [method, path] of checks) {
      const url = `${API_BASE}${path}`;
      const opts = { headers: {} };
      if (token) opts.headers.Authorization = `Bearer ${token}`;
      const res = await request({ method, url, ...opts });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    }
  });

  test('register callback (admin) accepted', async () => {
    const callbackUrl = `${API_BASE}/api/skplug/webhook`;
    const res = await request.post(`${API_BASE}/api/skplug/callback`, { callbackUrl }, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
  });

  test('sync accepted (admin)', async () => {
    const res = await request.post(`${API_BASE}/api/skplug/sync`, null, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
  });

  test('public webhook accepts posts', async () => {
    const sample = { event: 'jest_test', payload: { ok: true } };
    const res = await request.post(`${API_BASE}/api/skplug/webhook`, sample);
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
    expect(res.data).toBeDefined();
  });
});
