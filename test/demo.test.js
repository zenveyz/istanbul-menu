import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../demo/build.js';

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-demo-'));
build(out);
const { createBackend } = await import(pathToFileURL(path.join(out, 'demo', 'backend.js')));
const seed = JSON.parse(fs.readFileSync(path.join(out, 'seed', 'menu.json'), 'utf8'));
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const wish = { table: 7, method: 'click', items: [{ id: 'iskender', qty: 1 }], expectedTotal: 64000 };

test('демо: заказ проходит путь от гостя до админки и обратно', () => {
  const call = createBackend(memory(), seed);
  assert.equal(call('POST', 'api/orders', { ...wish, expectedTotal: 1 }).status, 409);
  const { id } = call('POST', 'api/orders', wish).body;
  assert.equal(call('GET', 'api/admin/orders').body.orders.length, 0);
  assert.equal(call('POST', `api/orders/${id}/pay`, {}).body.number, 1);
  assert.equal(call('GET', 'api/admin/orders').body.orders[0].id, id);
  assert.equal(call('POST', `api/admin/status/${id}`, { status: 'cooking' }).status, 200);
  assert.equal(call('GET', `api/orders/${id}`).body.status, 'cooking');
  assert.equal(call('GET', 'api/config').status, 404);
  const place = call('POST', 'api/orders', { ...wish, method: 'place' }).body;
  assert.deepEqual([place.status, place.number], ['new', 2]);
  assert.equal(call('POST', `api/admin/paid/${place.id}`, { paid: true }).body.paid, true);
  assert.deepEqual(call('POST', `api/admin/item/${place.id}`, { dishId: 'iskender', ready: true }).body.ready, ['iskender']);
});

test('демо: правки меню сохраняются, но новый пример меню их заменяет', () => {
  const storage = memory();
  const call = createBackend(storage, seed);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  assert.match(call('PUT', 'api/admin/photos/adana', new Uint8Array(png)).body.photo, /^data:image\/png;base64,iVBOR/);
  call('DELETE', 'api/admin/dishes/cay');
  assert.equal(createBackend(storage, seed)('GET', 'api/menu').body.dishes.length, seed.dishes.length - 1);
  assert.equal(call('PUT', 'api/admin/settings', { color: '#2c6b4a' }).body.ornament, 'istanbul');
  assert.equal(call('GET', 'api/menu').body.look.color, '#2c6b4a');
  assert.equal(createBackend(storage, { ...seed, categories: [...seed.categories, 'Новое'] })('GET', 'api/menu').body.dishes.length, seed.dishes.length);
});

test('демо: дашборд сразу с примерными заказами, свои заказы гостя не теряются', () => {
  const storage = memory();
  const { id } = createBackend(storage, seed)('POST', 'api/orders', { ...wish, method: 'place' }).body;
  storage.setItem('demo-seed', 'прошлая версия');
  const call = createBackend(storage, seed, { history: true });
  const { body } = call('GET', 'api/admin/stats?period=month&back=1');
  assert.ok(body.sample && body.now.orders > 100);
  assert.equal(call('GET', `api/orders/${id}`).status, 200);
  const { list, nextNumber } = JSON.parse(storage.getItem('demo-orders'));
  assert.equal(new Set(list.map((o) => o.number)).size, list.length);
  assert.equal(nextNumber, list.length + 1);
});

test('демо: стиль и запись на столик тоже работают', () => {
  const call = createBackend(memory(), seed);
  assert.equal(call('GET', 'api/booking').status, 403);
  assert.deepEqual([call('PUT', 'api/admin/settings', { style: 'pome', booking: true }).body.style, call('GET', 'api/menu').body.booking], ['pome', true]);
  const { days } = call('GET', 'api/booking').body;
  const { body } = call('POST', 'api/bookings', { date: days[1].date, time: '19:00', guests: 2, name: 'Аня', phone: '900000000' });
  assert.equal(call('GET', 'api/admin/bookings').body.bookings[0].id, body.id);
  assert.equal(call('POST', `api/bookings/${body.id}/cancel`, {}).body.status, 'cancelled');
});

test('демо: ссылки не зависят от адреса сайта, и все фото на месте', () => {
  for (const f of ['index.html', 'admin.html', 'base.css', 'menu.css', 'admin.css', 'menu.js', 'skins.js', 'skins.css', 'book.js', 'texts.js', 'look.js', 'dash.js', 'admin.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(out, f), 'utf8'), /(?:src|href)="\/|url\(\/|'\/img/, f);
  }
  for (const d of createBackend(memory(), seed)('GET', 'api/menu').body.dishes) assert.ok(fs.existsSync(path.join(out, d.photo)), d.photo);
  for (const f of ['data', 'owner.html', 'login.html', 'message.html']) assert.ok(!fs.existsSync(path.join(out, f)), f);
  const page = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(page, /og:image" content="https:\/\/zenveyz\.github\.io\/istanbul-menu\/img\/preview\.jpg"/);
  assert.match(page, /--ornament: block/);
});
