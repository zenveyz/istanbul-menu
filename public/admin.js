import { $, esc, num, sum, icon, moon, api, toast, repaint } from './ui.js';
import { applyLook, iconUrl, readable, DEFAULT_COLOR, ORNAMENTS, STYLES } from './look.js';
import { dashHtml, wakeDash } from './dash.js';

// Этапы заказа. Луна растёт вместе с готовностью: месяц, половина, полная.
const STEPS = [
  { status: 'new', title: 'Новые', short: 'Новые', button: 'Принять', next: 'cooking', done: 'принят' },
  { status: 'cooking', title: 'Готовятся', short: 'Готовятся', button: 'Готово', next: 'ready', done: 'готов' },
  { status: 'ready', title: 'Можно подавать', short: 'Подавать', button: 'Отнесли', next: 'done', done: 'отдан' },
];
const SOUND_KEY = 'admin-sound';
const BADGES = { '': 'Без метки', hit: 'Хит', spicy: 'Острое', meatless: 'Без мяса' };
const VIEWS = { home: 'Дашборд', orders: 'Заказы', book: 'Записи', menu: 'Меню', look: 'Оформление' };
const VIEW_ICONS = { home: 'home', orders: 'receipt', book: 'calendar', menu: 'book', look: 'brush' };
const VIEW_KEY = 'admin-view'; // планшет на кухне каждый раз открывает заказы, а не дашборд
const COLORS = { '#2d5289': 'Синий', '#256a6b': 'Бирюзовый', '#3a6b4c': 'Зелёный', '#8f3f3f': 'Бордовый', '#8a5a33': 'Медный', '#6b4a80': 'Сливовый', '#424855': 'Графитовый' };
const LANGS = { uz: 'По-узбекски', en: 'По-английски' };

const SLUG = location.pathname.split('/').at(-2);
let restaurant = '';
let active = true; // владелец сервиса может закрыть меню для гостей
let settings = null;
let places = null; // все рестораны: их видит только владелец
let open = false; // сервер запущен без паролей
let detail = null; // заказ, открытый в окне
let orders = new Map();
let menu = null;
let booking = false; // включена ли запись на столик
let bookings = new Map();
let view = 'home';
try { const last = localStorage.getItem(VIEW_KEY); if (Object.hasOwn(VIEWS, last)) view = last; } catch { /* без сохранения */ }
let look = { color: DEFAULT_COLOR }; // вид ресторана
let stats = null;
let period = 'month';
let back = 0; // на сколько периодов назад листаем дашборд
let phase = 'new';
let stream = null;
let retry = null;
let offline = false;
const fresh = new Set();

/** Общая обработка ошибок: истёк вход, значит отправляем на страницу входа. */
function fail(e) {
  if (e.status !== 401) return toast(e.message);
  stream?.close();
  clearTimeout(retry);
  location.replace(`../../admin?from=${SLUG}`);
}

// ---------- каркас ----------

function showShell() {
  $('#app').innerHTML = `<div class="shell"><header class="phone-bar"><button type="button" class="round" data-act="drawer" aria-label="Разделы" aria-expanded="false" aria-controls="side">${icon('burger')}</button><p><b id="view-name"></b><span id="phone-name"></span></p><button type="button" class="new-orders" data-act="view" data-view="orders" hidden>Новых: <b class="waiting"></b></button></header>
<div class="veil" data-act="drawer-close"></div>
<aside class="side" id="side"><button type="button" class="round shut-side" data-act="drawer-close" aria-label="Закрыть">${icon('close')}</button><div class="who"><img id="mark" src="${esc(iconUrl(restaurant, look))}" alt=""><h1 id="name"></h1></div>
<nav aria-label="Разделы">${Object.entries(VIEWS).map(([id, name]) => `<button type="button" data-act="view" data-view="${id}">${icon(VIEW_ICONS[id])}<span>${name}</span>${id === 'orders' ? '<b class="waiting" hidden></b>' : id === 'book' ? '<b class="waiting-book" hidden></b>' : ''}</button>`).join('')}</nav>
<div class="side-card">${icon('book')}<h2>Меню для гостей</h2><p>Посмотри, как его видят за столом.</p><a class="btn" href="./" target="_blank">Открыть${icon('next')}</a></div>
<div class="tools"><button type="button" data-act="sound" id="sound"></button>${places ? `<a href="../../owner" aria-label="Все рестораны">${icon('grid')}<span>Все рестораны</span></a>` : ''}${open ? '' : `<button type="button" data-act="logout" aria-label="Выйти">${icon('exit')}<span>Выйти</span></button>`}</div></aside>
<div class="main"><div class="offline" id="offline" role="alert" hidden>Нет связи с сервером, новые заказы пока не приходят. Подключаемся…</div>
<div class="offline" id="closed" role="status" hidden>Меню отключено, гости его не видят. Чтобы включить, напиши владельцу сервиса.</div>
<main class="page" id="page"></main></div></div>`;
  paintSound();
  paintOffline();
  render();
}

function render() {
  if (!$('#page')) return;
  if (view === 'book' && !booking) view = 'home';
  $('.side [data-view="book"]').hidden = !booking;
  paintName();
  document.querySelectorAll('.side nav button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.view === view));
  $('#closed').hidden = active;
  renderTitle();
  ({ home: renderHome, orders: renderOrders, book: renderBook, menu: renderMenu, look: renderLook })[view]();
  if (detail) paintDetail();
}

/** Название, а у владельца список, чтобы переходить между ресторанами. */
function paintName() {
  if (!(places?.length > 1)) return void ($('#name').textContent = restaurant);
  $('#name').innerHTML = `<select id="place" aria-label="Ресторан">${places.map((p) => `<option value="${esc(p.slug)}"${p.slug === SLUG ? ' selected' : ''}>${esc(p.slug === SLUG ? restaurant : p.name)}</option>`).join('')}</select>`;
}

/** На телефоне разделы спрятаны за кнопкой и выезжают сбоку. */
function openDrawer(on) {
  const button = $('[data-act="drawer"]');
  if ((button.getAttribute('aria-expanded') === 'true') === on) return;
  button.setAttribute('aria-expanded', on);
  $('.shell').classList.toggle('opened', on);
  for (const el of [$('.main'), $('.phone-bar')]) el.inert = on; // пока открыто меню, остальное не нажимается
  if (on) $('.side nav [aria-current]')?.focus(); else button.focus();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('.shell.opened')) openDrawer(false); });

// ---------- дашборд ----------

function renderHome() {
  if (!stats) { $('#page').innerHTML = '<p class="none">Считаем заказы…</p>'; return void loadStats(); }
  $('#page').innerHTML = dashHtml(stats, look);
  wakeDash($('#page'), stats);
}

let asked = 0;
/** Пока считаются новые цифры, старые остаются на месте, только бледнеют. */
async function loadStats() {
  const id = ++asked;
  $('#page').classList.add('busy');
  try {
    const next = await api('GET', `api/admin/stats?period=${period}&back=${back}`);
    if (id !== asked) return;
    stats = next;
    if (view === 'home') repaint(render);
  } catch (e) { fail(e); }
  if (id === asked) $('#page')?.classList.remove('busy');
}

// ---------- заказы ----------

function ago(time, until = Date.now()) {
  const min = Math.floor((until - time) / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин`;
  return `${Math.floor(min / 60)} ч ${min % 60} мин`;
}

/** Нажатие зачёркивает блюдо: приготовили или уже отнесли. */
const itemRow = (o, i, extra = '') => `<li><button type="button" class="tick" data-act="item" data-id="${esc(o.id)}" data-dish="${esc(i.dishId)}" aria-pressed="${o.ready.includes(i.dishId)}"><b>${i.qty} ×</b><span>${esc(i.name)}</span>${extra}</button></li>`;
const allReady = (o) => o.items.every((i) => o.ready.includes(i.dishId));
const paidSwitch = (o) => (o.byHand ? `<label class="switch"><input type="checkbox" data-paid="${esc(o.id)}"${o.paid ? ' checked' : ''}><span>${o.paid ? 'Деньги получены' : 'Ещё не оплачен'}</span></label>` : '');
const stepButton = (o, step) => `<button type="button" class="btn${step.status === 'new' || allReady(o) ? '' : ' ghost'}" data-act="step" data-id="${esc(o.id)}" data-to="${step.next}">${step.button}</button>`;

const orderCard = (o, step) => `<article class="order${fresh.has(o.id) ? ' fresh' : ''}"><header><h3>Стол ${o.table}</h3><span>№ ${o.number}</span><time data-since="${o.placedAt}">${ago(o.placedAt)}</time></header>
<ul>${o.items.map((i) => itemRow(o, i)).join('')}</ul>${o.comment ? `<p class="wish">${esc(o.comment)}</p>` : ''}
<p class="sum"><b>${sum(o.total)}</b><span>${esc(o.method)}${o.test ? ', тестовая оплата' : ''}</span></p>
${paidSwitch(o)}${stepButton(o, step)}
<div class="links"><button type="button" class="link" data-act="detail" data-id="${esc(o.id)}">Подробнее</button><button type="button" class="link danger" data-act="cancel-order" data-id="${esc(o.id)}">Отменить заказ</button></div></article>`;

function renderOrders() {
  const all = [...orders.values()].sort((a, b) => a.placedAt - b.placedAt);
  const by = (status) => all.filter((o) => o.status === status);
  const served = by('done');
  const done = [...served, ...by('cancelled')].sort((a, b) => b.doneAt - a.doneAt);
  const opened = $('.served')?.open;
  $('#page').innerHTML = `<div class="phases" role="group" aria-label="Этап">${STEPS.map((s) => `<button type="button" data-act="phase" data-phase-name="${s.status}"${phase === s.status ? ' aria-current="true"' : ''}>${moon(s.status, 18)}<span>${s.short}</span><span>${by(s.status).length}</span></button>`).join('')}</div>
<div class="board">${STEPS.map((s) => { const list = by(s.status); return `<section class="col${phase === s.status ? ' shown' : ''}"><h2>${moon(s.status, 24)}${s.title}<b>${list.length}</b></h2>${list.map((o) => orderCard(o, s)).join('') || `<p class="none">${s.status === 'new' ? 'Новых заказов нет. Когда гость закажет, заказ появится здесь сам.' : 'Пусто'}</p>`}</section>`; }).join('')}</div>
${done.length ? `<details class="served"${opened ? ' open' : ''}><summary>Отданы за сутки: ${served.length}, на ${sum(served.reduce((s, o) => s + o.total, 0))}${done.length > served.length ? `. Отменены: ${done.length - served.length}` : ''}</summary><table><tbody>${done.map((o) => `<tr><td><button type="button" class="link" data-act="detail" data-id="${esc(o.id)}">Стол ${o.table}, № ${o.number}</button></td><td>${o.status === 'cancelled' ? 'Отменён' : `${sum(o.total)}${o.paid ? '' : `<br><button type="button" class="link danger" data-act="paid" data-id="${esc(o.id)}">Не оплачен</button>`}`}</td><td>${o.items.map((i) => `${i.qty} × ${esc(i.name)}`).join(', ')}</td><td><button type="button" class="link" data-act="step" data-id="${esc(o.id)}" data-to="${o.status === 'cancelled' ? 'new' : 'ready'}">Вернуть</button></td></tr>`).join('')}</tbody></table></details>` : ''}`;
  fresh.clear();
}

// ---------- записи на столик ----------

const people = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'гость' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'гостя' : 'гостей'}`;
const isoDay = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const bigFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const dayTitle = (date) => ({ [isoDay(-1)]: 'Вчера', [isoDay(0)]: 'Сегодня', [isoDay(1)]: 'Завтра' })[date] ?? bigFirst(new Date(`${date}T12:00`).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }));
const VISITS = {
  new: { text: 'Ждёт ответа', buttons: [['confirmed', 'Подтвердить', 'btn'], ['cancelled', 'Отменить', 'link danger']] },
  confirmed: { text: 'Подтверждена', buttons: [['came', 'Пришли', 'btn ghost'], ['cancelled', 'Отменить', 'link danger']] },
  came: { text: 'Гости пришли', buttons: [['confirmed', 'Вернуть', 'link']] },
  cancelled: { text: 'Отменена', buttons: [['new', 'Вернуть', 'link']] },
};
const visit = (b) => `<article class="visit ${b.status}"><time>${b.time}</time><div><h3>${esc(b.name)}</h3><p>${people(b.guests)}, стол ${b.table}</p><p><a href="tel:${esc(b.phone.replace(/[^+\d]/g, ''))}">${esc(b.phone)}</a></p></div>
<div class="visit-acts"><span>${b.status === 'cancelled' && b.byGuest ? 'Отменил гость' : VISITS[b.status].text}</span>${VISITS[b.status].buttons.map(([to, name, cls]) => `<button type="button" class="${cls}" data-act="visit" data-id="${esc(b.id)}" data-to="${to}">${name}</button>`).join('')}</div></article>`;

function renderBook() {
  const list = [...bookings.values()].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const dates = [...new Set([isoDay(0), ...list.map((b) => b.date)])].sort();
  $('#page').innerHTML = `<div class="visits">${dates.map((date) => {
    const day = list.filter((b) => b.date === date);
    const live = day.filter((b) => b.status !== 'cancelled');
    return `<section><h2>${dayTitle(date)}<span>${live.length ? `${live.length} ${live.length === 1 ? 'запись' : live.length < 5 ? 'записи' : 'записей'}, ${people(live.reduce((s, b) => s + b.guests, 0))}` : 'записей нет'}</span></h2>${day.map(visit).join('')}</section>`;
  }).join('')}<p class="hint">Телефоны видны только здесь. Записи старше 60 дней удаляются сами.</p></div>`;
}

async function loadBookings() {
  const known = bookings;
  bookings = new Map((await api('GET', 'api/admin/bookings')).bookings.map((b) => [b.id, b]));
  if (known.size) for (const b of bookings.values()) if (b.status === 'new' && !known.has(b.id)) chime();
}

/** Новая запись или отмена пришла, пока админка открыта. */
function bookingChanged(b) {
  const known = bookings.get(b.id);
  if (known && JSON.stringify(known) === JSON.stringify(b)) return;
  bookings.set(b.id, b);
  const day = dayTitle(b.date).toLowerCase();
  if (!known) chime();
  if (!known || (b.byGuest && known.status !== 'cancelled')) toast(`${known ? 'Гость отменил запись' : 'Новая запись'}: ${day}, ${b.time}`, view === 'book' ? undefined : { label: 'Открыть', run: () => { view = 'book'; render(); } });
  if (view === 'book') repaint(render); else renderTitle();
}

async function setVisit(button) {
  const { id, to } = button.dataset;
  if (to === 'cancelled' && !button.dataset.sure) { // столик сразу смогут занять другие, поэтому спрашиваем второй раз
    button.dataset.sure = '1';
    button.textContent = 'Точно отменить?';
    return;
  }
  button.disabled = true;
  try {
    bookings.set(id, await api('POST', `api/admin/booking/${id}`, { status: to }));
    render();
  } catch (e) { button.disabled = false; fail(e); }
}

// ---------- подробности заказа ----------

const clock = (time) => new Date(time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const TIMES = { cooking: 'Приняли', ready: 'Приготовили', done: 'Отнесли', cancelled: 'Отменили' };

function openDetail(id) {
  detail = id;
  paintDetail();
  $('#editor').showModal();
  // Фото блюд лежат в меню, его могли ещё не загрузить.
  if (!menu) loadMenu().then(() => detail === id && paintDetail()).catch(() => {});
}

function paintDetail() {
  const o = orders.get(detail);
  if (!o) return void $('#editor').close();
  const current = STEPS.find((s) => s.status === o.status);
  const top = $('#editor').scrollTop;
  const focused = document.activeElement?.closest('#editor [data-act]')?.dataset;
  const thumb = (i) => `<span class="cost">${num(i.price * i.qty)}${i.fullPrice > i.price ? `<s>${num(i.fullPrice * i.qty)}</s>` : ''}</span><img src="${dishPhoto(menu?.dishes.find((d) => d.id === i.dishId))}" alt="">`;
  $('#editor').innerHTML = `<div class="detail"><header><div><h2 id="editor-title">Стол ${o.table}</h2><p>Заказ № ${o.number}, ${current ? current.title.toLowerCase() : o.status === 'done' ? 'отдан' : 'отменён'}</p></div><button type="button" class="edit" data-act="close-editor" aria-label="Закрыть">${icon('close')}</button></header>
<ul>${o.items.map((i) => itemRow(o, i, thumb(i))).join('')}</ul><p class="hint">Нажми на блюдо, чтобы зачеркнуть. Готово ${o.ready.length} из ${o.items.length}.</p>
${o.comment ? `<p class="wish">${esc(o.comment)}</p>` : ''}
<dl>${o.saved ? `<dt>Скидка</dt><dd>${sum(o.saved)}</dd>` : ''}<dt>Итого</dt><dd><b>${sum(o.total)}</b></dd><dt>Способ</dt><dd>${esc(o.method)}${o.test ? ', тестовая' : ''}</dd>${o.paidAt ? `<dt>Оплачен</dt><dd>${clock(o.paidAt)}</dd>` : ''}</dl>
<dl><dt>Заказали</dt><dd>${clock(o.placedAt)}</dd>${Object.entries(TIMES).filter(([s]) => o.times[s]).map(([s, name]) => `<dt>${name}</dt><dd>${clock(o.times[s])}${o.times[s] - o.placedAt < 60_000 ? '' : `<small>через ${ago(o.placedAt, o.times[s])}</small>`}</dd>`).join('')}</dl>
${o.status === 'cancelled' ? '' : paidSwitch(o)}
<footer>${current ? `${stepButton(o, current)}<button type="button" class="link danger" data-act="cancel-order" data-id="${esc(o.id)}">Отменить заказ</button>` : `<button type="button" class="btn ghost" data-act="step" data-id="${esc(o.id)}" data-to="${o.status === 'done' ? 'ready' : 'new'}">Вернуть в работу</button>`}</footer></div>`;
  $('#editor').scrollTop = top;
  if (focused) [...document.querySelectorAll('#editor [data-act]')].find((b) => b.dataset.act === focused.act && b.dataset.dish === focused.dish)?.focus();
}
$('#editor').addEventListener('close', () => { detail = null; });

async function crossOut(button) {
  const { id, dish } = button.dataset;
  try {
    orders.set(id, await api('POST', `api/admin/item/${id}`, { dishId: dish, ready: button.getAttribute('aria-pressed') !== 'true' }));
    repaint(render);
  } catch (e) { fail(e); }
}

async function step(button) {
  const { id, to } = button.dataset;
  const before = orders.get(id).status;
  button.disabled = true;
  try {
    const order = await api('POST', `api/admin/status/${id}`, { status: to });
    orders.set(id, order);
    render();
    const word = STEPS.find((s) => s.next === to)?.done;
    if (to === 'cancelled') toast(`Заказ № ${order.number} отменён`, { label: 'Вернуть', run: () => undo(id, before) });
    if (word && !['done', 'cancelled'].includes(before)) toast(`Заказ № ${order.number} ${word}`, { label: 'Отменить', run: () => undo(id, before) });
  } catch (e) {
    button.disabled = false;
    fail(e);
  }
}

/** Гость сразу видит отмену, поэтому спрашиваем второй раз. */
function cancelOrder(button) {
  if (button.dataset.to) return step(button);
  button.dataset.to = 'cancelled';
  button.textContent = 'Точно отменить?';
}

async function setPaid(id, paid) {
  try {
    const order = await api('POST', `api/admin/paid/${id}`, { paid });
    orders.set(id, order);
    toast(`Заказ № ${order.number}: ${paid ? 'деньги получены' : 'ещё не оплачен'}`);
  } catch (e) { fail(e); }
  if (view === 'orders') render();
}

async function undo(id, status) {
  try {
    orders.set(id, await api('POST', `api/admin/status/${id}`, { status }));
    render();
  } catch (e) { fail(e); }
}

async function loadOrders() {
  const data = await api('GET', 'api/admin/orders');
  restaurant = data.restaurant;
  active = data.active !== false;
  places = data.places ?? null;
  open = data.open === true;
  look = data.look;
  booking = data.booking === true;
  if (booking) await loadBookings();
  const known = orders;
  orders = new Map(data.orders.map((o) => [o.id, o]));
  // Заказы, пришедшие, пока не было связи, тоже подсвечиваем.
  if (known.size) for (const o of orders.values()) if (o.status === 'new' && !known.has(o.id)) arrived(o);
}

function arrived(order) {
  fresh.add(order.id);
  chime();
}

function listen() {
  stream?.close();
  clearTimeout(retry);
  stream = new EventSource('api/admin/events');
  stream.onopen = () => { setOffline(false); loadOrders().then(() => ['orders', 'book'].includes(view) && render()).catch(fail); };
  stream.onmessage = (e) => {
    const order = JSON.parse(e.data);
    if (order.booking) return bookingChanged(order.booking);
    const known = orders.get(order.id);
    if (known && JSON.stringify(known) === JSON.stringify(order)) return;
    orders.set(order.id, order);
    if (!known) {
      arrived(order);
      if (view !== 'orders') toast(`Новый заказ: стол ${order.table}`, { label: 'Открыть', run: () => { view = 'orders'; phase = 'new'; render(); } });
    }
    if (view === 'orders') repaint(render); else { renderTitle(); if (detail) paintDetail(); }
    if (view === 'home') loadStats();
  };
  stream.onerror = () => {
    setOffline(true);
    if (stream.readyState !== EventSource.CLOSED) return; // браузер переподключится сам
    clearTimeout(retry);
    retry = setTimeout(() => api('GET', 'api/admin/orders').then(listen).catch((e) => (e.status === 401 ? fail(e) : listen())), 3000);
  };
}

function renderTitle() {
  const waiting = [...orders.values()].filter((o) => o.status === 'new').length;
  for (const el of document.querySelectorAll('.waiting')) { el.hidden = !waiting; el.textContent = waiting; }
  const asked = booking ? [...bookings.values()].filter((b) => b.status === 'new').length : 0;
  for (const el of document.querySelectorAll('.waiting-book')) { el.hidden = !asked; el.textContent = asked; }
  if ($('.new-orders')) $('.new-orders').hidden = !waiting || view === 'orders';
  if ($('#view-name')) { $('#view-name').textContent = VIEWS[view]; $('#phone-name').textContent = restaurant; }
  document.title = `${waiting ? `(${waiting}) ` : ''}${VIEWS[view]}`;
}

function setOffline(value) { offline = value; paintOffline(); }
function paintOffline() { const el = $('#offline'); if (el) el.hidden = !offline; }

setInterval(() => document.querySelectorAll('[data-since]').forEach((t) => { t.textContent = ago(Number(t.dataset.since)); }), 20_000);

// ---------- звук ----------

let audio = null;
let soundOn = false;
try { soundOn = localStorage.getItem(SOUND_KEY) === '1'; } catch { /* без сохранения */ }

function chime() {
  if (!soundOn || audio?.state !== 'running') return;
  [[659, 0], [988, 0.18]].forEach(([freq, at]) => {
    const osc = audio.createOscillator();
    const vol = audio.createGain();
    const t = audio.currentTime + at;
    osc.frequency.value = freq;
    vol.gain.setValueAtTime(0.0001, t);
    vol.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    vol.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    osc.connect(vol).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 1);
  });
}

// Браузер разрешает звук только после нажатия на странице.
async function wakeAudio() {
  if (!soundOn) return;
  audio ??= new AudioContext();
  if (audio.state === 'suspended') await audio.resume().catch(() => {});
}
addEventListener('pointerdown', wakeAudio);

async function toggleSound() {
  soundOn = !soundOn;
  try { localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0'); } catch { /* без сохранения */ }
  paintSound();
  await wakeAudio();
  chime();
}
function paintSound() {
  $('#sound').setAttribute('aria-label', soundOn ? 'Звук включён' : 'Включить звук');
  $('#sound').innerHTML = `${icon(soundOn ? 'sound' : 'mute')}<span>${soundOn ? 'Звук включён' : 'Включить звук'}</span>`;
}

// ---------- меню и скидки ----------

async function loadMenu() {
  menu = await api('GET', 'api/admin/menu');
}

const dishPhoto = (d) => esc(d?.photo || 'img/plate.svg');

function renderMenu() {
  if (!menu) {
    $('#page').innerHTML = '<p class="none">Загружаем меню…</p>';
    loadMenu().then(() => view === 'menu' && render()).catch(fail);
    return;
  }
  const add = `<button type="button" class="btn" data-act="new-dish">${icon('plus')}${menu.dishes.length ? 'Новое блюдо' : 'Добавить первое блюдо'}</button>`;
  if (!menu.dishes.length) return void ($('#page').innerHTML = `<div class="blank"><h2>В меню пока пусто</h2><p>Добавь блюдо с фото, ценой и категорией. Категории появятся сами, по мере добавления.</p>${add}</div>`);
  $('#page').innerHTML = `<div class="menu-head">${add}</div>
${menu.categories.map((c) => `<section class="cat"><h2>${esc(c)}</h2>${menu.dishes.filter((d) => d.category === c).map((d) => `<article class="item${d.available ? '' : ' off'}"><img src="${dishPhoto(d)}" alt="" loading="lazy"><h3>${esc(d.name)}</h3>
<div class="cost${d.discount ? ' sale' : ''}">${sum(d.finalPrice)}${d.discount ? `<s>${num(d.price)}</s>` : ''}</div>
<label class="percent">Скидка<input type="number" inputmode="numeric" min="0" max="90" step="1" value="${d.discount}" data-discount="${esc(d.id)}" aria-label="Скидка в процентах: ${esc(d.name)}">%</label>
<label class="switch"><input type="checkbox" data-available="${esc(d.id)}"${d.available ? ' checked' : ''} aria-label="В наличии: ${esc(d.name)}"><span>${d.available ? 'В наличии' : 'Закончилось'}</span></label>
<button type="button" class="edit" data-act="edit-dish" data-id="${esc(d.id)}" aria-label="Изменить: ${esc(d.name)}">${icon('edit')}</button></article>`).join('')}</section>`).join('')}`;
}

const findDish = (id) => menu.dishes.find((d) => d.id === id);

async function patchDish(id, change, message) {
  try {
    await api('PUT', `api/admin/dishes/${id}`, { ...findDish(id), ...change });
    await loadMenu();
    toast(message);
  } catch (e) { fail(e); }
  if (view === 'menu') repaint(render);
}

let photoFile = null;
let photoUrl = '';

function openEditor(d) {
  detail = null;
  photoFile = null;
  $('#editor').innerHTML = `<form id="dish-form" data-id="${esc(d?.id ?? '')}" novalidate><header><h2 id="editor-title">${d ? 'Изменить блюдо' : 'Новое блюдо'}</h2><button type="button" class="edit" data-act="close-editor" aria-label="Закрыть">${icon('close')}</button></header>
<div class="photo"><img id="preview" src="${dishPhoto(d)}" alt=""><label>${d?.photo ? 'Заменить фото' : 'Добавить фото'}<input type="file" id="photo" accept="image/jpeg,image/png,image/webp"></label></div>
<label class="f">Название<input name="name" maxlength="60" value="${esc(d?.name)}"></label>
<div class="pair"><label class="f">Категория<input name="category" list="cats" maxlength="40" value="${esc(d?.category)}"></label><label class="f">Порция<input name="weight" maxlength="20" placeholder="300 г" value="${esc(d?.weight)}"></label></div>
<datalist id="cats">${menu.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
<div class="pair"><label class="f">Цена, сум<input name="price" type="number" inputmode="numeric" min="100" value="${d?.price ?? ''}"></label><label class="f">Скидка, %<input name="discount" type="number" inputmode="numeric" min="0" max="90" value="${d?.discount ?? 0}"></label></div>
<label class="f">Метка на фото<select name="badge">${Object.entries(BADGES).map(([id, name]) => `<option value="${id}"${id === (d?.badge ?? '') ? ' selected' : ''}>${name}</option>`).join('')}</select></label>
${STYLES[look.style]?.full ? `<label class="switch"><input type="checkbox" name="full"${d?.full ? ' checked' : ''}><span>Фото на весь экран, без круглой тарелки</span></label>` : ''}
<label class="f">Описание<textarea name="description" maxlength="600">${esc(d?.description)}</textarea></label>
<label class="f">Состав, через запятую<input name="ingredients" value="${esc(d?.ingredients.join(', '))}"></label>
<details class="tr"><summary>Перевод на узбекский и английский</summary><p>Пустое поле гость увидит по-русски.</p>${Object.entries(LANGS).map(([lang, title]) => { const tr = d?.tr?.[lang]; return `<fieldset><legend>${title}</legend>
<div class="pair"><label class="f">Название<input name="name.${lang}" maxlength="60" value="${esc(tr?.name)}"></label><label class="f">Категория<input name="category.${lang}" maxlength="40" value="${esc(menu.categoryNames[d?.category]?.[lang])}"></label></div>
<label class="f">Описание<textarea name="description.${lang}" maxlength="600">${esc(tr?.description)}</textarea></label>
<label class="f">Состав, через запятую<input name="ingredients.${lang}" value="${esc(tr?.ingredients?.join(', '))}"></label></fieldset>`; }).join('')}</details>
<label class="switch"><input type="checkbox" name="available"${d?.available === false ? '' : ' checked'}><span>В наличии</span></label>
<p class="error" id="form-error" role="alert" hidden></p>
<footer><button class="btn">Сохранить</button>${d ? `<button type="button" class="link danger" data-act="delete-dish" data-id="${esc(d.id)}">Удалить</button>` : ''}</footer></form>`;
  $('#editor').showModal();
}

/** Фото с телефона весит несколько мегабайт: обрезаем до нужных пропорций и уменьшаем прямо в браузере. whole: не обрезать, только уменьшить. */
async function shrink(file, { width = 900, height = 900, type = 'image/webp', whole = false } = {}) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('Не получилось открыть фото. Подойдут JPG, PNG и WebP'); }
  const fit = whole ? Math.max(img.width / width, img.height / height) : Math.min(img.width / width, img.height / height);
  const cut = whole ? [img.width, img.height] : [width * fit, height * fit]; // какая часть фото останется
  const shown = cut.map((v) => Math.max(1, Math.round(v / Math.max(fit, 1))));
  const canvas = Object.assign(document.createElement('canvas'), { width: shown[0], height: shown[1] });
  canvas.getContext('2d').drawImage(img, (img.width - cut[0]) / 2, (img.height - cut[1]) / 2, ...cut, 0, 0, ...shown);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('Не получилось обработать фото'))), type, 0.86));
}

async function pickPhoto(input) {
  const file = input.files[0];
  if (!file) return;
  try {
    photoFile = await shrink(file, input.form.elements.full?.checked ? { width: 1200, height: 1600, type: 'image/jpeg', whole: true } : {});
    URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(photoFile);
    $('#preview').src = photoUrl;
    formError('');
  } catch (e) { formError(e.message); }
}

function formError(message) {
  const box = $('#form-error');
  box.hidden = !message;
  box.textContent = message;
}

async function saveDish(form) {
  const f = new FormData(form);
  const button = $('footer .btn', form);
  const words = (name) => f.get(name).split(',').map((s) => s.trim()).filter(Boolean);
  const perLang = (read) => Object.fromEntries(Object.keys(LANGS).map((lang) => [lang, read(lang)]));
  const body = {
    ...Object.fromEntries(['name', 'category', 'weight', 'description', 'badge'].map((k) => [k, f.get(k)])),
    price: Number(f.get('price')), discount: Number(f.get('discount')), available: f.has('available'), full: form.elements.full ? f.has('full') : !!findDish(form.dataset.id)?.full,
    ingredients: words('ingredients'),
    tr: perLang((lang) => ({ name: f.get(`name.${lang}`), description: f.get(`description.${lang}`), ingredients: words(`ingredients.${lang}`) })),
    categoryName: perLang((lang) => f.get(`category.${lang}`)),
  };
  button.disabled = true;
  try {
    const saved = await api(form.dataset.id ? 'PUT' : 'POST', `api/admin/dishes${form.dataset.id ? `/${form.dataset.id}` : ''}`, body);
    form.dataset.id = saved.id; // если фото не загрузится, повтор не создаст второе блюдо
    if (photoFile) await api('PUT', `api/admin/photos/${saved.id}`, photoFile);
    await loadMenu();
    $('#editor').close();
    render();
    toast(`Сохранено: ${saved.name}`);
  } catch (e) {
    button.disabled = false;
    if (e.status === 401) fail(e); else formError(e.message);
  }
}

async function deleteDish(button) {
  if (!button.dataset.sure) {
    button.dataset.sure = '1';
    button.textContent = 'Точно удалить?';
    return;
  }
  try {
    await api('DELETE', `api/admin/dishes/${button.dataset.id}`);
    await loadMenu();
    $('#editor').close();
    render();
    toast('Блюдо удалено');
  } catch (e) { if (e.status === 401) fail(e); else formError(e.message); }
}

// ---------- оформление ----------

const IMAGES = {
  logo: { title: 'Логотип', hint: 'Виден рядом с названием и на вкладке браузера.', size: { width: 512, height: 512, type: 'image/png', whole: true } },
  cover: { title: 'Обложка', hint: 'Фото зала или блюд. Видна в превью ссылки и за блюдом в его карточке.', size: { width: 1200, height: 630, type: 'image/jpeg' } },
};

function renderLook() {
  if (!settings) {
    $('#page').innerHTML = '<p class="none">Загружаем настройки…</p>';
    api('GET', 'api/admin/settings').then((s) => { settings = s; if (view === 'look') render(); }).catch(fail);
    return;
  }
  const own = !Object.hasOwn(COLORS, settings.color);
  const hours = (value, name) => `<select data-setting="${name}">${Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).map((x) => `<option${x === value ? ' selected' : ''}>${x}</option>`).join('')}</select>`;
  $('#page').innerHTML = `<div class="looks"><section><h2>Название и описание</h2>
<label class="f">Название ресторана<input data-setting="restaurantName" maxlength="60" value="${esc(settings.restaurantName)}"></label>
<label class="f">Описание, его видно в превью ссылки<textarea data-setting="description" maxlength="200" placeholder="Например: домашняя кухня, завтраки весь день">${esc(settings.description)}</textarea></label></section>
<section class="wide"><h2>Стиль меню</h2><div class="styles" role="group" aria-label="Стиль меню">${Object.entries(STYLES).map(([id, s]) => { const v = s.vars ?? { '--paper': '#f7f6f4', '--ink': '#262933', '--main': readable(settings.color), '--red': readable(settings.color) }; return `<button type="button" data-act="style" data-style-id="${id}" aria-pressed="${id === settings.style}"><span class="sample" style="background:${v['--paper']};color:${v['--ink']}"><b>${s.name[0]}</b><i style="background:${v['--main']}"></i><i style="background:${id === 'bazaar' ? '#ffcb52' : v['--red']}"></i></span><strong>${s.name}</strong><small>${s.about}</small></button>`; }).join('')}</div></section>
${settings.style ? '' : `<section><h2>Цвет и рисунок</h2><div class="colors" role="group" aria-label="Цвет">${Object.entries(COLORS).map(([color, name]) => `<button type="button" data-act="color" data-color="${color}" style="background:${color}" aria-label="${name}" title="${name}" aria-pressed="${color === settings.color}"></button>`).join('')}<label class="own"><input type="color" data-setting="color" value="${settings.color}">${own ? 'Свой цвет выбран' : 'Свой цвет'}</label></div>
${readable(settings.color) === settings.color ? '' : '<p class="hint">Цвет светлый, поэтому в меню он чуть темнее: так читаются надписи.</p>'}
<label class="f">Рисунок на фоне<select data-setting="ornament">${Object.entries(ORNAMENTS).map(([id, name]) => `<option value="${id}"${id === settings.ornament ? ' selected' : ''}>${name}</option>`).join('')}</select></label></section>`}
<section><h2>Запись на столик</h2><label class="switch"><input type="checkbox" data-switch="booking"${settings.booking ? ' checked' : ''}><span>${settings.booking ? 'Гости могут записаться из меню' : 'Выключена'}</span></label>
${settings.booking ? `<div class="pair"><label class="f">Первая запись${hours(settings.openFrom, 'openFrom')}</label><label class="f">Последняя${hours(settings.openTo, 'openTo')}</label></div>
<label class="f">Сколько мест за каждым столом, по порядку от окна к входу<input data-setting="hall" inputmode="numeric" value="${settings.hall.join(', ')}"></label><p class="hint">Столов: ${settings.hall.length}. Стол держим за гостем два часа.${settings.style === 'bazaar' ? ' По этому списку рисуется план зала.' : ''}</p>` : '<p class="hint">В меню появится кнопка «Записаться», а здесь раздел «Записи».</p>'}</section>
${Object.entries(IMAGES).map(([kind, { title, hint }]) => `<section><h2>${title}</h2><div class="photo ${kind}">${settings[kind] ? `<img src="${esc(settings[kind])}" alt="">` : ''}<label>${settings[kind] ? 'Заменить' : 'Загрузить'}<input type="file" data-image="${kind}" accept="image/jpeg,image/png,image/webp"></label>${settings[kind] ? `<button type="button" class="link danger" data-act="drop-image" data-kind="${kind}">Убрать</button>` : ''}</div><p class="hint">${hint}</p></section>`).join('')}
${places ? '' : `<section><h2>Пароль</h2><form id="password-form"><label class="f">Текущий пароль<input name="current" type="password" autocomplete="current-password" required></label><label class="f">Новый пароль, от 8 знаков<input name="next" type="password" minlength="8" maxlength="100" autocomplete="new-password" required></label><button class="btn ghost">Сменить пароль</button></form></section>`}
<section><h2>Как видит гость</h2><p class="hint">Меню откроется в новой вкладке.</p><a class="btn ghost" href="./" target="_blank">Открыть меню</a></section></div>`;
}

async function changeLook(request, message) {
  try {
    settings = await request;
    restaurant = settings.restaurantName;
    applyLook(settings);
    look = settings;
    if (booking !== settings.booking) { booking = settings.booking; if (booking) await loadBookings(); $('.side [data-view="book"]').hidden = !booking; }
    $('#mark').src = iconUrl(restaurant, look);
    paintName();
    toast(message);
  } catch (e) { fail(e); }
  if (view === 'look') repaint(render);
}
const saveSetting = (change) => changeLook(api('PUT', 'api/admin/settings', change), 'Сохранено');

async function changePassword(form) {
  const button = $('button', form);
  button.disabled = true;
  try {
    await api('POST', 'api/admin/password', Object.fromEntries(new FormData(form)));
    form.reset();
    toast('Пароль изменён. На других устройствах нужно войти заново');
  } catch (e) { fail(e); }
  button.disabled = false;
}

// ---------- события ----------

const actions = {
  period: (b) => { period = b.dataset.period; back = 0; loadStats(); },
  earlier: () => { back++; loadStats(); },
  later: () => { back = Math.max(0, back - 1); loadStats(); },
  drawer: () => openDrawer(true),
  'drawer-close': () => openDrawer(false),
  view: (b) => { openDrawer(false); view = b.dataset.view; try { localStorage.setItem(VIEW_KEY, view); } catch { /* без сохранения */ } if (view === 'home') loadStats(); if (view === 'menu') menu = null; if (view === 'look') settings = null; render(); },
  phase: (b) => { phase = b.dataset.phaseName; render(); },
  step,
  'cancel-order': cancelOrder,
  item: crossOut,
  detail: (b) => openDetail(b.dataset.id),
  paid: (b) => setPaid(b.dataset.id, true),
  color: (b) => saveSetting({ color: b.dataset.color }),
  style: (b) => saveSetting({ style: b.dataset.styleId }),
  visit: setVisit,
  'drop-image': (b) => changeLook(api('DELETE', `api/admin/images/${b.dataset.kind}`), 'Картинка убрана'),
  sound: toggleSound,
  logout: async () => { try { await api('POST', '../../api/logout', {}); location.href = '../../admin'; } catch (e) { fail(e); } },
  'new-dish': () => openEditor(null),
  'edit-dish': (b) => openEditor(findDish(b.dataset.id)),
  'close-editor': () => $('#editor').close(),
  'delete-dish': deleteDish,
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b);
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'place') return void (location.href = `../${t.value}/admin`);
  if (t.id === 'photo') return pickPhoto(t);
  if (t.name === 'full' && $('#photo').files[0]) return pickPhoto($('#photo')); // то же фото, но обрезаем иначе
  if (t.dataset.switch) return saveSetting({ [t.dataset.switch]: t.checked });
  if (t.matches('#page textarea, #page input')) t.defaultValue = t.value; // для repaint: это поле уже сохраняется
  if (t.name === 'category') { // у другой категории свой перевод
    for (const lang of Object.keys(LANGS)) t.form.elements[`category.${lang}`].value = menu.categoryNames[t.value.trim()]?.[lang] ?? '';
    return;
  }
  if (t.dataset.discount) {
    const d = findDish(t.dataset.discount);
    const value = Number(t.value);
    return patchDish(d.id, { discount: value }, value ? `${d.name}: скидка ${value}%` : `${d.name}: без скидки`);
  }
  if (t.dataset.available) {
    const d = findDish(t.dataset.available);
    return patchDish(d.id, { available: t.checked }, `${d.name}: ${t.checked ? 'снова в наличии' : 'закончилось'}`);
  }
  if (t.dataset.paid) return setPaid(t.dataset.paid, t.checked);
  if (t.dataset.setting) return saveSetting({ [t.dataset.setting]: t.dataset.setting === 'hall' ? t.value.split(/[\s,;]+/).filter(Boolean).map(Number) : t.value });
  if (t.dataset.image && t.files[0]) {
    const { title, size } = IMAGES[t.dataset.image];
    return changeLook(shrink(t.files[0], t.dataset.image === 'cover' && STYLES[look.style]?.full ? { width: 1200, height: 1600, type: 'image/jpeg', whole: true } : size).then((file) => api('PUT', `api/admin/images/${t.dataset.image}`, file)), `${title}: сохранено`);
  }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'dish-form') return saveDish(e.target);
  if (e.target.id === 'password-form') return changePassword(e.target);
});

async function start() {
  try {
    await loadOrders();
  } catch (e) {
    if (e.status === 401) return fail(e);
    offline = true;
  }
  showShell();
  listen();
}
start();
