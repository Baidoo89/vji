const axios = require('axios');

const API_BASE = process.env.API_BASE || 'http://127.0.0.1:5000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@example.com';
const ADMIN_PASS = process.env.ADMIN_PASS || 'Password123!';

const timeout = 8000;

async function login() {
  const url = `${API_BASE}/api/auth/login`;
  const resp = await axios.post(url, { email: ADMIN_EMAIL, password: ADMIN_PASS }, { timeout }).catch(e => { throw e; });
  if (!resp.data || !resp.data.token) throw new Error('Login did not return token');
  return resp.data.token;
}

async function req(method, path, token, data) {
  const url = `${API_BASE}${path}`;
  const opts = { timeout, headers: {} };
  if (token) opts.headers.Authorization = `Bearer ${token}`;
  if (data) opts.data = data;
  try {
    const res = await axios({ method, url, ...opts });
    return res;
  } catch (err) {
    if (err.response) throw new Error(`HTTP ${err.response.status} ${err.response.statusText} for ${method} ${path}: ${JSON.stringify(err.response.data)}`);
    throw err;
  }
}

async function main() {
  console.log('Running strict SKPlug integration tests against', API_BASE);
  try {
    const token = await login();
    console.log('  ✓ Login ok');

    // 1. Check public/admin-like skplug endpoints that should be mounted
    const checks = [
      ['get', '/api/skplug/networks'],
      ['get', '/api/skplug/callback'],
      ['get', '/api/skplug/offers'],
      ['get', '/api/skplug/stats'],
      ['get', '/api/skplug/webhook/logs'],
    ];

    for (const [method, path] of checks) {
      process.stdout.write(`  → ${method.toUpperCase()} ${path} ... `);
      const res = await req(method, path, token);
      if (res.status >= 200 && res.status < 300) {
        console.log('OK');
      } else {
        throw new Error(`${path} returned status ${res.status}`);
      }
    }

    // 2. Register a callback URL (should accept admin requests)
    process.stdout.write('  → POST /api/skplug/callback register ... ');
    const callbackUrl = `${API_BASE}/api/skplug/webhook`;
    const regRes = await req('post', '/api/skplug/callback', token, { callbackUrl });
    if (regRes.status >= 200 && regRes.status < 300) {
      console.log('OK');
    } else {
      throw new Error('Failed to register callback');
    }

    // 3. Trigger a sync (may call external provider). We treat 2xx as success; 4xx/5xx fail the strict test.
    process.stdout.write('  → POST /api/skplug/sync ... ');
    const syncRes = await req('post', '/api/skplug/sync', token).catch(e => { throw e; });
    if (syncRes.status >= 200 && syncRes.status < 300) {
      console.log('OK');
    } else {
      throw new Error('Sync returned non-2xx');
    }

    // 4. Post a webhook to ensure public webhook remains functional
    process.stdout.write('  → POST /api/skplug/webhook (public) ... ');
    const webhookRes = await axios.post(`${API_BASE}/api/skplug/webhook`, { event: 'strict_test', payload: { ok: true } }, { timeout }).catch(e => { throw e; });
    if (webhookRes.status >= 200 && webhookRes.status < 300 && webhookRes.data && webhookRes.data.received) {
      console.log('OK');
    } else {
      throw new Error('Webhook did not acknowledge');
    }

    console.log('\nStrict SKPlug integration tests PASSED');
    process.exit(0);
  } catch (err) {
    console.error('\nStrict SKPlug integration tests FAILED:', err.message || err);
    process.exit(2);
  }
}

main();
