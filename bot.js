// bot.js — عقل البوت: الحوار باللهجة العراقية، وحالة المحادثة بالذاكرة فقط.
// لا توجد قاعدة بيانات. لا أسعار مخترعة أبداً: السعر دائماً
// "حسب عدد الصفحات والتفاصيل" ويُحوَّل التفاوض والطلبات الخاصة والشكاوى
// إلى موظف (handoff).

const sessions = new Map(); // senderId -> { step, data: {} }
const orders = []; // طلبات مكتملة (بالذاكرة فقط)
const handoffs = []; // تحويلات إلى موظف (بالذاكرة فقط)

const SUBJECTS = [
  { key: 'physics', label: 'فيزياء', words: ['فيزياء', 'فيزيا', 'فيزيه'] },
  { key: 'chemistry', label: 'كيمياء', words: ['كيمياء', 'كيميا', 'كيمي', 'كيم'] },
  { key: 'math', label: 'رياضيات', words: ['رياضيات', 'رياضة', 'رياض', 'ماث'] },
  { key: 'biology', label: 'أحياء', words: ['احياء', 'أحياء', 'احيا', 'بايو', 'بيولوجي'] },
  { key: 'arabic', label: 'عربي', words: ['عربي', 'العربي', 'لغة عربية'] },
  { key: 'english', label: 'إنكليزي', words: ['انكليزي', 'إنكليزي', 'انكليزى', 'انجليزي', 'إنجليزي', 'انقلش'] },
];

const STAGES = [
  { key: 'third', label: 'ثالث متوسط', words: ['ثالث', 'ثالث متوسط', 'متوسط', '3'] },
  { key: 'sixth', label: 'سادس علمي', words: ['سادس', 'سادس علمي', 'سادس اعدادي', 'سادس إعدادي', '6'] },
];

const HANDOFF_WORDS = {
  price: ['سعر', 'بيش', 'كلفة', 'تكلفة', 'تخفيض', 'خصم', 'غالي', 'رخيص', 'فلوس'],
  custom: ['طلب خاص', 'تصميم خاص', 'شي خاص', 'فكرة خاصة', 'غير اللي', 'تعديل خاص'],
  complaint: ['شكوى', 'شكوه', 'مشكلة', 'تاخير', 'تأخير', 'متاخر', 'سيء', 'سيئ', 'زعلان', 'ما عجبني', 'ماعجبني', 'غلط'],
};

const YES_WORDS = ['نعم', 'ايه', 'تمام', 'اكيد', 'اوك', 'ok', 'موافق', 'تاكيد', 'صحيح'];
const NO_WORDS = ['لا', 'لأ', 'مو صحيح', 'مو صح', 'غير صحيح', 'مش صحيح', 'غلط', 'اريد اعدل', 'تعديل', 'غير'];
const CANCEL_WORDS = ['الغاء', 'الغي', 'ايقاف', 'وقف', 'cancel', 'stop'];
const SKIP_WORDS = ['تخطي', 'لا يوجد', 'ماكو', 'ما عندي', 'بدون', 'لايوجد', 'skip'];

function normalize(text) {
  return (text || '')
    .toString()
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

function containsAny(text, words) {
  const n = normalize(text);
  return words.some((w) => n.includes(normalize(w)));
}

function tokens(text) {
  return normalize(text).split(/[\s,،.!؟?؛:;]+/).filter(Boolean);
}

// مطابقة كلمة كاملة (أو عبارة كاملة) — للكلمات القصيرة مثل "لا" و"صح"
// التي تظهر كجزء من كلمات أخرى (مثلاً "ملاحظات" تحوي "لا").
function hasWord(text, words) {
  const n = normalize(text);
  const t = tokens(text);
  return words.some((w) => {
    const wn = normalize(w);
    if (wn.includes(' ')) return n.includes(wn);
    return t.includes(wn);
  });
}

function matchSubject(text) {
  const n = normalize(text);
  return SUBJECTS.find((s) => s.words.some((w) => n.includes(normalize(w)))) || null;
}

function matchStage(text) {
  const n = normalize(text);
  return STAGES.find((s) => s.words.some((w) => n.includes(normalize(w)))) || null;
}

function detectHandoff(text) {
  if (containsAny(text, HANDOFF_WORDS.complaint)) return 'complaint';
  if (containsAny(text, HANDOFF_WORDS.custom)) return 'custom';
  if (containsAny(text, HANDOFF_WORDS.price)) return 'price';
  return null;
}

function greetingMessage() {
  return (
    'هلا بيك أستاذنا بأثر أكاديمي! 🌟\n' +
    'إحنا نصمم ملازم دراسية بشكل يليق باسمك: إعادة تصميم كاملة بأسلوبنا الخاص — ألوان فيروزية وبرتقالية، خط القاهرة، شخصية كرتونية، الأسئلة والأجوبة والقوانين داخل أشكال، صور علماء، وأسئلة وزارية مع حلول وتجارب.\n' +
    'حتى أجهز لك طلبك، شنو المادة؟ (فيزياء، كيمياء، رياضيات، أحياء، عربي، إنكليزي)'
  );
}

function askStage() {
  return 'تمام! المرحلة الدراسية شنو؟ (ثالث متوسط أو سادس علمي)';
}

function askPages() {
  return 'كم عدد صفحات الملزمة تقريباً؟ (اكتب الرقم بس، مثلاً: 120)';
}

function askName() {
  return 'ممتاز! شنو اسم حضرتك الكريم؟';
}

function askPhone() {
  return 'رقم تلفونك حتى نتواصل وياك؟ (مثال: 07701234567)';
}

function askNotes() {
  return 'عندك أي ملاحظات أو طلبات إضافية؟ إذا ماكو، اكتب "تخطي".';
}

function orderSummary(d) {
  return (
    'هذا ملخص طلبك أستاذنا:\n' +
    `📘 المادة: ${d.subjectLabel}\n` +
    `🎓 المرحلة: ${d.stageLabel}\n` +
    `📄 عدد الصفحات: ${d.pages}\n` +
    `👤 الاسم: ${d.name}\n` +
    `📱 التلفون: ${d.phone}\n` +
    `📝 ملاحظات: ${d.notes || 'لا يوجد'}\n` +
    '💰 السعر: حسب عدد الصفحات والتفاصيل، وفريقنا يتواصل وياك ويبلغك بالسعر النهائي.\n' +
    'الطلب صحيح؟ اكتب "نعم" للتأكيد، أو "لا" إذا تريد تعدل شي.'
  );
}

function handoffMessage(kind) {
  const notes = {
    price: 'بخصوص السعر والتفاوض، السعر عدنا حسب عدد الصفحات والتفاصيل، وأحد أعضاء الفريق راح يتواصل وياك قريباً لمناقشة السعر النهائي. سجلت طلبك عندنا. 🙏',
    custom: 'طلبك الخاص وصلنا، وأحد أعضاء الفريق راح يتواصل وياك حتى نفهم التفاصيل بالضبط ونرتبها لك. 🙏',
    complaint: 'نعتذر منك أستاذنا، وسجلنا ملاحظتك. أحد أعضاء الفريق راح يتواصل وياك بأقرب وقت لحل الموضوع. 🙏',
  };
  return notes[kind] || notes.custom;
}

function newSession() {
  return { step: 'subject', data: {} };
}

/**
 * يعالج رسالة واردة من مرسِل ويعيد الرد النصي (أو null إذا لا يوجد رد).
 * الحالة محفوظة بالذاكرة فقط.
 */
function handleMessage(senderId, rawText) {
  const text = (rawText || '').toString().trim();
  if (!text) return null;

  const n = normalize(text);
  let session = sessions.get(senderId);

  // إلغاء في أي وقت
  if (hasWord(text, CANCEL_WORDS)) {
    sessions.delete(senderId);
    return 'تم إلغاء الطلب أستاذنا. إذا تحتاج شي ثاني، دز "مرحبا" بأي وقت. 🌹';
  }

  // بلا جلسة: تحويل إلى موظف أولاً (مثلاً أول رسالة سؤال عن السعر)
  if (!session) {
    const hk = detectHandoff(text);
    if (hk) {
      handoffs.push({ senderId, kind: hk, text, at: new Date().toISOString(), context: {} });
      return handoffMessage(hk);
    }
    sessions.set(senderId, newSession());
    // إذا الرسالة نفسها تحوي المادة، نمررها مباشرة
    const subject = matchSubject(text);
    if (subject) {
      const s = sessions.get(senderId);
      s.data.subject = subject.key;
      s.data.subjectLabel = subject.label;
      s.step = 'stage';
      return `هلا بيك أستاذنا بأثر أكاديمي! 🌟\nمادة ${subject.label}، تمام. ${askStage()}`;
    }
    return greetingMessage();
  }

  // تحويل إلى موظف: تفاوض سعر / طلب خاص / شكوى
  const handoffKind = detectHandoff(text);
  if (handoffKind) {
    const kind = handoffKind;
    handoffs.push({
      senderId,
      kind,
      text,
      at: new Date().toISOString(),
      context: { ...session.data },
    });
    sessions.delete(senderId);
    return handoffMessage(kind);
  }

  const d = session.data;

  switch (session.step) {
    case 'subject': {
      const subject = matchSubject(text);
      if (!subject) {
        return 'عذراً، ما فهمت المادة. اختر وحدة من هذني: فيزياء، كيمياء، رياضيات، أحياء، عربي، إنكليزي.';
      }
      d.subject = subject.key;
      d.subjectLabel = subject.label;
      session.step = 'stage';
      return askStage();
    }

    case 'stage': {
      const stage = matchStage(text);
      if (!stage) {
        return 'عذراً، اختر المرحلة: ثالث متوسط أو سادس علمي.';
      }
      d.stage = stage.key;
      d.stageLabel = stage.label;
      session.step = 'pages';
      return askPages();
    }

    case 'pages': {
      const num = parseInt(n.replace(/[^\d]/g, ''), 10);
      if (!num || num < 1 || num > 1000) {
        return 'اكتب عدد الصفحات كرقم، مثلاً: 120.';
      }
      d.pages = num;
      session.step = 'name';
      return askName();
    }

    case 'name': {
      if (n.length < 2) return 'اكتب اسمك الكامل لو سمحت.';
      d.name = text.trim();
      session.step = 'phone';
      return askPhone();
    }

    case 'phone': {
      const digits = n.replace(/[^\d]/g, '');
      if (digits.length < 9 || digits.length > 15) {
        return 'رقم التلفون مو صحيح، اكتبه كامل مثلاً: 07701234567.';
      }
      d.phone = digits;
      session.step = 'notes';
      return askNotes();
    }

    case 'notes': {
      d.notes = hasWord(text, SKIP_WORDS) ? '' : text.trim();
      session.step = 'confirm';
      return orderSummary(d);
    }

    case 'confirm': {
      // "لا" أولاً: عبارة "مو صحيح" تحوي "صحيح" فلو فحصنا نعم أولاً لانقلب المعنى
      if (hasWord(text, NO_WORDS)) {
        sessions.set(senderId, newSession());
        return 'تمام، نعيد من البداية. ' + greetingMessage().split('\n').slice(-1)[0];
      }
      if (hasWord(text, YES_WORDS)) {
        orders.push({ senderId, ...d, at: new Date().toISOString() });
        sessions.delete(senderId);
        return (
          'تم تأكيد طلبك أستاذنا! ✅\n' +
          'فريق أثر أكاديمي راح يتواصل وياك قريباً على رقمك لتأكيد السعر والتفاصيل وبدء التصميم.\n' +
          'شكراً لثقتك بينا! 🌟\n' +
          'إذا عندك طلب ثاني، دز "مرحبا" بأي وقت.'
        );
      }
      return 'اكتب "نعم" إذا الطلب صحيح، أو "لا" إذا تريد تعدل شي.';
    }

    default: {
      sessions.set(senderId, newSession());
      return greetingMessage();
    }
  }
}

function getSession(senderId) {
  return sessions.get(senderId) || null;
}

function clearAll() {
  sessions.clear();
  orders.length = 0;
  handoffs.length = 0;
}

module.exports = {
  handleMessage,
  getSession,
  orders,
  handoffs,
  clearAll,
  SUBJECTS,
  STAGES,
};
