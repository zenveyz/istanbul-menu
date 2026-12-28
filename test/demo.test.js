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
  assert.equal(call('POST', '/api/orders', { ...wish, expectedTotal: 1 }).status, 409);
  const { id } = call('POST', '/api/orders', wish).body;
  assert.equal(call('GET', '/api/admin/orders').body.orders.length, 0);
  assert.equal(call('POST', `/api/orders/${id}/pay`, {}).body.number, 1);
  assert.equal(call('GET', '/api/admin/orders').body.orders[0].id, id);
  assert.equal(call('POST', `/api/admin/status/${id}`, { status: 'cooking' }).status, 200);
  assert.equal(call('GET', `/api/orders/${id}`).body.status, 'cooking');
  assert.equal(call('GET', '/api/config').status, 404);
});

test('демо: правки меню сохраняются, но новый пример меню их заменяет', () => {
  const storage = memory();
  const call = createBackend(storage, seed);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  assert.match(call('PUT', '/api/admin/photos/adana', new Uint8Array(png)).body.photo, /^data:image\/png;base64,iVBOR/);
  call('DELETE', '/api/admin/dishes/cay');
  assert.equal(createBackend(storage, seed)('GET', '/api/menu').body.dishes.length, seed.dishes.length - 1);
  assert.equal(createBackend(storage, { ...seed, categories: [...seed.categories, 'Новое'] })('GET', '/api/menu').body.dishes.length, seed.dishes.length);
});

test('демо: ссылки не зависят от адреса сайта, и все фото на месте', () => {
  for (const f of ['index.html', 'admin.html', 'base.css', 'menu.css', 'admin.css', 'menu.js', 'admin.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(out, f), 'utf8'), /(?:src|href)="\/|url\(\/|'\/img/, f);
  }
  for (const d of createBackend(memory(), seed)('GET', '/api/menu').body.dishes) assert.ok(fs.existsSync(path.join(out, d.photo)), d.photo);
  assert.ok(!fs.existsSync(path.join(out, 'data')));
});
