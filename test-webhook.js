// test-webhook.js — اختبار محلي للبوت بدون ميتا وبدون توكنات حقيقية.
// يشغّل السيرفر كعملية فرعية مع DRY_RUN=1 (الردود تُحفظ بالذاكرة ولا تُرسل)
// ويفحص: التحقق GET، الصحة، والتدفق الكامل للطلب، وحالات التحويل لموظف.
// الاستخدام: npm test   (أو: node test-webhook.js)
// الخروج: 0 إذا كل الحالات PASS، و 1 إذا فشلت أي حالة.

const { spawn } = require('child_process');

const PORT = 3100;
const BASE = `http://127.0.0.1:${PORT}`;
const VERIFY_TOKEN = 'test-verify-token';
const CHALLENGE = '123456789';

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, text: await res.text() };
}

async function postJson(path, obj) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(obj),
  });
  return { status: res.status, text: await res.text() };
}

async function clearState() {
  await fetch(BASE + '/_test/outbox', { method: 'DELETE' });
}

async function lastReply() {
  const res = await fetch(BASE + '/_test/outbox');
  const box = await res.json();
  return box.length ? box[box.length - 1].text : '';
}

function sendMessage(senderId, text) {
  return postJson('/webhook', {
    object: 'page',
    entry: [{ messaging: [{ sender: { id: senderId }, message: { text } }] }],
  });
}

async function waitForHealth(tries = 30) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await get('/health');
      if (r.status === 200) return true;
    } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function run() {
  const child = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      VERIFY_TOKEN,
      PAGE_ACCESS_TOKEN: 'test-token',
      DRY_RUN: '1',
      ENABLE_TEST_ENDPOINTS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write('[server] ' + d));
  child.stderr.on('data', (d) => process.env.VERBOSE && process.stderr.write('[server:err] ' + d));

  try {
    check('server starts and /health returns ok', await waitForHealth());

    // 1) صفحة الحالة
    let r = await get('/');
    check('GET / returns 200 with status line', r.status === 200 && r.text.includes('Athar Academy'));

    // 2) التحقق الصحيح
    r = await get(`/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=${CHALLENGE}`);
    check('GET /webhook correct token returns challenge', r.status === 200 && r.text === CHALLENGE, `got ${r.status} "${r.text}"`);

    // 3) التحقق برمز خاطئ
    r = await get(`/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=${CHALLENGE}`);
    check('GET /webhook wrong token returns 403', r.status === 403, `got ${r.status}`);

    // 4) التحقق بوضع خاطئ
    r = await get(`/webhook?hub.mode=unsubscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=${CHALLENGE}`);
    check('GET /webhook wrong mode returns 403', r.status === 403, `got ${r.status}`);

    // 5) جسم غير page يُقبل بـ 200 بدون رد
    await clearState();
    r = await postJson('/webhook', { object: 'user', entry: [] });
    check('POST /webhook non-page object returns 200', r.status === 200 && r.text === 'EVENT_RECEIVED', `got ${r.status}`);

    // 6) التدفق الكامل للطلب — مرسِل جديد
    const user = 'test-user-1';
    await clearState();

    r = await sendMessage(user, 'مرحبا');
    check('POST greeting returns 200', r.status === 200, `got ${r.status}`);
    let reply = await lastReply();
    check('greeting reply mentions Athar Academy and asks subject', reply.includes('أثر أكاديمي') && reply.includes('المادة'), reply.slice(0, 80));

    await sendMessage(user, 'فيزياء');
    reply = await lastReply();
    check('subject "فيزياء" asks for stage', reply.includes('المرحلة'), reply.slice(0, 80));

    await sendMessage(user, 'سادس علمي');
    reply = await lastReply();
    check('stage "سادس علمي" asks for pages', reply.includes('عدد صفحات'), reply.slice(0, 80));

    await sendMessage(user, '120');
    reply = await lastReply();
    check('pages "120" asks for name', reply.includes('اسم'), reply.slice(0, 80));

    await sendMessage(user, 'علي أحمد');
    reply = await lastReply();
    check('name asks for phone', reply.includes('تلفون'), reply.slice(0, 80));

    await sendMessage(user, '07701234567');
    reply = await lastReply();
    check('phone asks for notes', reply.includes('ملاحظات'), reply.slice(0, 80));

    await sendMessage(user, 'تخطي');
    reply = await lastReply();
    check(
      'notes "تخطي" returns order summary with subject/stage/pages',
      reply.includes('فيزياء') && reply.includes('سادس علمي') && reply.includes('120') && reply.includes('حسب عدد الصفحات'),
      reply.slice(0, 120)
    );
    check('summary does NOT invent a price number', !/\d{4,}\s*(دينار|الف|IQD)/.test(reply), reply.slice(0, 120));

    await sendMessage(user, 'نعم');
    reply = await lastReply();
    check('confirm "نعم" gives confirmation message', reply.includes('تم تأكيد طلبك'), reply.slice(0, 80));

    // 7) تحويل لموظف: سؤال عن السعر كأول رسالة
    const user2 = 'test-user-2';
    await sendMessage(user2, 'بيش السعر؟');
    reply = await lastReply();
    check('price question triggers handoff reply', reply.includes('فريق') && reply.includes('يتواصل'), reply.slice(0, 80));

    // 8) تحويل لموظف: شكوى أثناء التدفق
    const user3 = 'test-user-3';
    await sendMessage(user3, 'مرحبا');
    await sendMessage(user3, 'كيمياء');
    await sendMessage(user3, 'عندي شكوى، التصميم تأخر');
    reply = await lastReply();
    check('complaint triggers handoff reply', reply.includes('نعتذر') && reply.includes('يتواصل'), reply.slice(0, 80));

    // 9) مادة غير معروفة يعيد السؤال
    const user4 = 'test-user-4';
    await sendMessage(user4, 'مرحبا');
    await sendMessage(user4, 'فلك');
    reply = await lastReply();
    check('unknown subject asks again', reply.includes('ما فهمت المادة'), reply.slice(0, 80));

    // 10) إلغاء
    await sendMessage(user4, 'الغاء');
    reply = await lastReply();
    check('cancel ends the flow', reply.includes('تم إلغاء الطلب'), reply.slice(0, 80));

    // 11) رسالة غير نصية تُتجاهل بدون رد
    await clearState();
    r = await postJson('/webhook', {
      object: 'page',
      entry: [{ messaging: [{ sender: { id: 'test-user-5' }, message: { attachments: [{ type: 'image' }] } }] }],
    });
    const boxRes = await fetch(BASE + '/_test/outbox');
    const box = await boxRes.json();
    check('non-text message gets no reply', r.status === 200 && box.length === 0, `got ${r.status}, outbox=${box.length}`);

    // 12) JSON معطوب
    const badRes = await fetch(BASE + '/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    check('malformed JSON returns 400', badRes.status === 400, `got ${badRes.status}`);
  } finally {
    child.kill();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
