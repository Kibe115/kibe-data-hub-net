require('dotenv').config();
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Config ----------
const PORT = process.env.PORT || 3000;
const PACKAGES = {
  data200: { id: 'data200', name: '200 GB Monthly', gb: 200, price: 500 },
  data50:  { id: 'data50',  name: '50 GB Monthly',  gb: 50,  price: 150 },
};
const MPESA_BASE = process.env.MPESA_ENV === 'production'
  ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
const MPESA_READY = !!(process.env.MPESA_CONSUMER_KEY && process.env.MPESA_CONSUMER_SECRET &&
                       process.env.MPESA_PASSKEY && process.env.MPESA_CALLBACK_URL);

// ---------- Tiny JSON-file order store ----------
const DB_FILE = path.join(__dirname, 'orders.json');
let orders = {};
try { orders = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { orders = {}; }
const save = () => fs.writeFile(DB_FILE, JSON.stringify(orders, null, 2), () => {});

// ---------- Helpers ----------
function normalizePhone(input) {
  const d = String(input || '').replace(/[\s+\-()]/g, '');
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1);
  if (/^254[17]\d{8}$/.test(d)) return d;
  if (/^[17]\d{8}$/.test(d)) return '254' + d;
  return null;
}
const timestamp = () => new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);

async function getToken() {
  const auth = Buffer.from(`${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`).toString('base64');
  const { data } = await axios.get(`${MPESA_BASE}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${auth}` } });
  return data.access_token;
}

async function stkPush({ phone, amount, orderId, desc }) {
  const token = await getToken();
  const ts = timestamp();
  const shortcode = process.env.MPESA_SHORTCODE;
  const password = Buffer.from(shortcode + process.env.MPESA_PASSKEY + ts).toString('base64');
  const { data } = await axios.post(`${MPESA_BASE}/mpesa/stkpush/v1/processrequest`, {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: ts,
    TransactionType: process.env.MPESA_TXN_TYPE || 'CustomerBuyGoodsOnline',
    Amount: amount,
    PartyA: phone,
    PartyB: process.env.MPESA_PARTY_B || shortcode,
    PhoneNumber: phone,
    CallBackURL: process.env.MPESA_CALLBACK_URL,
    AccountReference: 'KibeDataHub',
    TransactionDesc: desc.slice(0, 20),
  }, { headers: { Authorization: `Bearer ${token}` } });
  return data;
}

// ---------- API ----------
app.get('/api/packages', (req, res) => res.json(Object.values(PACKAGES)));

// Customer clicks a package -> we send an M-Pesa prompt to their phone
app.post('/api/pay', async (req, res) => {
  const pkg = PACKAGES[req.body.packageId];
  const phone = normalizePhone(req.body.phone);
  if (!pkg) return res.status(400).json({ error: 'Choose a valid package.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid Safaricom number, e.g. 0712345678.' });

  const orderId = crypto.randomBytes(6).toString('hex');
  const order = { orderId, packageId: pkg.id, packageName: pkg.name, amount: pkg.price,
                  phone, status: 'PENDING', createdAt: new Date().toISOString() };
  orders[orderId] = order; save();

  // Demo mode: no Daraja credentials yet -> simulate a successful payment
  if (!MPESA_READY) {
    setTimeout(() => {
      order.status = 'PAID'; order.mpesaReceipt = 'DEMO' + orderId.toUpperCase().slice(0, 7);
      order.paidAt = new Date().toISOString(); save();
    }, 6000);
    return res.json({ orderId, demo: true, message: 'Demo mode: no real money moves.' });
  }

  try {
    const r = await stkPush({ phone, amount: pkg.price, orderId, desc: pkg.name });
    order.checkoutRequestId = r.CheckoutRequestID; save();
    res.json({ orderId, message: 'Check your phone and enter your M-Pesa PIN.' });
  } catch (err) {
    console.error('STK error:', err.response?.data || err.message);
    order.status = 'FAILED'; order.reason = 'Could not start payment'; save();
    res.status(502).json({ error: 'Could not send the M-Pesa prompt. Try again in a moment.' });
  }
});

// Safaricom calls this when the customer pays / cancels
app.post('/api/mpesa/callback', (req, res) => {
  const cb = req.body?.Body?.stkCallback;
  if (cb) {
    const order = Object.values(orders).find(o => o.checkoutRequestId === cb.CheckoutRequestID);
    if (order) {
      if (cb.ResultCode === 0) {
        const items = cb.CallbackMetadata?.Item || [];
        const get = n => items.find(i => i.Name === n)?.Value;
        order.status = 'PAID';
        order.mpesaReceipt = get('MpesaReceiptNumber');
        order.paidAt = new Date().toISOString();
      } else {
        order.status = 'FAILED';
        order.reason = cb.ResultDesc;
      }
      save();
    }
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

// Front end polls this
app.get('/api/order/:id', (req, res) => {
  const o = orders[req.params.id];
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  res.json({ status: o.status, receipt: o.mpesaReceipt, reason: o.reason, packageName: o.packageName });
});

// Owner view of all orders
app.get('/api/admin/orders', (req, res) => {
  if (!process.env.ADMIN_TOKEN || req.get('x-admin-token') !== process.env.ADMIN_TOKEN)
    return res.status(401).json({ error: 'Unauthorized' });
  res.json(Object.values(orders).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});

app.listen(PORT, () => console.log(
  `Kibe Data Hub on http://localhost:${PORT}  |  M-Pesa: ${MPESA_READY ? 'LIVE (' + process.env.MPESA_ENV + ')' : 'DEMO mode'}`));
