// Все рестораны вместе: список, пароли, папки с данными и ежедневные копии.
// data/platform.json: список и пароли. data/restaurants/<ссылка>/: меню, заказы, фото и вид одного ресторана.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { Store, HttpError, text } from './store.js';
import { fileDisk, readJson, writeJson } from './files.js';

const KEEP_BACKUPS = 14;
const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/; // такие папки нельзя создать в Windows
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY_MENU = { categories: [], categoryNames: {}, dishes: [] };

// ---------- пароли: храним только отпечаток, сам пароль из него не восстановить ----------

const scrypt = promisify(crypto.scrypt);
const join = (salt, hash) => `${salt.toString('hex')}:${hash.toString('hex')}`;
const hashPassword = async (password) => { const salt = crypto.randomBytes(16); return join(salt, await scrypt(password, salt, 32)); };
const hashNow = (password) => { const salt = crypto.randomBytes(16); return join(salt, crypto.scryptSync(password, salt, 32)); };
async function samePassword(password, saved) {
  const [salt, hash] = saved.split(':').map((x) => Buffer.from(x, 'hex'));
  return crypto.timingSafeEqual(await scrypt(String(password ?? ''), salt, 32), hash);
}
function newPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 100) throw new HttpError(400, 'Пароль должен быть не короче 8 знаков');
  return value;
}
/** Без похожих букв и цифр, чтобы пароль можно было продиктовать. */
const makePassword = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + 'abcdefghjkmnpqrstuvwxyz23456789'[crypto.randomInt(31)]).join('');

/** Логин общий для всей системы: по нему понятно, чья админка. */
const norm = (login) => String(login ?? '').trim().toLowerCase();

const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

export class Platform {
  constructor({ dataDir, backupDir = path.join(dataDir, 'backups') }) {
    this.dir = dataDir;
    this.backupDir = backupDir;
    this.file = path.join(dataDir, 'platform.json');
    this.stores = new Map();
    this.nobody = hashNow(crypto.randomBytes(16).toString('hex')); // пароль, который никому не подойдёт
    fs.mkdirSync(path.join(dataDir, 'restaurants'), { recursive: true });
    this.#moveSingleRestaurant();
    this.data = readJson(this.file) ?? { owner: null, restaurants: [] };
    // Пока у панели нет пароля, создать его может только тот, кто видит окно запуска сервера.
    this.setupCode = this.data.owner ? null : crypto.randomBytes(8).toString('hex');
  }

  #save() { writeJson(this.file, this.data); }
  #dirOf(slug) { return path.join(this.dir, 'restaurants', slug); }

  /** Раньше ресторан был один, и его файлы лежали прямо в data. Переносим их в /r/istanbul, пароль остаётся прежним. */
  #moveSingleRestaurant() {
    const old = readJson(path.join(this.dir, 'config.json'));
    if (!old || fs.existsSync(this.file)) return;
    const { adminPassword, ...config } = old;
    const slug = 'istanbul';
    const disk = fileDisk(this.#dirOf(slug));
    disk.save('config', { ...config, ornament: 'istanbul', description: 'Кебабы, пиде, десерты и чай. Выбери блюда по фото, собери заказ и смотри, как он готовится.' });
    const menu = readJson(path.join(this.dir, 'menu.json')) ?? EMPTY_MENU;
    disk.save('menu', { ...menu, dishes: menu.dishes.map((d) => ({ ...d, photo: d.photo.replace(/^\//, '') })) });
    const orders = readJson(path.join(this.dir, 'orders.json'));
    if (orders) disk.save('orders', orders);
    const photos = path.join(this.dir, 'photos');
    if (fs.existsSync(photos)) fs.cpSync(photos, disk.photoDir, { recursive: true });
    writeJson(this.file, { owner: null, restaurants: [{ slug, login: slug, password: hashNow(String(adminPassword ?? makePassword())), active: true, paidUntil: '', tables: 10, createdAt: Date.now() }] });
    // Прежние файлы не удаляем, а убираем в сторону. Пароль открытым текстом больше нигде не лежит.
    const aside = path.join(this.dir, 'before-platform');
    fs.mkdirSync(aside, { recursive: true });
    writeJson(path.join(aside, 'config.json'), config);
    for (const name of ['menu.json', 'orders.json', 'photos']) if (fs.existsSync(path.join(this.dir, name))) fs.renameSync(path.join(this.dir, name), path.join(aside, name));
    fs.rmSync(path.join(this.dir, 'config.json'));
  }

  // ---------- рестораны ----------

  find(slug) { return this.data.restaurants.find((r) => r.slug === slug); }

  get(slug) {
    const r = this.find(slug);
    if (!r) throw new HttpError(404, 'Такого ресторана нет');
    return r;
  }

  /** Меню, заказы и вид одного ресторана. */
  store(slug) {
    this.get(slug);
    if (!this.stores.has(slug)) this.stores.set(slug, new Store(fileDisk(this.#dirOf(slug)), { menu: () => structuredClone(EMPTY_MENU) }));
    return this.stores.get(slug);
  }

  view(r) {
    return { slug: r.slug, name: this.store(r.slug).config.restaurantName, login: r.login, active: r.active, paidUntil: r.paidUntil, expired: !!r.paidUntil && r.paidUntil < today(), tables: r.tables, today: this.store(r.slug).today() };
  }

  list() { return this.data.restaurants.map((r) => this.view(r)); }

  async create(input) {
    const slug = text(input.slug, 'Ссылка', 40, true).toLowerCase();
    if (!SLUG.test(slug) || RESERVED.test(slug)) throw new HttpError(400, 'В ссылке могут быть только латинские буквы, цифры и дефис, от 2 до 40 знаков');
    const name = text(input.name, 'Название', 60, true);
    const fields = this.#fields({ login: input.login || slug, paidUntil: input.paidUntil ?? '', tables: input.tables ?? 10 });
    const password = makePassword();
    const hash = await hashPassword(password);
    this.#checkLogin(fields.login);
    if (this.find(slug) || fs.existsSync(this.#dirOf(slug))) throw new HttpError(409, 'Эта ссылка уже занята, выбери другую');
    const r = { slug, ...fields, password: hash, active: true, createdAt: Date.now() };
    this.data.restaurants.push(r);
    this.store(slug).saveSettings({ restaurantName: name });
    this.#save();
    return { restaurant: this.view(r), password };
  }

  #fields(input) {
    const out = {};
    if (input.active !== undefined) out.active = input.active === true;
    if (input.login !== undefined) out.login = text(input.login, 'Логин', 60, true);
    if (input.paidUntil !== undefined) {
      if (input.paidUntil !== '' && !(DAY.test(input.paidUntil) && !Number.isNaN(Date.parse(input.paidUntil)))) throw new HttpError(400, 'Проверь дату оплаты');
      out.paidUntil = input.paidUntil;
    }
    if (input.tables !== undefined) {
      if (!Number.isInteger(input.tables) || input.tables < 1 || input.tables > 300) throw new HttpError(400, 'Столов может быть от 1 до 300');
      out.tables = input.tables;
    }
    return out;
  }

  update(slug, input) {
    const fields = this.#fields(input);
    if (fields.login) this.#checkLogin(fields.login, slug);
    const r = Object.assign(this.get(slug), fields);
    this.#save();
    return this.view(r);
  }

  async resetPassword(slug) {
    const r = this.get(slug);
    const password = makePassword();
    r.password = await hashPassword(password);
    this.#save();
    return password;
  }

  async changePassword(slug, current, next) {
    const r = this.get(slug);
    newPassword(next);
    if (!(await samePassword(current, r.password))) throw new HttpError(400, 'Текущий пароль не подошёл');
    r.password = await hashPassword(next);
    this.#save();
  }

  // ---------- вход и владелец сервиса ----------

  /** Возвращает 'owner', 'r:<ссылка>' или null. */
  async signIn(login, password) {
    const name = norm(login);
    const { owner, restaurants } = this.data;
    const isOwner = !!owner && norm(owner.login) === name;
    const place = isOwner ? null : restaurants.find((r) => norm(r.login) === name);
    // Пароль считаем и для несуществующего логина, чтобы по времени ответа нельзя было узнать, какие логины есть.
    const right = await samePassword(password, isOwner ? owner.password : place?.password ?? this.nobody);
    return right && isOwner ? 'owner' : right && place ? `r:${place.slug}` : null;
  }

  #checkLogin(login, slug) {
    const taken = [this.data.owner?.login, ...this.data.restaurants.filter((r) => r.slug !== slug).map((r) => r.login)];
    if (taken.some((x) => x && norm(x) === norm(login))) throw new HttpError(409, 'Этот логин уже занят, выбери другой');
  }

  async createOwner(code, login, password) {
    if (this.data.owner) throw new HttpError(409, 'Пароль уже создан, войди с ним');
    const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
    if (!crypto.timingSafeEqual(digest(code), digest(this.setupCode))) throw new HttpError(403, 'Открой ссылку на панель из окна запуска сервера: в ней есть код');
    const name = text(login, 'Логин', 60, true);
    this.#checkLogin(name);
    this.data.owner = { login: name, password: await hashPassword(newPassword(password)) };
    this.setupCode = null;
    this.#save();
  }

  // ---------- копии ----------

  /** Одна копия в день. Возвращает её название или null, если сегодняшняя уже есть. */
  backup(day = today()) {
    const target = path.join(this.backupDir, day);
    if (!this.data.restaurants.length || fs.existsSync(target)) return null;
    const draft = `${target}.tmp`;
    fs.rmSync(draft, { recursive: true, force: true }); // остаток копии, которую прервали
    fs.mkdirSync(path.join(draft, 'restaurants'), { recursive: true });
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, path.join(draft, 'platform.json'));
    for (const { slug } of this.data.restaurants) {
      const from = this.#dirOf(slug);
      const to = path.join(draft, 'restaurants', slug);
      fs.mkdirSync(path.join(to, 'photos'), { recursive: true });
      for (const f of fs.readdirSync(from)) if (f.endsWith('.json')) fs.copyFileSync(path.join(from, f), path.join(to, f));
      // Файлы фото никогда не меняются, поэтому вместо второй копии на том же диске хватает жёсткой ссылки.
      for (const f of fs.readdirSync(path.join(from, 'photos'))) {
        const [a, b] = [path.join(from, 'photos', f), path.join(to, 'photos', f)];
        try { fs.linkSync(a, b); } catch { fs.copyFileSync(a, b); }
      }
    }
    fs.renameSync(draft, target);
    for (const old of this.backups().slice(KEEP_BACKUPS)) fs.rmSync(path.join(this.backupDir, old), { recursive: true });
    return day;
  }

  /** Даты копий, свежие первыми. */
  backups() { return fs.existsSync(this.backupDir) ? fs.readdirSync(this.backupDir).filter((f) => DAY.test(f)).sort().reverse() : []; }
}
