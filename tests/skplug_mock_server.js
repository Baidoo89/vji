const express = require('express');
const bodyParser = require('body-parser');
const app = express();
app.use(bodyParser.json());

// Simple in-memory store
let callbackUrl = null;
let orders = [];

app.get('/bundles/', (req, res) => {
  return res.json({ success: true, bundles: [
    { id: 'b1', label: 'MTN 1GB', network: 'MTN', gb_size: 1, cost_price: 50 },
    { id: 'b2', label: 'Airtel 2GB', network: 'AIRTEL', gb_size: 2, cost_price: 90 },
  ]});
});

app.post('/order/', (req, res) => {
  const { recipient, network, gb_size } = req.body || {};
  const id = `ord_${Date.now()}`;
  const order = { id, recipient, network, gb_size, status: 'processing', createdAt: new Date() };
  orders.push(order);
  return res.json({ success: true, order_id: id, message: 'Order placed' });
});

app.get('/status/:id/', (req, res) => {
  const id = req.params.id;
  const order = orders.find(o => o.id === id);
  if (!order) return res.status(404).json({ success: false, error: 'Not found' });
  return res.json({ success: true, status: order.status });
});

app.get('/orders/', (req, res) => {
  return res.json({ success: true, orders, pagination: { page: 1, page_size: orders.length, total: orders.length } });
});

app.get('/callback/', (req, res) => {
  if (!callbackUrl) return res.json({ success: true, callback_url: null, callbackUrl: null });
  return res.json({ success: true, callback_url: callbackUrl, callbackUrl: callbackUrl });
});

app.post('/callback/', (req, res) => {
  const { callback_url } = req.body || req.query || {};
  callbackUrl = callback_url || req.body.callbackUrl || callback_url || null;
  return res.json({ success: true, callback_url: callbackUrl, callbackUrl: callbackUrl });
});

app.listen(4001, () => {
  console.log('SKPlug mock server listening on http://127.0.0.1:4001/');
});
