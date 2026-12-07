// api/index.js — صفحة حالة قصيرة للبوت على Vercel (GET /).
module.exports = (req, res) => {
  res.status(200).send('Athar Academy chatbot is running. Webhook: /webhook');
};
