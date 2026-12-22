/**
 * Living Park — приём заявок с сайта и отправка в Telegram.
 * Cloudflare Worker. Токен бота и чаты хранятся только здесь, в секретах воркера, — на сайте их нет.
 *
 * Переменные воркера (Settings → Variables and Secrets):
 *   BOT_TOKEN        — секрет: токен бота от @BotFather
 *   CHAT_IDS         — кому слать заявки: id чатов через запятую (Виктор, менеджер, группа)
 *   ALLOWED_ORIGINS  — адреса сайта через запятую, например https://livingpark.md,https://www.livingpark.md
 *                      (можно шаблон поддоменов: https://*.claudeusercontent.com)
 *
 * Этот же воркер раздаёт сайт (статические файлы репозитория). Заявки принимаются по адресу /api/lead.
 *
 * Сайт отправляет: POST JSON { phone, name, intent, contact, date, selection, houseId, houseNumber, housePrice, calc, source, hp }
 * Ответ 200 { ok: true } — только когда Telegram принял сообщение хотя бы в один чат.
 */

const MAX_BODY = 8 * 1024;

const esc = (v, max = 300) => String(v ?? '').slice(0, max).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const eur = (n) => Number(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' €';

function cors(origin, env) {
  const list = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  /* точный адрес или шаблон поддомена: https://*.example.com */
  const match = (pat) => pat === '*' || pat === origin || (pat.includes('*.') && (() => { const [proto, host] = pat.split('*.'); return origin.startsWith(proto) && origin.endsWith('.' + host) && !origin.slice(proto.length, -host.length - 1).includes('/'); })());
  const ok = !!origin && list.some(match);
  return {
    ok,
    headers: {
      'Access-Control-Allow-Origin': ok ? origin : 'null',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
  };
}

const json = (status, data, headers) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

/* телефон Молдовы: +373 и 8 цифр; другие страны — от 9 до 15 цифр */
function checkPhone(raw) {
  const p = String(raw || '').replace(/[^\d+]/g, '');
  const digits = p.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith('373') && digits.length !== 11) return null;
  return (p.startsWith('+') ? '+' : '') + digits;
}

function buildMessage(d, phone) {
  const L = [];
  L.push('🏡 <b>Новая заявка — Living Park</b>');
  L.push('');
  L.push('📞 ' + esc(phone, 20) + (d.name ? ' — <b>' + esc(d.name, 60) + '</b>' : ''));
  if (d.contact) L.push('Связаться: ' + esc(d.contact, 20));
  if (d.intent) L.push('Запрос: ' + esc(d.intent, 60));
  if (d.selection) L.push('Дом: ' + esc(d.selection, 120));
  else if (d.houseNumber) L.push('Дом: № ' + esc(d.houseNumber, 10) + (d.housePrice ? ' — ' + eur(d.housePrice) : ''));
  if (d.date) L.push('Желаемая дата: ' + esc(d.date, 20));
  const c = d.calc && typeof d.calc === 'object' ? d.calc : null;
  if (c) L.push('Расчёт: ' + esc(c.mode, 20) + ', взнос ' + esc(c.down, 4) + '%, ' + esc(c.term, 4) + ' мес' + (c.monthly ? ', ≈ ' + eur(String(c.monthly).replace(/\D/g, '')) + '/мес' : ''));
  if (d.source) L.push('Источник: ' + esc(d.source, 150));
  const wa = phone.replace(/\D/g, '');
  L.push('');
  L.push('<a href="https://wa.me/' + wa + '">Написать в WhatsApp</a>');
  return L.join('\n');
}

async function sendTelegram(env, text) {
  const ids = String(env.CHAT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!env.BOT_TOKEN || !ids.length) return { sent: 0, total: ids.length };
  let sent = 0;
  for (const chat_id of ids) {
    try {
      const r = await fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/sendMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) sent++;
    } catch (e) { /* пробуем следующий чат */ }
  }
  return { sent, total: ids.length };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    if (url.pathname !== '/api/lead') return json(404, { ok: false, error: 'not_found' }, {});
    const origin = request.headers.get('Origin') || '';
    const c = cors(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: c.ok ? 204 : 403, headers: c.headers });
    if (request.method === 'GET') return json(200, { ok: true, service: 'living-park-leads' }, c.headers);
    if (request.method !== 'POST') return json(405, { ok: false, error: 'method' }, c.headers);
    if (!c.ok) return json(403, { ok: false, error: 'origin' }, c.headers);

    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > MAX_BODY) return json(413, { ok: false, error: 'too_large' }, c.headers);
    let d;
    try { const t = await request.text(); if (t.length > MAX_BODY) throw 0; d = JSON.parse(t); } catch (e) { return json(400, { ok: false, error: 'bad_json' }, c.headers); }
    if (!d || typeof d !== 'object') return json(400, { ok: false, error: 'bad_json' }, c.headers);

    /* ловушка для ботов: скрытое поле должно быть пустым. Боту отвечаем «ок», но никуда не шлём */
    if (d.hp) return json(200, { ok: true }, c.headers);

    const phone = checkPhone(d.phone);
    if (!phone) return json(422, { ok: false, error: 'phone' }, c.headers);

    const res = await sendTelegram(env, buildMessage(d, phone));
    if (!res.sent) return json(502, { ok: false, error: 'telegram' }, c.headers);
    return json(200, { ok: true }, c.headers);
  },
};

export { buildMessage, checkPhone };
