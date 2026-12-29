import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { finalPrice, BADGES, TRANSLATIONS } from '../lib/store.js';
import { LANGS, TEXTS } from '../public/texts.js';
import { palette, readable, STYLES } from '../public/look.js';
import { SKINS } from '../public/skins.js';
import { dayFrom, openDays } from '../lib/booking.js';
import { qr } from '../public/qr.js';
import { Platform } from '../lib/platform.js';

const seed = JSON.parse(fs.readFileSync(new URL('../seed/menu.json', import.meta.url), 'utf8'));
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const OWNER = 'owner-test-password';
let base, app, dir, cookie, owner, password;
const call = async (method, url, body, headers = {}) => {
  const raw = body instanceof Uint8Array;
  const r = await fetch(base + url, { method, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), headers: { ...(raw || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : await r.text() };
};
const R = '/r/istanbul';
const admin = (method, url, body) => call(method, url, body, { cookie });
const panel = (method, url, body) => call(method, `/api/owner/${url}`, body, { cookie: owner });
const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
const order = (over = {}) => call('POST', `${R}/api/orders`, { table: 7, method: 'place', items: [{ id: 'iskender', qty: 1 }, { id: 'lahmacun', qty: 2 }], expectedTotal: 128000, ...over });

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-test-'));
  app = createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  owner = cookieOf(await call('POST', '/api/setup', { code: app.platform.setupCode, login: 'Boss', password: OWNER }));
  password = (await panel('POST', 'restaurants', { name: 'Стамбул', slug: 'istanbul' })).body.password;
  Object.assign(app.platform.store('istanbul').menu, structuredClone(seed));
  cookie = cookieOf(await call('POST', '/api/login', { login: 'istanbul', password }));
});
after(() => { app.server.closeAllConnections(); app.server.close(); });

test('скидка считается и округляется до 100 сум', () => {
  assert.equal(finalPrice({ price: 80000, discount: 20 }), 64000);
  assert.equal(finalPrice({ price: 33000, discount: 15 }), 28100);
  assert.equal(finalPrice({ price: 8000, discount: 0 }), 8000);
});

test('сумму считает сервер, подменить её нельзя', async () => {
  const ok = await order();
  assert.equal(ok.status, 201);
  assert.equal(ok.body.total, 128000);
  assert.equal(ok.body.saved, 16000);
  const cheat = await order({ expectedTotal: 100 });
  assert.equal(cheat.status, 409);
  assert.equal(cheat.body.menuChanged, true);
});

test('кривые заказы отклоняются', async () => {
  for (const bad of [{ table: 0 }, { table: '7' }, { method: 'payme' }, { method: 'constructor' }, { items: [] }, { items: [{ id: 'iskender', qty: -1 }] }, { items: [{ id: 'iskender', qty: 1.5 }] }, { items: [null] }]) {
    assert.equal((await order(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await order({ items: [{ id: 'нет такого', qty: 1 }] })).status, 409);
});

test('заказ с оплатой на месте сразу на кухне, оплатить его из интернета нельзя', async () => {
  const { body } = await order();
  assert.equal(body.status, 'new');
  assert.equal(body.paid, false);
  assert.equal((await order()).body.number, body.number + 1);
  assert.equal((await call('POST', `${R}/api/orders/${body.id}/pay`, {})).status, 404);
  const seen = async () => (await admin('GET', `${R}/api/admin/orders`)).body.orders.find((o) => o.id === body.id);
  assert.equal((await seen()).table, 7);
  assert.equal((await admin('POST', `${R}/api/admin/paid/${body.id}`, { paid: true })).body.paid, true);
  assert.equal((await call('GET', `${R}/api/orders/${body.id}`)).body.paid, true);
  assert.equal((await admin('POST', `${R}/api/admin/paid/${body.id}`, { paid: false })).body.paid, false);
});

test('отменённый заказ виден гостю и уходит из открытых', async () => {
  const { body } = await order();
  assert.equal((await admin('POST', `${R}/api/admin/status/${body.id}`, { status: 'cancelled' })).status, 200);
  assert.equal((await call('GET', `${R}/api/orders/${body.id}`)).body.status, 'cancelled');
  for (const lang of ['ru', ...TRANSLATIONS]) assert.ok(TEXTS[lang].phase.cancelled[0], lang);
});

test('блюда в заказе зачёркиваются, время этапов сохраняется', async () => {
  const { body } = await order();
  const item = (dishId, ready) => admin('POST', `${R}/api/admin/item/${body.id}`, { dishId, ready });
  assert.deepEqual((await item('lahmacun', true)).body.ready, ['lahmacun']);
  assert.deepEqual((await item('lahmacun', true)).body.ready, ['lahmacun']);
  assert.deepEqual((await item('iskender', true)).body.ready, ['lahmacun', 'iskender']);
  assert.deepEqual((await item('lahmacun', false)).body.ready, ['iskender']);
  assert.equal((await item('adana', true)).status, 404);
  assert.equal((await call('GET', `${R}/api/orders/${body.id}`)).body.ready, undefined);
  const move = async (status) => (await admin('POST', `${R}/api/admin/status/${body.id}`, { status })).body.times;
  const cooking = (await move('cooking')).cooking;
  assert.deepEqual(Object.keys(await move('ready')), ['cooking', 'ready']);
  assert.deepEqual(await move('cooking'), { cooking });
  assert.deepEqual(await move('new'), {});
});

test('смена статуса сразу доходит до гостя и админки', async () => {
  const { body } = await order();
  const { body: other } = await order();
  assert.equal((await call('GET', `${R}/api/events?ids=чужой`)).status, 404);
  const listen = async (url, headers) => {
    const ctl = new AbortController();
    const reader = (await fetch(base + url, { headers, signal: ctl.signal })).body.getReader();
    return async () => { let s = ''; while (!s.includes('data: ')) s += Buffer.from((await reader.read()).value).toString(); ctl.abort(); return JSON.parse(s.split('data: ')[1]); };
  };
  const guest = await listen(`${R}/api/events?ids=${other.id},${body.id}`);
  const kitchen = await listen(`${R}/api/admin/events`, { cookie });
  await admin('POST', `${R}/api/admin/status/${body.id}`, { status: 'cooking' });
  assert.equal((await guest()).status, 'cooking');
  assert.equal((await kitchen()).status, 'cooking');
});

test('без входа админка закрыта, пароль подбирать нельзя', async () => {
  const doors = [['GET', `${R}/api/admin/orders`], ['GET', `${R}/api/admin/events`], ['GET', `${R}/api/admin/menu`], ['GET', `${R}/api/admin/settings`], ['GET', `${R}/api/admin/stats?period=day`], ['POST', `${R}/api/admin/paid/x`], ['POST', `${R}/api/admin/item/x`], ['PUT', `${R}/api/admin/images/logo`], ['POST', `${R}/api/admin/password`], ['GET', '/api/owner/restaurants'], ['POST', '/api/owner/restaurants'], ['PUT', '/api/owner/restaurants/istanbul'], ['POST', '/api/owner/restaurants/istanbul/password'], ['POST', `${R}/api/admin/dishes`], ['PUT', `${R}/api/admin/dishes/adana`], ['DELETE', `${R}/api/admin/dishes/adana`], ['PUT', `${R}/api/admin/photos/adana`], ['PUT', `${R}/api/admin/settings`], ['POST', `${R}/api/admin/status/x`]];
  for (const [m, u] of doors) assert.equal((await call(m, u, m === 'GET' ? undefined : {})).status, 401, `${m} ${u}`);
  for (let i = 0; i < 8; i++) assert.equal((await call('POST', '/api/login', { login: 'istanbul', password: `wrong${i}` })).status, 401);
  assert.equal((await call('POST', '/api/login', { login: ' Istanbul', password })).status, 429);
});

test('меню редактируется, закончившееся блюдо заказать нельзя', async () => {
  const dish = { name: 'Симит', category: 'Выпечка', price: 10000, discount: 10, ingredients: ['Кунжут'] };
  const made = await admin('POST', `${R}/api/admin/dishes`, dish);
  assert.equal(made.status, 201);
  assert.equal(made.body.finalPrice, 9000);
  assert.ok((await call('GET', `${R}/api/menu`)).body.categories.includes('Выпечка'));
  await admin('PUT', `${R}/api/admin/dishes/${made.body.id}`, { ...dish, available: false });
  assert.equal((await order({ items: [{ id: made.body.id, qty: 1 }], expectedTotal: 9000 })).status, 409);
  assert.equal((await admin('POST', `${R}/api/admin/dishes`, { ...dish, price: -5 })).status, 400);
  assert.equal((await admin('POST', `${R}/api/admin/dishes`, { ...dish, discount: 100 })).status, 400);
  assert.equal((await admin('DELETE', `${R}/api/admin/dishes/${made.body.id}`)).status, 200);
});

test('комментарий к заказу доходит до админки, слишком длинный отклоняется', async () => {
  const { body } = await order({ comment: '  без лука,\n поострее  ' });
  const seen = (await admin('GET', `${R}/api/admin/orders`)).body.orders.find((o) => o.id === body.id);
  assert.equal(seen.comment, 'без лука, поострее');
  assert.equal((await order({ comment: 'я'.repeat(201) })).status, 400);
  assert.equal((await order()).status, 201);
});

test('метка и переводы блюда сохраняются, чужая метка отклоняется', async () => {
  const dish = { name: 'Симит', category: 'Выпечка', price: 10000, badge: 'hit', tr: { uz: { name: 'Simit', ingredients: ['Kunjut', ' '] }, de: { name: 'Simit' } }, categoryName: { uz: 'Pishiriqlar', en: 'Bakery' } };
  const { body: made } = await admin('POST', `${R}/api/admin/dishes`, dish);
  const menu = (await call('GET', `${R}/api/menu`)).body;
  const saved = menu.dishes.find((d) => d.id === made.id);
  assert.equal(saved.badge, 'hit');
  assert.deepEqual(saved.tr, { uz: { name: 'Simit', description: '', ingredients: ['Kunjut'] }, en: { name: '', description: '', ingredients: [] } });
  assert.deepEqual(menu.categoryNames['Выпечка'], { uz: 'Pishiriqlar', en: 'Bakery' });
  // Скидку в списке меняют без перевода категории, он не должен пропасть.
  await admin('PUT', `${R}/api/admin/dishes/${made.id}`, { ...saved, discount: 10 });
  const after = (await call('GET', `${R}/api/menu`)).body;
  assert.equal(after.dishes.find((d) => d.id === made.id).tr.uz.name, 'Simit');
  assert.deepEqual(after.categoryNames['Выпечка'], menu.categoryNames['Выпечка']);
  assert.equal((await admin('POST', `${R}/api/admin/dishes`, { ...dish, badge: 'new' })).status, 400);
  await admin('DELETE', `${R}/api/admin/dishes/${made.id}`);
});

test('всё меню и все надписи переведены', () => {
  for (const d of seed.dishes) {
    assert.ok(seed.categories.includes(d.category), d.id);
    assert.ok(!d.badge || BADGES.includes(d.badge), d.id);
    for (const lang of TRANSLATIONS) {
      assert.ok(d.tr[lang].name && d.tr[lang].description, `${d.id} ${lang}`);
      assert.equal(d.tr[lang].ingredients.length, d.ingredients.length, `${d.id} ${lang}`);
    }
  }
  for (const c of seed.categories) for (const lang of TRANSLATIONS) assert.ok(seed.categoryNames[c][lang], `${c} ${lang}`);
  const shape = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v);
  const keys = (lang) => { const { errors, units, ...rest } = TEXTS[lang]; return shape(rest); };
  assert.deepEqual(Object.keys(LANGS), ['ru', ...TRANSLATIONS]);
  for (const lang of TRANSLATIONS) {
    assert.deepEqual(keys(lang), keys('ru'), lang);
    assert.deepEqual(Object.keys(TEXTS[lang].badge).sort(), [...BADGES].sort());
  }
  assert.deepEqual(shape(TEXTS.uz.errors), shape(TEXTS.en.errors));
});

test('у ошибок заказа есть код, по нему страница показывает перевод', async () => {
  const gone = await order({ items: [{ id: 'нет такого', qty: 1 }] });
  const codes = [(await order({ table: 0 })).body.code, gone.body.code, (await order({ expectedTotal: 1 })).body.code];
  assert.deepEqual(codes, ['table', 'gone', 'prices']);
  assert.equal(gone.body.dishId, 'нет такого');
  for (const code of codes) for (const lang of TRANSLATIONS) assert.ok(TEXTS[lang].errors[code], `${code} ${lang}`);
});

test('название ресторана меняется и видно гостю', async () => {
  assert.equal((await admin('PUT', `${R}/api/admin/settings`, { restaurantName: '  ' })).status, 400);
  await admin('PUT', `${R}/api/admin/settings`, { restaurantName: 'Босфор' });
  assert.equal((await call('GET', `${R}/api/menu`)).body.restaurant, 'Босфор');
});

test('фото принимается только настоящее', async () => {
  const ok = await admin('PUT', `${R}/api/admin/photos/adana`, PNG);
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', `${R}/${ok.body.photo}`)).headers.get('content-type'), 'image/png');
  assert.equal((await admin('PUT', `${R}/api/admin/photos/adana`, new Uint8Array(Buffer.from('<svg onload=alert(1)>........')))).status, 400);
});

test('служебные файлы наружу не отдаются', async () => {
  for (const u of ['/..%2fdata%2fplatform.json', `${R}/photos/..%2forders.json`, `${R}/photos/..%2f..%2f..%2fplatform.json`, `${R}/..%2forders.json`, '/r/..%2f..%2fplatform.json', '/r/../platform.json', '/..%5cserver.js', '/data/platform.json', '/owner.html', '/%E0%A4%A']) {
    assert.ok([400, 404].includes((await call('GET', u)).status), u);
  }
});

// ---------- много ресторанов ----------

test('рестораны не видят данные друг друга', async () => {
  const made = await panel('POST', 'restaurants', { name: 'Кофейня', slug: 'Coffee', login: 'anna' });
  assert.equal(made.status, 201);
  assert.equal(made.body.restaurant.slug, 'coffee');
  const other = cookieOf(await call('POST', '/api/login', { login: 'Anna', password: made.body.password }));
  const { body } = await order();
  // Вход в кофейню не открывает «Стамбул», даже если подставить её куки по чужому адресу.
  for (const [m, u] of [['GET', 'orders'], ['GET', 'settings'], ['POST', `status/${body.id}`], ['DELETE', 'dishes/adana']]) assert.equal((await call(m, `${R}/api/admin/${u}`, m === 'POST' ? { status: 'done' } : undefined, { cookie: other })).status, 401, u);
  assert.equal((await call('GET', '/api/owner/restaurants', undefined, { cookie: other })).status, 401);
  assert.equal((await call('GET', '/r/coffee/api/admin/orders', undefined, { cookie: other })).body.places, undefined);
  // Чужой заказ не найти ни гостю, ни админу, а нумерация и фото у каждого свои.
  assert.equal((await call('GET', `/r/coffee/api/orders/${body.id}`)).status, 404);
  assert.equal((await call('GET', `/r/coffee/api/events?ids=${body.id}`)).status, 404);
  assert.equal((await call('POST', `/r/coffee/api/admin/status/${body.id}`, { status: 'done' }, { cookie: other })).status, 404);
  assert.deepEqual((await call('GET', '/r/coffee/api/admin/orders', undefined, { cookie: other })).body.orders, []);
  const { photo } = (await admin('PUT', `${R}/api/admin/photos/adana`, PNG)).body;
  assert.equal((await call('GET', `/r/coffee/${photo}`)).status, 404);
});

test('у нового ресторана пустое меню и свой вид', async () => {
  await panel('POST', 'restaurants', { name: 'Плов № 1 <b>', slug: 'plov' });
  const menu = (await call('GET', '/r/plov/api/menu')).body;
  assert.deepEqual([menu.dishes, menu.categories, menu.look.ornament, Object.keys(menu.methods)], [[], [], '', ['place']]);
  const page = (await call('GET', '/r/plov/')).body;
  assert.match(page, /<title>Плов № 1 &#60;b&#62;: меню<\/title>/);
  assert.doesNotMatch(page, /турецк|<b>|og:image|<!--head-->/i);
  assert.equal((await call('GET', '/r/plov/menu.js')).status, 200);
});

test('вид меняется в админке и сразу попадает на страницу', async () => {
  const saved = await admin('PUT', `${R}/api/admin/settings`, { color: '#8A2A2A', description: 'Кухня "у моря"', ornament: 'istanbul' });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.color, '#8a2a2a');
  const { body: { cover } } = await admin('PUT', `${R}/api/admin/images/cover`, PNG);
  const page = (await call('GET', `${R}/`)).body;
  assert.match(page, /--main: #8a2a2a/);
  assert.match(page, /content="Кухня &#34;у моря&#34;"/);
  assert.ok(page.includes(`<meta property="og:image" content="${base}${R}/${cover}">`));
  assert.equal((await admin('DELETE', `${R}/api/admin/images/cover`)).body.cover, '');
  for (const bad of [{ color: 'red;}' }, { color: '#fff' }, { ornament: 'constructor' }, { restaurantName: '' }, { description: 'я'.repeat(201) }]) assert.equal((await admin('PUT', `${R}/api/admin/settings`, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await admin('PUT', `${R}/api/admin/images/config`, PNG)).status, 404);
  // Бледный цвет темнеет, иначе белые надписи на кнопках не прочитать.
  assert.notEqual(readable('#ffe066'), '#ffe066');
  assert.equal(palette('#1a3a8f')['--main'], '#1a3a8f');
});

test('отключённый ресторан закрыт для гостей, админка остаётся', async () => {
  const off = await panel('PUT', 'restaurants/istanbul', { active: false, paidUntil: '2020-01-31' });
  assert.deepEqual([off.body.active, off.body.expired], [false, true]);
  assert.equal((await call('GET', `${R}/`)).status, 403);
  assert.equal((await call('GET', `${R}/api/menu`)).body.code, 'closed');
  assert.equal((await order()).status, 403);
  assert.equal((await admin('GET', `${R}/api/admin/orders`)).body.active, false);
  await panel('PUT', 'restaurants/istanbul', { active: true, paidUntil: '' });
  assert.equal((await order()).status, 201);
  for (const lang of TRANSLATIONS) assert.ok(TEXTS[lang].errors.closed && TEXTS[lang].errors.many, lang);
});

test('на неверной ссылке понятная страница, а не код ошибки', async () => {
  for (const u of ['/adminka', '/r/net-takogo/', '/r/net-takogo/admin']) {
    const page = await call('GET', u);
    assert.equal(page.status, 404, u);
    assert.match(page.body, /Такого меню нет/, u);
  }
  assert.match((await call('GET', '/')).body, /QR-код[^]*href="\/admin"/);
});

test('кривые данные ресторана отклоняются', async () => {
  for (const slug of ['', 'а', 'x', '../x', 'a b', '-ab', 'con', 'ab/cd']) assert.equal((await panel('POST', 'restaurants', { name: 'Кафе', slug })).status, 400, slug);
  assert.equal((await panel('POST', 'restaurants', { name: 'Кафе', slug: 'istanbul' })).status, 409);
  for (const bad of [{ tables: 0 }, { tables: 1.5 }, { paidUntil: '31.12.2026' }, { paidUntil: '2026-13-40' }, { login: ' ' }]) assert.equal((await panel('PUT', 'restaurants/istanbul', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await panel('PUT', 'restaurants/nope', { tables: 5 })).status, 404);
});

test('смена пароля закрывает старые входы, пароли не лежат открытым текстом', async () => {
  const { body: made } = await panel('POST', 'restaurants', { name: 'Чайхана', slug: 'chay' });
  const login = async (word) => call('POST', '/api/login', { login: 'chay', password: word });
  const [one, two] = [cookieOf(await login(made.password)), cookieOf(await login(made.password))];
  const seen = async (c) => (await call('GET', '/r/chay/api/admin/orders', undefined, { cookie: c })).status;
  const next = 'chay-test-password';
  assert.equal((await call('POST', '/r/chay/api/admin/password', { current: 'не тот', next }, { cookie: one })).status, 400);
  assert.equal((await call('POST', '/r/chay/api/admin/password', { current: made.password, next: 'мало' }, { cookie: one })).status, 400);
  assert.equal((await call('POST', '/r/chay/api/admin/password', { current: made.password, next }, { cookie: one })).status, 200);
  assert.deepEqual([await seen(one), await seen(two), (await login(made.password)).status, (await login(next)).status], [200, 401, 401, 200]);
  const reset = (await panel('POST', 'restaurants/chay/password', {})).body.password;
  assert.deepEqual([await seen(one), (await login(next)).status, (await login(reset)).status], [401, 401, 200]);
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'latin1')).join('\n');
  for (const word of [password, OWNER, next, reset, made.password]) assert.ok(!files.includes(word));
});

test('пароль владельца создаётся один раз и только с кодом', async () => {
  assert.deepEqual((await call('GET', '/api/login')).body, { setup: false, to: null });
  assert.equal((await call('POST', '/api/setup', { code: '', login: 'другой', password: 'другой пароль' })).status, 409);
  const fresh = new Platform({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'menu-new-')) });
  await assert.rejects(fresh.createOwner('не тот код', 'admin', OWNER), { status: 403 });
  await assert.rejects(fresh.createOwner(fresh.setupCode, 'admin', 'мало'), { status: 400 });
  await assert.rejects(fresh.createOwner(fresh.setupCode, ' ', OWNER), { status: 400 });
  assert.equal(await fresh.signIn('admin', OWNER), null);
  await fresh.createOwner(fresh.setupCode, 'admin', OWNER);
  assert.equal(await fresh.signIn(' ADMIN ', OWNER), 'owner');
  assert.equal(await fresh.signIn('admin', ''), null);
});

test('вход один для всех: владелец видит все рестораны, сотрудник только свой', async () => {
  const { body: made } = await panel('POST', 'restaurants', { name: 'Вход', slug: 'vhod', login: 'zara' });
  const enter = async (login, word) => call('POST', '/api/login', { login, password: word });
  const [boss, staff] = [await enter('boss', OWNER), await enter('zara', made.password)];
  assert.deepEqual([boss.body.to, staff.body.to], ['/owner', '/r/vhod/admin']);
  assert.deepEqual([(await enter('boss', made.password)).status, (await enter('zara', OWNER)).status, (await enter('нет такого', OWNER)).status], [401, 401, 401]);
  const see = async (who, slug) => call('GET', `/r/${slug}/api/admin/orders`, undefined, { cookie: cookieOf(who) });
  assert.deepEqual([(await see(boss, 'vhod')).status, (await see(boss, 'istanbul')).status, (await see(staff, 'vhod')).status, (await see(staff, 'istanbul')).status], [200, 200, 200, 401]);
  assert.ok((await see(boss, 'vhod')).body.places.some((p) => p.slug === 'istanbul'));
  assert.equal((await call('GET', '/api/login', undefined, { cookie: cookieOf(staff) })).body.to, '/r/vhod/admin');
  // Один логин не может вести в две админки.
  for (const login of ['Zara', 'BOSS']) assert.equal((await panel('POST', 'restaurants', { name: 'Дубль', slug: 'dubl', login })).status, 409, login);
  assert.equal((await panel('PUT', 'restaurants/istanbul', { login: 'zara' })).status, 409);
  assert.equal((await panel('PUT', 'restaurants/vhod', { login: 'zara' })).status, 200);
  await call('POST', '/api/logout', {}, { cookie: cookieOf(staff) });
  assert.equal((await see(staff, 'vhod')).status, 401);
  assert.match((await call('GET', '/admin')).body, /login\.js/);
});

test('без паролей можно войти только с этого компьютера', async () => {
  const free = createApp({ dataDir: dir, open: true });
  await new Promise((r) => free.server.listen(0, '127.0.0.1', r));
  const { port } = free.server.address();
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/login`)).json()).places[0].slug, 'istanbul');
  assert.equal((await call('GET', '/api/login')).body.places, undefined); // список ресторанов чужим не показываем
  const ask = (url, headers = {}) => new Promise((ok, no) => http.get({ port, host: '127.0.0.1', path: url, headers }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
  for (const url of ['/api/owner/restaurants', `${R}/api/admin/orders`]) {
    assert.equal(await ask(url), 200, url);
    assert.equal(await ask(url, { Host: 'menu.example' }), 401, url); // туннель или чужой сайт, который притворился местным
    assert.equal(await ask(url, { 'X-Forwarded-For': '203.0.113.5' }), 401, url);
    assert.equal((await call('GET', url)).status, 401, url); // обычный запуск по-прежнему закрыт
  }
  free.server.close();
});

test('сводка считает заказы за сегодня без отменённых', async () => {
  await panel('POST', 'restaurants', { name: 'Сводка', slug: 'svodka' });
  const store = app.platform.store('svodka');
  Object.assign(store.menu, structuredClone(seed));
  const make = () => store.createOrder({ table: 1, method: 'place', items: [{ id: 'iskender', qty: 1 }], expectedTotal: 64000 });
  const [, second, third, old] = [make(), make(), make(), make()];
  store.setStatus(second.id, 'cooking');
  store.setStatus(third.id, 'cancelled');
  store.setStatus(old.id, 'done');
  old.placedAt -= 48 * 60 * 60 * 1000;
  const { today } = (await panel('GET', 'restaurants')).body.restaurants.find((r) => r.slug === 'svodka');
  assert.deepEqual(today, { orders: 2, total: 128000, waiting: 1 });
});

test('дашборд считает день, неделю, месяц и год и сравнивает с прошлым', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 14, 15, 30) }); // среда, 14 октября
  const fresh = new Platform({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'menu-dash-')) });
  await fresh.create({ name: 'Дашборд', slug: 'dash' });
  const store = fresh.store('dash');
  Object.assign(store.menu, structuredClone(seed));
  const add = (month, day, hour, id, qty, status = 'done') => {
    const price = finalPrice(seed.dishes.find((d) => d.id === id));
    const o = store.createOrder({ table: id === 'cay' ? 1 : 2, method: 'place', items: [{ id, qty }], expectedTotal: price * qty });
    const at = new Date(2026, month - 1, day, hour).getTime();
    Object.assign(o, { placedAt: at, status, times: { ready: at + 12 * 60_000 } });
    return price * qty;
  };
  const empty = store.stats('month');
  assert.deepEqual([empty.now, empty.before, empty.points.length, empty.dishes, empty.earlier], [{ orders: 0, total: 0, average: 0, minutes: null }, null, 31, [], false]);

  const today = add(10, 14, 13, 'cay', 2) + add(10, 14, 9, 'iskender', 1);
  add(10, 14, 10, 'cay', 5, 'cancelled');
  assert.equal(store.stats('day').before, null); // вчера ресторан ещё не работал
  const yesterday = add(10, 13, 12, 'cay', 1);
  add(10, 13, 20, 'cay', 9); // вчера вечером: сейчас 15:30, поэтому в сравнение не входит
  add(9, 1, 12, 'cay', 3);
  const s = store.stats('day');
  assert.deepEqual([s.now.orders, s.now.total, s.now.minutes, s.before.total, s.cancelled.orders, s.unpaid.orders, s.perOrder], [2, today, 12, yesterday, 1, 2, 1.5]);
  assert.deepEqual([s.points.length, s.points[13].orders, s.hours[9], s.tables[0].table, s.earlier], [24, 1, 1, 2, true]);
  assert.deepEqual(s.dishes.map((d) => [d.id, d.qty, d.before]), [['cay', 2, 1], ['iskender', 1, 0]]);
  assert.equal(s.saved, 16000);
  assert.ok(s.rare.length === 4 && s.rare.every((d) => d.qty === 0));
  assert.equal(s.categories.reduce((a, c) => a + c.total, 0), today);

  assert.deepEqual([store.stats('day', 1).now.orders, store.stats('day', 1).before.orders], [2, 0]); // прошедший день целиком
  const week = store.stats('week');
  assert.deepEqual([new Date(week.from).getDate(), week.points.length, week.now.orders], [12, 7, 4]); // неделя с понедельника
  assert.deepEqual([store.stats('month').now.orders, store.stats('month', 1).now.orders, store.stats('month').before.orders], [4, 1, 1]);
  const year = store.stats('year');
  assert.deepEqual([year.points.length, year.points[8].orders, year.points[9].orders, year.before], [12, 1, 4, null]);
  for (const bad of [['days'], ['constructor'], ['day', -1], ['day', 1.5]]) assert.throws(() => store.stats(...bad), { status: 400 });
});

test('статистика доступна через сервер', async () => {
  assert.equal((await admin('GET', `${R}/api/admin/stats?period=month`)).body.period, 'month');
  assert.equal((await admin('GET', `${R}/api/admin/stats?period=week&back=2`)).body.back, 2);
  assert.equal((await admin('GET', `${R}/api/admin/stats?days=7`)).status, 400);
});

test('слишком много заказов подряд с одного адреса не принимаем', async () => {
  await panel('POST', 'restaurants', { name: 'Бар', slug: 'bar' });
  Object.assign(app.platform.store('bar').menu, structuredClone(seed));
  let last;
  for (let i = 0; i < 41; i++) last = await call('POST', '/r/bar/api/orders', { table: 1, method: 'place', items: [{ id: 'iskender', qty: 1 }], expectedTotal: 64000 });
  assert.deepEqual([last.status, last.body.code], [429, 'many']);
  assert.equal((await order()).status, 201);
});

test('копия данных делается раз в день, старые убираются', () => {
  const day = (n) => `2026-01-${String(n).padStart(2, '0')}`;
  for (let i = 1; i <= 16; i++) assert.equal(app.platform.backup(day(i)), day(i));
  assert.equal(app.platform.backup(day(16)), null);
  assert.deepEqual([app.platform.backups().length, app.platform.backups()[0], app.platform.backups().at(-1)], [14, day(16), day(3)]);
  const copy = path.join(dir, 'backups', day(16));
  const original = path.join(dir, 'restaurants', 'istanbul');
  for (const f of ['menu.json', 'orders.json', 'config.json']) assert.deepEqual(fs.readFileSync(path.join(copy, 'restaurants', 'istanbul', f)), fs.readFileSync(path.join(original, f)));
  assert.deepEqual(fs.readdirSync(path.join(copy, 'restaurants', 'istanbul', 'photos')), fs.readdirSync(path.join(original, 'photos')));
  // Копия открывается как обычная папка с данными.
  assert.equal(new Platform({ dataDir: copy }).list().length, app.platform.list().length);
});

test('данные прежней версии переезжают в /r/istanbul без потерь', async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-old-'));
  const paid = { id: 'a1', number: 1, table: 7, items: [], total: 5000, saved: 0, method: 'payme', test: true, status: 'new', createdAt: 1, paidAt: 2, doneAt: null };
  const files = { config: { restaurantName: 'Босфор', adminPassword: 'old-test-password' }, menu: { categories: ['Чай'], dishes: [{ id: 'cay', category: 'Чай', name: 'Чай', price: 5000, discount: 0, available: true, photo: '/photos/x.png', ingredients: [] }] }, orders: { nextNumber: 2, list: [paid] } };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(old, `${name}.json`), JSON.stringify(data));
  fs.mkdirSync(path.join(old, 'photos'));
  fs.writeFileSync(path.join(old, 'photos', 'x.png'), PNG);
  for (let start = 0; start < 2; start++) { // повторный запуск ничего не портит
    const moved = new Platform({ dataDir: old });
    const store = moved.store('istanbul');
    assert.equal(moved.list()[0].name, 'Босфор');
    assert.equal(await moved.signIn('istanbul', 'old-test-password'), 'r:istanbul');
    assert.deepEqual(store.orders, files.orders);
    assert.equal(store.publicMenu().dishes[0].photo, 'photos/x.png');
    assert.equal(store.look().ornament, 'istanbul');
    assert.ok(fs.existsSync(path.join(store.disk.photoDir, 'x.png')));
  }
  assert.ok(fs.existsSync(path.join(old, 'before-platform', 'menu.json')));
  assert.ok(!fs.readdirSync(old, { recursive: true }).some((f) => f.endsWith('.json') && fs.readFileSync(path.join(old, f), 'utf8').includes('old-test-password')));
});

test('QR-код совпадает с кодом другой библиотеки', () => {
  // Отпечатки получены библиотекой qrcode для Python при тех же ссылке, уровне M и маске.
  const samples = [
    ['https://menu.example/r/istanbul/?table=7', 2, '69f4781473d7cd5e302d745110c0c55629234d558d4ac40329f77fc892c75714'],
    ['https://menu.example/r/a-long-restaurant-name-in-the-old-town/?table=128&from=card-on-the-table-near-the-window-1', 5, '1cc49f7de1d8ff9b80262373f767d72e79ce3095334900a320fb548d2a373c96'],
  ];
  for (const [text, mask, print] of samples) assert.equal(crypto.createHash('sha256').update(qr(text, mask).map((row) => row.map(Number).join('')).join('\n')).digest('hex'), print, text);
  assert.throws(() => qr('a'.repeat(214)));
});

test('готовый стиль меняет цвета и шрифт меню, чужой не принимаем', async () => {
  await panel('POST', 'restaurants', { name: 'Уголь', slug: 'coal' });
  const save = (body) => call('PUT', '/r/coal/api/admin/settings', body, { cookie: owner });
  const saved = (await save({ style: 'coal' })).body;
  assert.deepEqual([saved.style, saved.color], ['coal', STYLES.coal.color]);
  const page = (await call('GET', '/r/coal/')).body;
  assert.match(page, /--paper: #0a0908/);
  assert.match(page, /family=Golos\+Text:wght@400;500;600&amp;family=Tenor\+Sans/);
  assert.match(page, /href="skins\.css"/);
  assert.equal((await call('GET', '/r/coal/skins.css')).status, 200);
  assert.match((await call('GET', '/r/coal/admin')).body, /--paper: (?!#0a0908)/); // админка остаётся светлой
  assert.equal((await call('GET', '/r/coal/api/menu')).body.look.style, 'coal');
  assert.doesNotMatch((await call('GET', `${R}/`)).body, /skins\.css/);
  for (const bad of ['constructor', 'neon', null]) assert.equal((await save({ style: bad })).status, 400, String(bad));
  assert.equal((await save({ style: '' })).body.style, '');
  for (const [id, s] of Object.entries(STYLES)) if (id) assert.ok(SKINS[id] && s.vars['--paper'] && s.fonts, id);
});

test('запись на столик: стол занят два часа, чужие имена не видны', async () => {
  const book = (over) => call('POST', `${R}/api/bookings`, { date: dayFrom(1), time: '19:00', guests: 2, name: 'Аня', phone: '+998 90 000 00 00', ...over });
  assert.equal((await call('GET', `${R}/api/booking`)).status, 403);
  assert.equal((await book()).status, 403);
  assert.equal((await call('GET', `${R}/api/menu`)).body.booking, false);
  const on = await admin('PUT', `${R}/api/admin/settings`, { booking: true, openFrom: '18:00', openTo: '21:00', hall: [2, 4] });
  assert.deepEqual([on.body.booking, on.body.hall], [true, [2, 4]]);

  const first = await book();
  assert.equal(first.status, 201);
  assert.deepEqual([first.body.table, first.body.status, first.body.phone], [1, 'new', undefined]);
  const free = (await call('GET', `${R}/api/booking`)).body;
  const busy = (time) => free.days.find((d) => d.date === dayFrom(1)).times.find((t) => t.time === time).busy;
  assert.deepEqual([busy('18:00'), busy('20:30'), busy('21:00')], [[1], [1], []]);
  assert.doesNotMatch(JSON.stringify(free), /Аня|998/);

  assert.equal((await book({ time: '20:00' })).body.table, 2); // маленький стол занят, пересаживаем за большой
  const full = await book({ time: '19:30' });
  assert.deepEqual([full.status, full.body.code], [409, 'taken']);
  assert.equal((await book({ table: 1, time: '21:00', guests: 3 })).body.code, 'taken'); // за двухместный втроём не сесть

  const list = (await admin('GET', `${R}/api/admin/bookings`)).body.bookings;
  assert.deepEqual(list.map((b) => [b.time, b.name, b.phone]), [['19:00', 'Аня', '+998 90 000 00 00'], ['20:00', 'Аня', '+998 90 000 00 00']]);
  assert.equal((await call('GET', `${R}/api/admin/bookings`)).status, 401);
  assert.equal((await admin('POST', `${R}/api/admin/booking/${first.body.id}`, { status: 'confirmed' })).body.status, 'confirmed');
  assert.equal((await call('GET', `${R}/api/bookings/${first.body.id}`)).body.status, 'confirmed');
  assert.equal((await call('POST', `${R}/api/bookings/${first.body.id}/cancel`, {})).body.status, 'cancelled');
  assert.equal((await book({ time: '19:30' })).body.table, 1);
  // Стол уже у других гостей, отменённую запись на него не вернуть.
  assert.equal((await admin('POST', `${R}/api/admin/booking/${first.body.id}`, { status: 'new' })).status, 409);
  assert.equal((await admin('POST', `${R}/api/admin/booking/${first.body.id}`, { status: 'gone' })).status, 400);
});

test('кривые записи и настройки отклоняются, шлют записи не без конца', async () => {
  await panel('POST', 'restaurants', { name: 'Зал', slug: 'zal' });
  const save = (body) => call('PUT', '/r/zal/api/admin/settings', body, { cookie: owner });
  await save({ booking: true, openFrom: '12:00', openTo: '22:00', hall: Array(12).fill(4) });
  const book = (over) => call('POST', '/r/zal/api/bookings', { date: dayFrom(2), time: '19:00', guests: 2, name: 'Аня', phone: '900000000', ...over });
  for (const bad of [{ guests: 0 }, { guests: 9 }, { guests: '2' }, { name: '' }, { phone: '123' }, { phone: 'позвони мне' }, { date: dayFrom(-1) }, { date: dayFrom(40) }, { date: 'завтра' }, { time: '19:10' }, { time: '23:00' }, { table: 0 }, { table: 99 }, { table: '1' }]) assert.ok([400, 409].includes((await book(bad)).status), JSON.stringify(bad));
  for (const bad of [{ hall: [] }, { hall: [0] }, { hall: '2, 4' }, { hall: [2.5] }, { openFrom: '12:10' }, { openFrom: '23:00' }, { openTo: '11:00' }]) assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await book()).status);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 201, 429]);
});

test('прошедшее время на сегодня не предлагаем', () => {
  const hours = { openFrom: '18:00', openTo: '20:00' };
  const at = (h, m) => openDays([], hours, new Date(2026, 5, 10, h, m));
  assert.deepEqual(at(18, 20)[0], { date: '2026-06-10', times: ['18:30', '19:00', '19:30', '20:00'].map((time) => ({ time, busy: [] })) });
  assert.equal(at(20, 0)[0].date, '2026-06-11');
  assert.equal(at(9, 0).length, 14);
});
