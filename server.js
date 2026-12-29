// Сервер меню для многих ресторанов. Без внешних библиотек: node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { HttpError, guestView, adminView, guestBooking, adminBooking } from './lib/store.js';
import { Platform } from './lib/platform.js';
import { headHtml, lookHtml } from './public/look.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const SESSION_MS = 12 * 60 * 60 * 1000;
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const MESSAGES = {
  home: ['Меню ресторанов', 'Наведи камеру на QR-код на столе, и откроется меню.', 'Menyuni ochish uchun stoldagi QR-kodni skanerlang.', 'Scan the QR code on your table to open the menu.'],
  missing: ['Такого меню нет', 'Проверь ссылку или наведи камеру на QR-код ещё раз.', 'Havolani tekshiring yoki QR-kodni qayta skanerlang.', 'Check the link or scan the QR code again.'],
  closed: ['Меню пока закрыто', 'Попроси меню у официанта.', 'Menyuni ofitsiantdan so‘rang.', 'Please ask the waiter for a menu.'],
};

/** Считает попытки с одного адреса за последние ms. */
function limiter(max, ms) {
  const seen = new Map();
  const fresh = (key) => { const now = Date.now(); const list = (seen.get(key) ?? []).filter((t) => now - t < ms); if (list.length) seen.set(key, list); else seen.delete(key); return list; };
  return {
    full: (key) => fresh(key).length >= max,
    add(key) { if (seen.size > 5000) for (const k of [...seen.keys()]) fresh(k); seen.set(key, [...fresh(key), Date.now()]); },
    clear: (key) => seen.delete(key),
  };
}

/**
 * trustProxy: сервер стоит за прокси хостинга, поэтому адрес гостя берём из X-Forwarded-For.
 * lanUrl: адрес этого компьютера в сети Wi-Fi. Он нужен QR-кодам: localhost на телефоне не откроется.
 * siteUrl: адрес сайта для превью ссылок, например https://menu.example. Без него берём адрес из запроса.
 * open: без паролей, чтобы посмотреть всё у себя. Действует только для запросов с этого же компьютера.
 */
export function createApp({ dataDir, backupDir, trustProxy = false, siteUrl = '', lanUrl = '', open = false }) {
  const platform = new Platform({ dataDir, backupDir });
  const sessions = new Map(); // токен → { who, until }, who: 'owner' или 'r:<ссылка ресторана>'
  const streams = new Map(); // ссылка ресторана → { admins, orders }
  const logins = limiter(8, 15 * 60 * 1000); // на один логин
  const loginsByIp = limiter(40, 15 * 60 * 1000); // на все логины с одного адреса
  const orderRate = limiter(40, 10 * 60 * 1000); // за одним Wi-Fi может сидеть весь зал
  const bookRate = limiter(6, 10 * 60 * 1000); // записи на столик

  // ---------- вспомогательное ----------

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  const redirect = (res, to) => { res.writeHead(302, { ...SECURITY, Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const forwarded = (req, name) => (trustProxy ? String(req.headers[name] ?? '').split(',').at(-1).trim() : '');
  const ipOf = (req) => forwarded(req, 'x-forwarded-for') || req.socket.remoteAddress;
  const isHttps = (req) => forwarded(req, 'x-forwarded-proto') === 'https';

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
  const picture = (req) => readBody(req, 8_000_000);

  /** Путь запроса сравниваем по частям, '*' подходит к любой. */
  const matcher = (req, parts) => (method, ...want) => req.method === method && parts.length === want.length && want.every((w, i) => (w === '*' ? parts[i] : w === parts[i]));

  // ---------- вход: одна страница /admin для владельца и всех ресторанов ----------

  const token = (req) => /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  /** Запрос с этого же компьютера и по местному адресу. Через туннель или прокси сюда не попасть: у них другой Host или есть X-Forwarded-For. */
  const isHere = (req) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '') && !req.headers['x-forwarded-for'] && !req.headers.forwarded;
  const isOpen = (req) => open && !trustProxy && isHere(req);

  /** Кто вошёл: 'owner', 'r:<ссылка ресторана>' или null. */
  function whoIs(req) {
    if (isOpen(req)) return 'owner';
    const s = sessions.get(token(req));
    return s && s.until > Date.now() ? s.who : null;
  }
  // Владелец открывает любую админку, ресторан только свою.
  function requireAccess(req, who) {
    const me = whoIs(req);
    if (me !== 'owner' && me !== who) throw new HttpError(401, 'Нужно войти');
  }
  const homeOf = (who) => (who === 'owner' ? '/owner' : who ? `/r/${who.slice(2)}/admin` : null);
  const cookie = (req, value, age) => ({ 'Set-Cookie': `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}` });

  function startSession(req, res, who) {
    for (const [t, s] of sessions) if (s.until < Date.now()) sessions.delete(t);
    sessions.delete(token(req));
    const value = crypto.randomBytes(24).toString('base64url');
    sessions.set(value, { who, until: Date.now() + SESSION_MS });
    send(res, 200, { to: homeOf(who) }, cookie(req, value, SESSION_MS / 1000));
  }
  function endSession(req, res) {
    sessions.delete(token(req));
    send(res, 200, { ok: true }, cookie(req, '', 0));
  }
  /** Закрывает все входы, кроме keep: после смены пароля старые больше не действуют. */
  const dropSessions = (who, keep) => { for (const [t, s] of sessions) if (s.who === who && t !== keep) sessions.delete(t); };

  /** Не даёт подбирать пароль. Попытку считаем до проверки, чтобы нельзя было прислать сотню разом. */
  async function guarded(req, name, attempt) {
    const ip = ipOf(req);
    const key = `${ip} ${String(name ?? '').trim().toLowerCase().slice(0, 60)}`;
    if (logins.full(key) || loginsByIp.full(ip)) throw new HttpError(429, 'Слишком много попыток. Подожди 15 минут');
    logins.add(key);
    loginsByIp.add(ip);
    const result = await attempt();
    logins.clear(key);
    return result;
  }

  async function entryApi(req, res, name) {
    if (name === 'login' && req.method === 'GET') return send(res, 200, { setup: !!platform.setupCode, to: homeOf(whoIs(req)), ...(isOpen(req) ? { places: platform.list().map((r) => ({ slug: r.slug, name: r.name, look: platform.store(r.slug).look() })) } : {}) });
    if (req.method !== 'POST') throw new HttpError(405, 'Метод не поддерживается');
    const { login, password, code } = await readJson(req);
    if (name === 'logout') return endSession(req, res);
    if (name === 'setup') {
      await guarded(req, 'setup', () => platform.createOwner(code, login, password));
      return startSession(req, res, 'owner');
    }
    const who = await guarded(req, login, async () => {
      const found = await platform.signIn(login, password);
      if (!found) throw new HttpError(401, 'Логин или пароль не подошли');
      return found;
    });
    return startSession(req, res, who);
  }

  // ---------- живые обновления ----------

  function openStream(req, res, ...sets) {
    res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    for (const set of sets) set.add(res);
    const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(beat); for (const set of sets) set.delete(res); });
  }
  const push = (set, data) => { for (const res of set ?? []) res.write(`data: ${JSON.stringify(data)}\n\n`); };
  const streamsOf = (slug) => streams.get(slug) ?? streams.set(slug, { admins: new Set(), orders: new Map() }).get(slug);

  function announce(slug, order) {
    const { admins, orders } = streamsOf(slug);
    push(admins, adminView(order));
    push(orders.get(order.id), guestView(order));
  }

  const announceBooking = (slug, booking) => push(streamsOf(slug).admins, { booking: adminBooking(booking) });

  // ---------- один ресторан: /r/<ссылка>/api/… ----------

  async function restaurantApi(req, res, url, place, parts) {
    const { slug } = place;
    const store = platform.store(slug);
    const is = matcher(req, parts);
    const [, id, last] = parts;
    const open = () => { if (!place.active) throw new HttpError(403, 'Меню сейчас закрыто, позови официанта', { code: 'closed' }); };

    // гость
    if (is('GET', 'menu')) { open(); return send(res, 200, store.guestMenu()); }
    if (is('POST', 'orders')) {
      open();
      const key = `${ipOf(req)} ${slug}`;
      if (orderRate.full(key)) throw new HttpError(429, 'Слишком много заказов подряд, позови официанта', { code: 'many' });
      const order = store.createOrder(await readJson(req));
      orderRate.add(key);
      announce(slug, order);
      return send(res, 201, guestView(order));
    }
    if (is('GET', 'orders', '*')) return send(res, 200, guestView(store.getOrder(id)));
    if (is('GET', 'booking')) { open(); return send(res, 200, store.bookingDays()); }
    if (is('POST', 'bookings')) {
      open();
      const key = `${ipOf(req)} ${slug}`;
      if (bookRate.full(key)) throw new HttpError(429, 'Слишком много записей подряд. Позвони в ресторан', { code: 'manyBook' });
      const booking = store.book(await readJson(req));
      bookRate.add(key);
      announceBooking(slug, booking);
      return send(res, 201, guestBooking(booking));
    }
    if (is('GET', 'bookings', '*')) return send(res, 200, guestBooking(store.getBooking(id)));
    if (is('POST', 'bookings', '*', 'cancel')) {
      await readJson(req);
      const booking = store.cancelBooking(id);
      announceBooking(slug, booking);
      return send(res, 200, guestBooking(booking));
    }
    // Один поток на все заказы гостя: браузер держит не больше шести соединений с сайтом.
    if (is('GET', 'events')) {
      const ids = [...new Set((url.searchParams.get('ids') ?? '').split(','))].slice(0, 10).filter((x) => store.orders.list.some((o) => o.id === x));
      if (!ids.length) throw new HttpError(404, 'Заказ не найден');
      const { orders } = streamsOf(slug);
      openStream(req, res, ...ids.map((x) => orders.get(x) ?? orders.set(x, new Set()).get(x)));
      req.on('close', () => ids.forEach((x) => { if (!orders.get(x)?.size) orders.delete(x); }));
      return;
    }
    // Сюда позже добавятся Payme и Click: ссылка на оплату и адрес, куда платёжная система
    // пришлёт подтверждение. После проверки её подписи вызывается store.markPaid(id).

    // админка
    if (parts[0] !== 'admin') throw new HttpError(404, 'Не найдено');
    const who = `r:${slug}`;
    requireAccess(req, who);
    if (is('GET', 'admin', 'orders')) return send(res, 200, { restaurant: store.config.restaurantName, look: store.look(), booking: store.booking().booking, active: place.active, orders: store.adminOrders().map(adminView), open: isOpen(req), ...(whoIs(req) === 'owner' ? { places: platform.list().map((r) => ({ slug: r.slug, name: r.name })) } : {}) });
    if (is('GET', 'admin', 'events')) return openStream(req, res, streamsOf(slug).admins);
    if (is('GET', 'admin', 'bookings')) return send(res, 200, { bookings: store.adminBookings().map(adminBooking) });
    if (is('POST', 'admin', 'booking', '*')) {
      const booking = store.setBooking(last, (await readJson(req)).status);
      announceBooking(slug, booking);
      return send(res, 200, adminBooking(booking));
    }
    const edits = { status: (i) => store.setStatus(last, i.status), paid: (i) => store.setPaid(last, i.paid), item: (i) => store.setItem(last, i.dishId, i.ready) };
    if (is('POST', 'admin', '*', '*') && Object.hasOwn(edits, id)) {
      const order = edits[id](await readJson(req));
      announce(slug, order);
      return send(res, 200, adminView(order));
    }
    if (is('GET', 'admin', 'stats')) return send(res, 200, store.stats(url.searchParams.get('period'), Number(url.searchParams.get('back') ?? 0)));
    if (is('GET', 'admin', 'menu')) return send(res, 200, store.publicMenu());
    if (is('POST', 'admin', 'dishes')) return send(res, 201, store.saveDish(null, await readJson(req)));
    if (is('PUT', 'admin', 'dishes', '*')) return send(res, 200, store.saveDish(last, await readJson(req)));
    if (is('DELETE', 'admin', 'dishes', '*')) { store.deleteDish(last); return send(res, 200, { ok: true }); }
    if (is('PUT', 'admin', 'photos', '*')) return send(res, 200, { photo: store.setPhoto(last, await picture(req)) });
    if (is('GET', 'admin', 'settings')) return send(res, 200, store.settings());
    if (is('PUT', 'admin', 'settings')) return send(res, 200, store.saveSettings(await readJson(req)));
    if (is('PUT', 'admin', 'images', '*')) return send(res, 200, store.setImage(last, await picture(req)));
    if (is('DELETE', 'admin', 'images', '*')) return send(res, 200, store.setImage(last, null));
    if (is('POST', 'admin', 'password')) {
      const input = await readJson(req);
      await guarded(req, `пароль ${slug}`, () => platform.changePassword(slug, input.current, input.next));
      dropSessions(who, token(req));
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Не найдено');
  }

  // ---------- панель владельца: /api/owner/… ----------

  async function ownerApi(req, res, parts) {
    const is = matcher(req, parts);
    const [, slug] = parts;
    requireAccess(req, 'owner');
    if (is('GET', 'restaurants')) return send(res, 200, { restaurants: platform.list(), backup: platform.backups()[0] ?? null, site: siteOf(req), open: isOpen(req) });
    if (is('POST', 'restaurants')) return send(res, 201, await platform.create(await readJson(req)));
    if (is('PUT', 'restaurants', '*')) return send(res, 200, platform.update(slug, await readJson(req)));
    if (is('POST', 'restaurants', '*', 'password')) {
      await readJson(req);
      const password = await platform.resetPassword(slug);
      dropSessions(`r:${slug}`);
      return send(res, 200, { restaurant: platform.view(platform.get(slug)), password });
    }
    throw new HttpError(404, 'Не найдено');
  }

  // ---------- страницы и файлы ----------

  function sendPage(req, res, status, name, fill = (html) => html) {
    const html = fill(fs.readFileSync(path.join(PUBLIC, name), 'utf8'));
    res.writeHead(status, { ...SECURITY, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : html);
  }
  const sendMessage = (req, res, status, key) => sendPage(req, res, status, 'message.html', (html) => MESSAGES[key].reduce((s, text, i) => s.replaceAll(`{{${i}}}`, text), html).replace('<!--more-->', key === 'home' ? '<p><a href="/admin">Вход для ресторана</a></p>' : ''));

  function siteOf(req) {
    if (siteUrl) return siteUrl.replace(/\/+$/, '');
    const host = req.headers.host ?? '';
    if (lanUrl && /^(localhost|127\.0\.0\.1)(:|$)/.test(host)) return lanUrl;
    return /^[\w.-]+(:\d+)?$/.test(host) ? `${isHttps(req) ? 'https' : 'http'}://${host}` : '';
  }

  function sendFile(req, res, base, rel, cache) {
    const full = path.join(base, rel);
    const type = TYPES[path.extname(full)]; // страницы и прочее отсюда не отдаём
    if (!type || !full.startsWith(base + path.sep) || !fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw new HttpError(404, 'Не найдено');
    res.writeHead(200, { ...SECURITY, 'Content-Type': type, 'Cache-Control': cache });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
  }
  const sendAsset = (req, res, rel) => sendFile(req, res, PUBLIC, rel, rel.startsWith('img/') ? 'public, max-age=3600' : 'no-cache');

  async function restaurantPage(req, res, url, slug, rest) {
    const place = platform.find(slug);
    if (rest?.startsWith('/api/')) {
      if (!place) throw new HttpError(404, 'Такого ресторана нет');
      return restaurantApi(req, res, url, place, rest.slice(5).split('/'));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
    if (!place) return sendMessage(req, res, 404, 'missing');
    // Ссылки на страницах относительные, поэтому после названия ресторана нужна косая черта.
    if (!rest) return redirect(res, `/r/${slug}/${url.search}`);
    if (rest === '/admin/') return redirect(res, `/r/${slug}/admin`);
    if (rest === '/admin') {
      const store = platform.store(slug);
      return sendPage(req, res, 200, 'admin.html', (html) => html.replace('<!--look-->', () => lookHtml({ restaurant: store.config.restaurantName, look: store.look() })));
    }
    if (rest === '/') {
      if (!place.active) return sendMessage(req, res, 403, 'closed');
      const store = platform.store(slug);
      const site = siteOf(req);
      return sendPage(req, res, 200, 'index.html', (html) => html.replace('<!--head-->', () => headHtml({ restaurant: store.config.restaurantName, look: store.look(), site: site && `${site}/r/${slug}/` })));
    }
    if (rest.startsWith('/photos/')) return sendFile(req, res, platform.store(slug).disk.photoDir, rest.slice(8), 'public, max-age=31536000, immutable');
    return sendAsset(req, res, rest.slice(1));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = decodeURIComponent(url.pathname);
      const [, slug, rest] = /^\/r\/([^/]+)(\/.*)?$/s.exec(p) ?? [];
      if (slug) return await restaurantPage(req, res, url, slug, rest);
      const entry = /^\/api\/(login|logout|setup)$/.exec(p)?.[1];
      if (entry) return await entryApi(req, res, entry);
      if (p.startsWith('/api/owner/')) return await ownerApi(req, res, p.slice(11).split('/'));
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
      if (p === '/' && isOpen(req)) return redirect(res, '/admin'); // без паролей сразу показываем выбор ресторана
      if (p === '/') return sendMessage(req, res, 200, 'home');
      if (p === '/admin') return sendPage(req, res, 200, 'login.html');
      if (p === '/owner') return sendPage(req, res, 200, 'owner.html');
      if (!path.extname(p)) return sendMessage(req, res, 404, 'missing');
      return sendAsset(req, res, p.slice(1));
    } catch (e) {
      const known = e instanceof HttpError;
      if (!known && !(e instanceof URIError)) console.error(e);
      if (res.headersSent) return res.destroy();
      send(res, known ? e.status : e instanceof URIError ? 400 : 500, { error: known ? e.message : 'Что-то пошло не так, попробуй ещё раз', ...(known ? e.extra : {}) });
    }
  });
  return { server, platform };
}

/** Адрес в домашней сети. Виртуальные адаптеры пропускаем: телефон их не видит. */
function wifiUrl(port) {
  const list = Object.entries(os.networkInterfaces()).filter(([name]) => !/vethernet|virtual|vmware|wsl|docker|vpn|tailscale/i.test(name)).flatMap(([, all]) => all).filter((n) => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'));
  const best = list.find((n) => n.address.startsWith('192.168.')) ?? list[0];
  return best ? `http://${best.address}:${port}` : '';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, env, fallback) => { const i = process.argv.indexOf(`--${name}`); return (i > 0 ? process.argv[i + 1] : process.env[env]) ?? fallback; };
  const port = Number(arg('port', 'PORT', 4300));
  const host = arg('host', 'HOST', '127.0.0.1');
  const dataDir = path.resolve(arg('data', 'DATA_DIR', path.join(ROOT, 'data')));
  const backupDir = path.resolve(arg('backups', 'BACKUP_DIR', path.join(dataDir, 'backups')));
  const open = process.argv.includes('--open');
  const trustProxy = process.env.TRUST_PROXY === '1';
  if (open && (trustProxy || !['127.0.0.1', 'localhost', '::1'].includes(host))) {
    console.error('Без паролей сервер можно запустить только для этого компьютера. Убери --open.');
    process.exit(1);
  }
  const { server, platform } = createApp({ dataDir, backupDir, trustProxy, siteUrl: process.env.SITE_URL, lanUrl: host === '0.0.0.0' ? wifiUrl(port) : '', open });

  const backup = () => {
    try { const day = platform.backup(); if (day) console.log(`Копия данных за ${day}: ${path.join(backupDir, day)}`); } catch (e) { console.error('Копия данных не получилась:', e.message); }
  };
  backup();
  setInterval(backup, 60 * 60 * 1000);

  server.listen(port, host, () => {
    const site = `http://localhost:${port}`;
    console.log(`Вход: ${site}/admin${platform.setupCode && !open ? `#${platform.setupCode}` : ''}`);
    if (open) console.log('Пароли отключены, войти можно только с этого компьютера.');
    else if (platform.setupCode) console.log('Открой эту ссылку и создай пароль. Код действует, пока сервер не перезапущен.');
    for (const r of platform.list()) console.log(`${r.name}: ${site}/r/${r.slug}/`);
    if (host === '0.0.0.0') console.log(`С телефона в той же сети Wi-Fi: ${wifiUrl(port) || 'сеть не найдена'}`);
  });
}
