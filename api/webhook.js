// api/webhook.js — نسخة Vercel Serverless من ويبهوك ماسنجر لصفحة أثر أكاديمي.
// نفس عقل البوت (bot.js) ونفس المنطق، لكن بصيغة دالة serverless بدل سيرفر دائم:
//  - Vercel يجمّد الدالة بعد الرد، لذلك نرسل الردود لميتا أولاً ثم نرد 200
//    (عكس server.js الذي يرد 200 فوراً ثم يعالج، وهذا لا ينفع هنا).
//  - الرابط في ميتا يبقى ‎/webhook نفسه بفضل vercel.json (يعيد توجيهه إلى ‎/api/webhook).
//
// متغيرات البيئة (في Vercel: Project → Settings → Environment Variables):
//   VERIFY_TOKEN       — نفس الرمز المسجّل في إعدادات الويبهوك بميتا
//   PAGE_ACCESS_TOKEN  — توكن الصفحة من تطبيق مطوري ميتا (لا يُكتب هنا أبداً)
// في وضع الاختبار (DRY_RUN=1) لا نتصل بميتا أبداً، بل نحفظ الردود في outbox.

const bot = require('../bot.js');

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'athar-verify-2026';
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || '';
const GRAPH_URL = 'https://graph.facebook.com/v21.0/me/messages';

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

async function handleWebhook(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const query = Object.fromEntries(url.searchParams);

  // التحقق من الويبهوك (GET من ميتا عند ربط الويبهوك)
  if (req.method === 'GET') {
    if (query['hub.mode'] === 'subscribe' && query['hub.verify_token'] && VERIFY_TOKEN && query['hub.verify_token'] === VERIFY_TOKEN) {
      console.log('[webhook] verification OK');
      res.status(200).send(query['hub.challenge'] || '');
    } else {
      console.warn('[webhook] verification FAILED (wrong token or mode)');
      res.status(403).send('Forbidden');
    }
    return;
  }

  // استقبال الأحداث من ميتا (POST)
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (err) {
        res.status(400).send('Bad Request');
        return;
      }
    }
    if (!body || typeof body !== 'object') {
      res.status(400).send('Bad Request');
      return;
    }

    // مهم في serverless: نعالج ونرسل الردود أولاً، ثم نرد 200 لميتا.
    if (body.object === 'page') {
      for (const entry of body.entry || []) {
        for (const event of entry.messaging || []) {
          const senderId = event.sender && event.sender.id;
          const text = event.message && event.message.text;
          if (!senderId || !text) continue; // نتجاهل غير الرسائل النصية
          if (event.message.is_echo) continue; // لا نرد على رسائلنا نحن
          console.log('[inbox]', senderId, ':', text);
          const reply = bot.handleMessage(senderId, text);
          if (reply) {
            await sendToMessenger(senderId, reply);
            console.log('[outbox]', senderId, ':', reply.split('\n')[0]);
          }
        }
      }
    }
    res.status(200).send('EVENT_RECEIVED');
    return;
  }

  res.status(404).send('Not Found');
}

module.exports = handleWebhook;
module.exports.outbox = outbox;
module.exports.sendToMessenger = sendToMessenger;
