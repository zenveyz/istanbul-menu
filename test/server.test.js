import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { finalPrice } from '../lib/store.js';

let base, app, dir, cookie;
const call = async (method, url, body, headers = {}) => {
  const raw = body instanceof Uint8Array;
  const r = await fetch(base + url, { method, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), headers: { ...(raw || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : await r.text() };
};
const admin = (method, url, body) => call(method, url, body, { cookie });
const order = (over = {}) => call('POST', '/api/orders', { table: 7, method: 'payme', items: [{ id: 'iskender', qty: 1 }, { id: 'lahmacun', qty: 2 }], expectedTotal: 128000, ...over });

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-test-'));
  app = createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  const r = await call('POST', '/api/admin/login', { password: app.store.config.adminPassword });
  cookie = r.headers.get('set-cookie').split(';')[0];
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
  for (const bad of [{ table: 0 }, { table: '7' }, { method: 'cash' }, { method: 'constructor' }, { items: [] }, { items: [{ id: 'iskender', qty: -1 }] }, { items: [{ id: 'iskender', qty: 1.5 }] }, { items: [null] }]) {
    assert.equal((await order(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await order({ items: [{ id: 'нет такого', qty: 1 }] })).status, 409);
});

test('в админку попадает только оплаченный заказ, повторная оплата номер не меняет', async () => {
  const { body } = await order();
  const seen = async () => (await admin('GET', '/api/admin/orders')).body.orders.find((o) => o.id === body.id);
  assert.equal(await seen(), undefined);
  assert.equal((await admin('POST', `/api/admin/status/${body.id}`, { status: 'cooking' })).status, 409);
  const first = await call('POST', `/api/orders/${body.id}/pay`, {});
  const again = await call('POST', `/api/orders/${body.id}/pay`, {});
  assert.equal(first.body.status, 'new');
  assert.equal(again.body.number, first.body.number);
  assert.equal((await seen()).table, 7);
});

test('смена статуса сразу доходит до гостя и админки', async () => {
  const { body } = await order();
  const { body: other } = await order();
  assert.equal((await call('GET', '/api/events?ids=чужой')).status, 404);
  await call('POST', `/api/orders/${body.id}/pay`, {});
  const listen = async (url, headers) => {
    const ctl = new AbortController();
    const reader = (await fetch(base + url, { headers, signal: ctl.signal })).body.getReader();
    return async () => { let s = ''; while (!s.includes('data: ')) s += Buffer.from((await reader.read()).value).toString(); ctl.abort(); return JSON.parse(s.split('data: ')[1]); };
  };
  const guest = await listen(`/api/events?ids=${other.id},${body.id}`);
  const kitchen = await listen('/api/admin/events', { cookie });
  await admin('POST', `/api/admin/status/${body.id}`, { status: 'cooking' });
  assert.equal((await guest()).status, 'cooking');
  assert.equal((await kitchen()).status, 'cooking');
});

test('без входа админка закрыта, пароль подбирать нельзя', async () => {
  const doors = [['GET', '/api/admin/orders'], ['GET', '/api/admin/events'], ['POST', '/api/admin/dishes'], ['PUT', '/api/admin/dishes/adana'], ['DELETE', '/api/admin/dishes/adana'], ['PUT', '/api/admin/photos/adana'], ['PUT', '/api/admin/settings'], ['POST', '/api/admin/status/x']];
  for (const [m, u] of doors) assert.equal((await call(m, u, m === 'GET' ? undefined : {})).status, 401, `${m} ${u}`);
  for (let i = 0; i < 8; i++) assert.equal((await call('POST', '/api/admin/login', { password: `wrong${i}` })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: app.store.config.adminPassword })).status, 429);
});

test('меню редактируется, закончившееся блюдо заказать нельзя', async () => {
  const dish = { name: 'Симит', category: 'Выпечка', price: 10000, discount: 10, ingredients: ['Кунжут'] };
  const made = await admin('POST', '/api/admin/dishes', dish);
  assert.equal(made.status, 201);
  assert.equal(made.body.finalPrice, 9000);
  assert.ok((await call('GET', '/api/menu')).body.categories.includes('Выпечка'));
  await admin('PUT', `/api/admin/dishes/${made.body.id}`, { ...dish, available: false });
  assert.equal((await order({ items: [{ id: made.body.id, qty: 1 }], expectedTotal: 9000 })).status, 409);
  assert.equal((await admin('POST', '/api/admin/dishes', { ...dish, price: -5 })).status, 400);
  assert.equal((await admin('POST', '/api/admin/dishes', { ...dish, discount: 100 })).status, 400);
  assert.equal((await admin('DELETE', `/api/admin/dishes/${made.body.id}`)).status, 200);
});

test('название ресторана меняется и видно гостю', async () => {
  assert.equal((await admin('PUT', '/api/admin/settings', { restaurantName: '  ' })).status, 400);
  await admin('PUT', '/api/admin/settings', { restaurantName: 'Босфор' });
  assert.equal((await call('GET', '/api/menu')).body.restaurant, 'Босфор');
});

test('фото принимается только настоящее', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const ok = await admin('PUT', '/api/admin/photos/adana', new Uint8Array(png));
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', ok.body.photo)).headers.get('content-type'), 'image/png');
  assert.equal((await admin('PUT', '/api/admin/photos/adana', new Uint8Array(Buffer.from('<svg onload=alert(1)>........')))).status, 400);
});

test('служебные файлы наружу не отдаются', async () => {
  for (const u of ['/..%2fdata%2fconfig.json', '/photos/..%2fconfig.json', '/..%5cserver.js', '/data/config.json', '/%E0%A4%A']) {
    assert.ok([400, 404].includes((await call('GET', u)).status), u);
  }
});
