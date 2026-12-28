// Данные ресторана: меню, заказы и настройки. Лежат в JSON-файлах в папке data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const METHODS = { payme: 'Payme', click: 'Click', apple: 'Apple Pay', card: 'Карта' };
export const STATUSES = ['new', 'cooking', 'ready', 'done'];
const DAY = 24 * 60 * 60 * 1000;

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Цена со скидкой, округлённая до 100 сум. */
export function finalPrice(dish) {
  if (!dish.discount) return dish.price;
  return Math.round((dish.price * (100 - dish.discount)) / 10000) * 100;
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function text(value, label, max, required = false) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new HttpError(400, `Заполни поле «${label}»`);
  if (s.length > max) throw new HttpError(400, `Поле «${label}» длиннее ${max} символов`);
  return s;
}

export class Store {
  constructor(dir, seedFile) {
    this.dir = dir;
    this.photoDir = path.join(dir, 'photos');
    fs.mkdirSync(this.photoDir, { recursive: true });
    this.config = this.#load('config', () => ({
      restaurantName: 'Ваш ресторан',
      adminPassword: crypto.randomBytes(9).toString('base64url'),
    }));
    this.menu = this.#load('menu', () => JSON.parse(fs.readFileSync(seedFile, 'utf8')));
    this.orders = this.#load('orders', () => ({ nextNumber: 1, list: [] }));
  }

  #load(name, initial) {
    const file = path.join(this.dir, `${name}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    this[name] = initial();
    this.#save(name);
    return this[name];
  }

  // Пишем во временный файл и переименовываем: при сбое старый файл останется целым.
  #save(name) {
    const file = path.join(this.dir, `${name}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(this[name], null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  setRestaurantName(name) {
    this.config.restaurantName = text(name, 'Название ресторана', 60, true);
    this.#save('config');
    return this.config.restaurantName;
  }

  // ---------- меню ----------

  publicMenu() {
    const dishes = this.menu.dishes.map((d) => ({ ...d, finalPrice: finalPrice(d) }));
    const categories = this.menu.categories.filter((c) => dishes.some((d) => d.category === c));
    return { categories, dishes };
  }

  saveDish(id, input) {
    const existing = id ? this.menu.dishes.find((d) => d.id === id) : null;
    if (id && !existing) throw new HttpError(404, 'Такого блюда нет');
    const price = Number(input.price);
    const discount = Number(input.discount || 0);
    if (!isInt(price, 100, 100_000_000)) throw new HttpError(400, 'Цена должна быть целым числом от 100 сум');
    if (!isInt(discount, 0, 90)) throw new HttpError(400, 'Скидка должна быть от 0 до 90%');
    const list = Array.isArray(input.ingredients) ? input.ingredients : [];
    const dish = {
      id: existing?.id ?? crypto.randomBytes(6).toString('hex'),
      category: text(input.category, 'Категория', 40, true),
      name: text(input.name, 'Название', 60, true),
      weight: text(input.weight, 'Порция', 20),
      price,
      discount,
      available: input.available !== false,
      photo: existing?.photo ?? '',
      description: text(input.description, 'Описание', 600),
      ingredients: list.map((x) => text(x, 'Состав', 40)).filter(Boolean).slice(0, 20),
    };
    if (existing) Object.assign(existing, dish);
    else this.menu.dishes.push(dish);
    if (!this.menu.categories.includes(dish.category)) this.menu.categories.push(dish.category);
    this.#save('menu');
    return { ...dish, finalPrice: finalPrice(dish) };
  }

  deleteDish(id) {
    const i = this.menu.dishes.findIndex((d) => d.id === id);
    if (i < 0) throw new HttpError(404, 'Такого блюда нет');
    this.menu.dishes.splice(i, 1);
    this.#save('menu');
  }

  setPhoto(id, bytes) {
    const dish = this.menu.dishes.find((d) => d.id === id);
    if (!dish) throw new HttpError(404, 'Такого блюда нет');
    const ext = imageType(bytes);
    if (!ext) throw new HttpError(400, 'Нужна фотография в формате JPG, PNG или WebP');
    const name = `${crypto.randomBytes(10).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(this.photoDir, name), bytes);
    dish.photo = `/photos/${name}`;
    this.#save('menu');
    return dish.photo;
  }

  // ---------- заказы ----------

  /** Цены и названия берём только из меню на сервере, присланным суммам не верим. */
  createOrder({ table, items, method, expectedTotal }) {
    if (!isInt(table, 1, 999)) throw new HttpError(400, 'Укажи номер стола');
    if (!Object.hasOwn(METHODS, method)) throw new HttpError(400, 'Выбери способ оплаты');
    if (!Array.isArray(items) || !items.length || items.length > 60) throw new HttpError(400, 'Заказ пустой');
    const wanted = new Map();
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !isInt(it.qty, 1, 50)) throw new HttpError(400, 'Проверь количество блюд');
      wanted.set(it.id, (wanted.get(it.id) ?? 0) + it.qty);
    }
    const lines = [...wanted].map(([id, qty]) => {
      const d = this.menu.dishes.find((x) => x.id === id);
      if (!d || !d.available) throw new HttpError(409, `${d ? `Закончилось: ${d.name}` : 'Одного из блюд больше нет в меню'}. Убрали из заказа, проверь сумму`, { menuChanged: true });
      return { dishId: id, name: d.name, qty, price: finalPrice(d), fullPrice: d.price };
    });
    const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
    const full = lines.reduce((s, l) => s + l.fullPrice * l.qty, 0);
    if (expectedTotal !== total) throw new HttpError(409, 'Цены в меню обновились, проверь заказ', { menuChanged: true });
    const now = Date.now();
    this.orders.list = this.orders.list.filter((o) => o.status !== 'awaiting_payment' || now - o.createdAt < DAY);
    const order = {
      id: crypto.randomBytes(16).toString('base64url'),
      number: null, table, items: lines, total, saved: full - total, method,
      test: true, status: 'awaiting_payment', createdAt: now, paidAt: null, doneAt: null,
    };
    this.orders.list.push(order);
    this.#save('orders');
    return order;
  }

  getOrder(id) {
    const order = this.orders.list.find((o) => o.id === id);
    if (!order) throw new HttpError(404, 'Заказ не найден');
    return order;
  }

  /** Повторное подтверждение оплаты ничего не меняет: платёжные системы шлют его по нескольку раз. */
  markPaid(id) {
    const order = this.getOrder(id);
    if (order.status !== 'awaiting_payment') return { order, changed: false };
    order.number = this.orders.nextNumber++;
    order.status = 'new';
    order.paidAt = Date.now();
    this.#save('orders');
    return { order, changed: true };
  }

  setStatus(id, status) {
    const order = this.getOrder(id);
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Неизвестный статус');
    if (order.status === 'awaiting_payment') throw new HttpError(409, 'Заказ ещё не оплачен');
    order.status = status;
    order.doneAt = status === 'done' ? Date.now() : null;
    this.#save('orders');
    return order;
  }

  /** Оплаченные заказы: все открытые и завершённые за последние сутки. */
  adminOrders() {
    const since = Date.now() - DAY;
    return this.orders.list.filter((o) => o.status !== 'awaiting_payment' && (o.status !== 'done' || o.doneAt > since));
  }
}

function imageType(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
