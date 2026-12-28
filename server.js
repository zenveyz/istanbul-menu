// Сервер меню. Без внешних библиотек: node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Store, HttpError, METHODS } from './lib/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const SESSION_MS = 12 * 60 * 60 * 1000;
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'",
};

export function createApp({ dataDir }) {
  const store = new Store(dataDir, path.join(ROOT, 'seed', 'menu.json'));
  const sessions = new Map(); // токен → когда истекает
  const failures = new Map(); // ip → { count, until }
  const adminStreams = new Set();
  const orderStreams = new Map(); // id заказа → Set соединений

  // ---------- вспомогательное ----------

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };

  async function readBody(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > limit) throw new HttpError(413, 'Файл слишком большой, максимум 8 МБ');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  // Требуем JSON-заголовок: обычная форма с чужого сайта его поставить не может.
  async function readJson(req) {
    if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'Ожидается JSON');
    try {
      const data = JSON.parse((await readBody(req, 100_000)).toString('utf8'));
      if (data && typeof data === 'object') return data;
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
    throw new HttpError(400, 'Неверный запрос');
  }

  const sessionToken = (req) => /(?:^|;\s*)admin=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  function requireAdmin(req) {
    const until = sessions.get(sessionToken(req));
    if (!until || until < Date.now()) throw new HttpError(401, 'Нужно войти');
  }

  function openStream(req, res, ...sets) {
    res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    for (const set of sets) set.add(res);
    const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(beat); for (const set of sets) set.delete(res); });
  }
  const push = (set, data) => { for (const res of set ?? []) res.write(`data: ${JSON.stringify(data)}\n\n`); };

  const guestView = (o) => ({ id: o.id, number: o.number, table: o.table, items: o.items, total: o.total, saved: o.saved, status: o.status, method: METHODS[o.method], test: o.test });
  const adminView = (o) => ({ ...guestView(o), createdAt: o.createdAt, paidAt: o.paidAt, doneAt: o.doneAt });
  function announce(order) {
    push(adminStreams, adminView(order));
    push(orderStreams.get(order.id), guestView(order));
  }

  function login(req, res, { password }) {
    const ip = req.socket.remoteAddress;
    const f = failures.get(ip);
    if (f && f.count >= 8 && f.until > Date.now()) throw new HttpError(429, 'Слишком много попыток. Подожди 15 минут');
    const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
    if (!crypto.timingSafeEqual(hash(password), hash(store.config.adminPassword))) {
      failures.set(ip, { count: (f && f.until > Date.now() ? f.count : 0) + 1, until: Date.now() + 15 * 60 * 1000 });
      throw new HttpError(401, 'Неверный пароль');
    }
    failures.delete(ip);
    for (const [t, until] of sessions) if (until < Date.now()) sessions.delete(t);
    const token = crypto.randomBytes(24).toString('base64url');
    sessions.set(token, Date.now() + SESSION_MS);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    send(res, 200, { ok: true }, { 'Set-Cookie': `admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}` });
  }

  // ---------- маршруты ----------

  async function api(req, res, url) {
    const [, , a, b, c, d] = url.pathname.split('/');
    const is = (method, ...parts) => req.method === method && [a, b, c, d].filter((x) => x !== undefined).length === parts.length && parts.every((p, i) => p === '*' ? [a, b, c, d][i] : p === [a, b, c, d][i]);

    // гость
    if (is('GET', 'menu')) return send(res, 200, { restaurant: store.config.restaurantName, paymentMode: 'test', methods: METHODS, ...store.publicMenu() });
    if (is('POST', 'orders')) return send(res, 201, guestView(store.createOrder(await readJson(req))));
    if (is('GET', 'orders', '*')) return send(res, 200, guestView(store.getOrder(b)));
    // Один поток на все заказы гостя: браузер держит не больше шести соединений с сайтом.
    if (is('GET', 'events')) {
      const ids = [...new Set((url.searchParams.get('ids') ?? '').split(','))].slice(0, 10).filter((id) => store.orders.list.some((o) => o.id === id));
      if (!ids.length) throw new HttpError(404, 'Заказ не найден');
      const sets = ids.map((id) => orderStreams.get(id) ?? orderStreams.set(id, new Set()).get(id));
      openStream(req, res, ...sets);
      req.on('close', () => ids.forEach((id) => { if (!orderStreams.get(id)?.size) orderStreams.delete(id); }));
      return;
    }
    // Тестовая оплата. Для настоящих денег вместо неё нужны: ссылка на оплату Payme/Click
    // и адрес, куда платёжная система пришлёт подтверждение, после которого вызывается markPaid.
    if (is('POST', 'orders', '*', 'pay')) {
      await readJson(req);
      const { order, changed } = store.markPaid(b);
      if (changed) announce(order);
      return send(res, 200, guestView(order));
    }

    // админка
    if (is('POST', 'admin', 'login')) return login(req, res, await readJson(req));
    if (a !== 'admin') throw new HttpError(404, 'Не найдено');
    requireAdmin(req);
    if (is('POST', 'admin', 'logout')) {
      sessions.delete(sessionToken(req));
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
    }
    if (is('GET', 'admin', 'orders')) return send(res, 200, { restaurant: store.config.restaurantName, orders: store.adminOrders().map(adminView) });
    if (is('GET', 'admin', 'events')) return openStream(req, res, adminStreams);
    if (req.method === 'POST' && b === 'status' && c && !d) {
      const order = store.setStatus(c, (await readJson(req)).status);
      announce(order);
      return send(res, 200, adminView(order));
    }
    if (is('PUT', 'admin', 'settings')) return send(res, 200, { restaurantName: store.setRestaurantName((await readJson(req)).restaurantName) });
    if (is('POST', 'admin', 'dishes')) return send(res, 201, store.saveDish(null, await readJson(req)));
    if (is('PUT', 'admin', 'dishes', '*')) return send(res, 200, store.saveDish(c, await readJson(req)));
    if (is('DELETE', 'admin', 'dishes', '*')) { store.deleteDish(c); return send(res, 200, { ok: true }); }
    if (is('PUT', 'admin', 'photos', '*')) return send(res, 200, { photo: store.setPhoto(c, await readBody(req, 8_000_000)) });
    throw new HttpError(404, 'Не найдено');
  }

  function file(req, res, base, rel, cache) {
    const full = path.join(base, rel);
    if (!full.startsWith(base + path.sep) || !fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw new HttpError(404, 'Не найдено');
    res.writeHead(200, { ...SECURITY, 'Content-Type': TYPES[path.extname(full)] ?? 'application/octet-stream', 'Cache-Control': cache });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
      const p = decodeURIComponent(url.pathname);
      if (p.startsWith('/photos/')) return file(req, res, store.photoDir, p.slice(8), 'public, max-age=31536000, immutable');
      const page = { '/': 'index.html', '/admin': 'admin.html' }[p];
      return file(req, res, PUBLIC, page ?? p.slice(1), p.startsWith('/img/') ? 'public, max-age=3600' : 'no-cache');
    } catch (e) {
      const known = e instanceof HttpError;
      if (!known && !(e instanceof URIError)) console.error(e);
      if (res.headersSent) return res.destroy();
      send(res, known ? e.status : e instanceof URIError ? 400 : 500, { error: known ? e.message : 'Что-то пошло не так, попробуй ещё раз', ...(known ? e.extra : {}) });
    }
  });
  return { server, store };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
  const port = Number(arg('port', process.env.PORT ?? 4300));
  const host = arg('host', '127.0.0.1');
  const dataDir = path.resolve(arg('data', path.join(ROOT, 'data')));
  const { server } = createApp({ dataDir });
  server.listen(port, host, () => {
    console.log(`Меню:    http://localhost:${port}/?table=7`);
    console.log(`Админка: http://localhost:${port}/admin`);
    if (host === '0.0.0.0') {
      const lan = Object.values(os.networkInterfaces()).flat().filter((n) => n.family === 'IPv4' && !n.internal);
      for (const n of lan) console.log(`С телефона в той же сети Wi-Fi: http://${n.address}:${port}/`);
    }
    console.log(`Пароль админки лежит в ${path.join(dataDir, 'config.json')}`);
  });
}
