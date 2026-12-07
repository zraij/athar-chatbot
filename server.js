// server.js — خادم ويبهوك ماسنجر لصفحة أثر أكاديمي (Node.js خام، بدون مكتبات).
// يستقبل رسائل الصفحة من ميتا ويرد عليها عبر Graph API.
//
// متغيرات البيئة المطلوبة:
//   VERIFY_TOKEN       — رمز التحقق الذي تختاره أنت وتكتبه نفسه في إعدادات الويبهوك بميتا
//   PAGE_ACCESS_TOKEN  — توكن الصفحة من تطبيق مطوري ميتا (يوضع في Render كمتغير بيئة، لا يُكتب هنا أبداً)
//   PORT               — المنفذ (Render يمرره تلقائياً)

const http = require('http');
const bot = require('./bot.js');

const PORT = parseInt(process.env.PORT || '3000', 10);
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || '';
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || '';
const GRAPH_URL = 'https://graph.facebook.com/v21.0/me/messages';

// في وضع الاختبار (DRY_RUN=1) لا نتصل بميتا أبداً، بل نحفظ الردود في outbox
// حتى يفحصها سكربت الاختبار. في الإنتاج لا تفعّل DRY_RUN.
const DRY_RUN = process.env.DRY_RUN === '1';
const outbox = []; // [{ senderId, text, at }]

async function sendToMessenger(senderId, text) {
  if (DRY_RUN) {
    outbox.push({ senderId, text, at: new Date().toISOString() });
    return true;
  }
  if (!PAGE_ACCESS_TOKEN) {
    console.error('[send] PAGE_ACCESS_TOKEN is not set — cannot reply to', senderId);
    return false;
  }
  try {
    const res = await fetch(`${GRAPH_URL}?access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: senderId }, message: { text } }),
    });
    if (!res.ok) {
      console.error('[send] Graph API error:', res.status, await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error('[send] network error:', err.message);
    return false;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) req.destroy(); // حماية من جسم ضخم
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // صفحة رئيسية: سطر حالة قصير
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Athar Academy chatbot is running. Webhook: /webhook');
    return;
  }

  // فحص الصحة — يستخدمه Render وخدمات الـ keep-alive ping
  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', uptime_seconds: Math.floor(process.uptime()) }));
    return;
  }

  // نقاط اختبار — تعمل فقط عندما تكون ENABLE_TEST_ENDPOINTS=1 (الاختبار المحلي)
  if (process.env.ENABLE_TEST_ENDPOINTS === '1' && url.pathname === '/_test/outbox') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(outbox));
      return;
    }
    if (req.method === 'DELETE') {
      outbox.length = 0;
      bot.clearAll();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cleared: true }));
      return;
    }
  }

  // التحقق من الويبهوك (GET من ميتا عند ربط الويبهوك)
  if (req.method === 'GET' && url.pathname === '/webhook') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && token && VERIFY_TOKEN && token === VERIFY_TOKEN) {
      console.log('[webhook] verification OK');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(challenge || '');
    } else {
      console.warn('[webhook] verification FAILED (wrong token or mode)');
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
    }
    return;
  }

  // استقبال الأحداث من ميتا (POST)
  if (req.method === 'POST' && url.pathname === '/webhook') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request');
      return;
    }

    // ميتا تنتظر 200 بسرعة — نرد فوراً ثم نعالج الرسائل
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('EVENT_RECEIVED');

    if (body.object !== 'page') return;
    for (const entry of body.entry || []) {
      for (const event of entry.messaging || []) {
        const senderId = event.sender && event.sender.id;
        const text = event.message && event.message.text;
        if (!senderId || !text) continue; // نتجاهل غير الرسائل النصية (صور، ملصقات، إلخ)
        if (event.message.is_echo) continue; // لا نرد على رسائلنا نحن
        console.log('[inbox]', senderId, ':', text);
        const reply = bot.handleMessage(senderId, text);
        if (reply) {
          await sendToMessenger(senderId, reply);
          console.log('[outbox]', senderId, ':', reply.split('\n')[0]);
        }
      }
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`Athar Academy chatbot listening on port ${PORT}`);
  if (!VERIFY_TOKEN) console.warn('WARNING: VERIFY_TOKEN is not set — webhook verification will fail.');
  if (!PAGE_ACCESS_TOKEN && !DRY_RUN) console.warn('WARNING: PAGE_ACCESS_TOKEN is not set — replies will fail.');
  if (DRY_RUN) console.log('DRY_RUN=1 — replies are recorded in memory, not sent to Meta.');
});

module.exports = { server, outbox, sendToMessenger };
