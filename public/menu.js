import { $, esc, num, sum as money, icon, moon, tulip, api, toast, hideToast } from './ui.js';
import { LANGS, TEXTS } from './texts.js';
import { applyLook, guestVars, styleSheets } from './look.js';
import { SKINS, bookButton } from './skins.js';
import { createBook } from './book.js';

// Все рестораны живут на одном сайте, поэтому корзина и заказы лежат в браузере под адресом своего меню.
const HOME = new URL('.', location.href).pathname; // например /r/istanbul/
const keyOf = (key) => (key === 'lang' ? key : HOME + key); // язык гость выбирает один раз для всех
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(keyOf(key))) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(keyOf(key), JSON.stringify(value)); } catch { /* приватный режим: работаем без сохранения */ } },
};

let lang = store.get('lang', 'ru');
if (!Object.hasOwn(LANGS, lang)) lang = 'ru';
let t = TEXTS[lang]; // надписи на выбранном языке
let menu;
let cart = store.get('cart', {}); // id блюда → количество
let comment = store.get('comment', ''); // пожелание к заказу
let table = readTable();
let method = null; // по умолчанию первый из включённых
let tab = 'all'; // открытая вкладка меню
const tracked = new Map(); // оплаченные заказы гостя по id
let stream = null;
let shown = null; // какой заказ открыт в окне статуса
let dishQty = 1;
let busy = false;

function readTable() {
  const fromLink = Number(new URLSearchParams(location.search).get('table'));
  if (Number.isInteger(fromLink) && fromLink > 0 && fromLink < 1000) return { number: fromLink, fixed: true };
  return { number: null, fixed: false };
}

const sum = (n) => money(n, t.currency);
// Чего нет в переводе, показываем по-русски.
const nameOf = (d) => d.tr?.[lang]?.name || d.name;
const aboutOf = (d) => d.tr?.[lang]?.description || d.description;
const madeOf = (d) => (d.tr?.[lang]?.ingredients?.length ? d.tr[lang].ingredients : d.ingredients);
const categoryName = (c) => menu.categoryNames[c]?.[lang] || c;
const portion = (d) => (lang === 'ru' ? d.weight : d.weight.replace(/(кг|мл|шт|г|л)(?![а-яё])\.?/gi, (u) => t.units[u.toLowerCase().replace('.', '')]));
const methodName = (id) => t.methods[id] ?? menu.methods[id];
const dish = (id) => menu.dishes.find((d) => d.id === id);
const cartLines = () => menu.dishes.filter((d) => cart[d.id]).map((d) => ({ dish: d, qty: cart[d.id] }));
const cartTotal = () => cartLines().reduce((s, l) => s + l.dish.finalPrice * l.qty, 0);
const openOrders = () => [...tracked.values()].filter((o) => !['done', 'cancelled'].includes(o.status));
const cartCount = () => Object.values(cart).reduce((s, q) => s + q, 0);
const photo = (d) => `<img src="${esc(d.photo || 'img/plate.svg')}" alt="" loading="lazy">`;
const badge = (d) => (t.badge[d.badge] ? `<span class="badge ${d.badge}">${t.badge[d.badge]}</span>` : '');
const price = (d, k = 1) => `<span class="price${d.discount ? ' sale' : ''}">${sum(d.finalPrice * k)}${d.discount ? `<s><span class="hidden">${t.was} </span>${num(d.price * k)}</s>` : ''}</span>`;

/** Ошибка на языке гостя. name: блюдо, о котором речь, если оно известно. */
function say(e, name) {
  if (!t.errors) return e.message;
  const text = t.errors[e.code] ?? t.errors.other;
  return typeof text === 'function' ? text(name) : text;
}

// ---------- стиль ресторана ----------

const skin = () => SKINS[menu?.look.style]; // у классики его нет
const langButtons = () => `<div class="langs" role="group" aria-label="${t.language}">${Object.entries(LANGS).map(([id, name]) => `<button type="button" data-act="lang" data-lang="${id}" lang="${id}" aria-label="${name}" aria-pressed="${id === lang}">${id}</button>`).join('')}</div>`;
/** Всё, что нужно стилям и записи на столик. */
const page = {
  get t() { return t; }, get lang() { return lang; }, get menu() { return menu; }, get table() { return table; }, get tab() { return tab; }, get mine() { return booking.mine; },
  sum, price, badge, nameOf, aboutOf, madeOf, portion, store, say, toast, langs: langButtons, tabs: () => tabList(), qty: (id) => cart[id] ?? 0,
  openSheet: (el) => openSheet(el), changed: () => renderHead(),
};
const booking = createBook(page);

/** У готовых стилей вкладки и кнопка заказа стоят внизу, под большим пальцем. */
function dress() {
  const { style } = menu.look;
  applyLook(menu.look, guestVars(menu.look));
  if (!skin() || document.documentElement.dataset.style === style) return;
  // Обычно стили уже подключил сервер. В демо страница готовится заранее, поэтому добавляем здесь.
  for (const href of styleSheets(menu.look)) if (![...document.querySelectorAll('link')].some((l) => l.getAttribute('href') === href)) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
  document.documentElement.dataset.style = style;
  $('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
  const dock = Object.assign(document.createElement('div'), { className: 'dock' });
  $('#list').after(dock);
  dock.append($('#tabs'), $('#bar'));
}

// ---------- язык ----------

function paintLang() {
  document.documentElement.lang = lang;
  $('#tabs').setAttribute('aria-label', t.categories);
}

function setLang(button) {
  lang = button.dataset.lang;
  t = TEXTS[lang];
  store.set('lang', lang);
  hideToast();
  paintLang();
  renderAll();
  $(`#head [data-lang="${lang}"]`).focus();
}

// ---------- меню ----------

async function loadMenu() {
  menu = await api('GET', 'api/menu');
  dress();
  if (!Object.hasOwn(menu.methods, method)) method = Object.keys(menu.methods)[0];
  for (const id of Object.keys(cart)) if (!dish(id)?.available) delete cart[id];
  store.set('cart', cart);
  renderAll();
}

function renderAll() {
  document.title = t.title(menu.restaurant);
  renderHead();
  renderList();
  renderBar();
}

function counter(d) {
  if (!d.available) return `<span class="gone-label">${t.gone}</span>`;
  const q = cart[d.id] ?? 0;
  const plus = `<button type="button" data-act="add" data-id="${esc(d.id)}" aria-label="${t.add}: ${esc(nameOf(d))}">${icon('plus')}</button>`;
  if (!q) return `<div class="qty" data-qty="${esc(d.id)}">${plus}</div>`;
  return `<div class="qty on" data-qty="${esc(d.id)}"><button type="button" data-act="less" data-id="${esc(d.id)}" aria-label="${t.less}: ${esc(nameOf(d))}">${icon('minus')}</button><b aria-live="polite">${q}</b>${plus}</div>`;
}

function renderHead() {
  if (skin()) return void ($('#head').innerHTML = skin().head(page));
  $('#head').innerHTML = `<div class="brand">${menu.look.logo ? `<img class="logo" src="${esc(menu.look.logo)}" alt="">` : ''}<div><h1>${esc(menu.restaurant)}</h1>${table.number ? `<p>${t.table(table.number)}</p>` : ''}${bookButton(page)}</div></div>
${langButtons()}`;
}

/** Вкладки: «Все», «Скидки» (если они есть) и каждая категория отдельно. */
function tabList() {
  const groups = menu.categories.map((c) => ({ id: `cat:${c}`, name: categoryName(c), dishes: menu.dishes.filter((d) => d.category === c) }));
  const sale = menu.dishes.filter((d) => d.available && d.discount);
  return [
    { id: 'all', name: t.all, groups },
    ...(sale.length ? [{ id: 'sale', name: t.sale, groups: [{ name: t.sale, dishes: sale }] }] : []),
    ...groups.map((g) => ({ id: g.id, name: g.name, groups: [g] })),
  ];
}

const row = (d) => `<article class="row${d.available ? '' : ' gone'}">
<button type="button" class="row-open" data-act="open" data-id="${esc(d.id)}"><span class="pic">${photo(d)}${badge(d)}</span><span class="row-text"><span class="row-name">${esc(nameOf(d))}</span><span class="row-desc">${esc(aboutOf(d))}</span>${price(d)}</span></button>${counter(d)}</article>`;

function renderList() {
  if (skin() && menu.dishes.length) return skin().list(page);
  const tabs = tabList();
  $('#tabs').hidden = !menu.dishes.length;
  if (!tabs.some((t) => t.id === tab)) tab = 'all'; // категорию или скидки могли убрать в админке
  $('#tabs').innerHTML = tabs.map((t) => `<button type="button" data-act="tab" data-tab="${esc(t.id)}" aria-pressed="${t.id === tab}">${esc(t.name)}</button>`).join('');
  renderDishes(tabs);
}

function renderDishes(tabs) {
  if (!menu.dishes.length) return void ($('#list').innerHTML = `<p class="note">${t.noDishes}</p>`);
  $('#list').innerHTML = tabs.find((t) => t.id === tab).groups.map((g) => `<section><h2>${esc(g.name)}</h2><div class="rows">${g.dishes.map(row).join('')}</div></section>`).join('');
}

function openTab(button) {
  tab = button.dataset.tab;
  for (const b of $('#tabs').children) b.setAttribute('aria-pressed', b === button);
  if (skin()) skin().list(page); else renderDishes(tabList());
  button = $(`#tabs [data-tab="${CSS.escape(tab)}"]`);
  $('#list').classList.add('swap');
  $('#tabs').scrollTo({ left: button.offsetLeft - ($('#tabs').clientWidth - button.offsetWidth) / 2, behavior: 'smooth' });
  scrollTo(0, Math.min(scrollY, $('#head').offsetHeight)); // новая категория всегда с начала
}

function setQty(id, qty) {
  if (qty > 0) cart[id] = Math.min(qty, 50); else delete cart[id];
  store.set('cart', cart);
  document.querySelectorAll(`[data-qty="${CSS.escape(id)}"]`).forEach((el) => {
    const refocus = el.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    const box = document.createElement('div');
    box.innerHTML = counter(dish(id));
    const next = box.firstElementChild;
    if (el.classList.contains('on')) next.style.animation = 'none';
    el.replaceWith(next);
    if (refocus) (next.querySelector(`[data-act="${refocus}"]`) ?? next.querySelector('button')).focus();
  });
  if (skin()) skin().changed(page, id);
  if (skin()?.buy && $('#dish').open) renderBuy(dish($('#buy').dataset.id));
  renderBar();
}

const stepName = (status) => (t.steps[status] ?? t.phase[status][0]).toLowerCase();

function renderBar() {
  const n = cartCount();
  const open = openOrders();
  $('#bar').innerHTML = `${open.length ? `<div class="tracks">${open.map((o) => `<button type="button" class="track" data-act="track" data-id="${esc(o.id)}">${moon(o.status, 24)}<span>${open.length > 1 ? `№ ${o.number}` : t.order(o.number)}: ${stepName(o.status)}</span></button>`).join('')}</div>` : ''}
${n ? `<button type="button" class="btn" data-act="cart"><span class="bag">${icon('basket')}${t.basketBar(n)}</span><span>${sum(cartTotal())}</span></button>` : ''}`.trim();
}

// ---------- окна ----------
// Кнопка «Назад» на телефоне закрывает окно, а не уводит с меню.

function openSheet(el) {
  const from = document.querySelector('dialog[open]');
  if (from && from !== el) {
    from.close();
    history.replaceState({ sheet: el.id }, '');
  } else if (!from) history.pushState({ sheet: el.id }, '');
  if (!el.open) el.showModal();
  document.body.classList.add('sheet-open');
}

async function hideSheet(el) {
  if (!el.open || el.classList.contains('closing')) return;
  el.classList.add('closing');
  await new Promise((r) => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220)); // столько же длится анимация sheet-out
  el.classList.remove('closing');
  el.close();
  document.body.classList.toggle('sheet-open', !!document.querySelector('dialog[open]'));
}

function closeSheet(el) {
  if (history.state?.sheet === el.id) history.go(history.state.step ? -2 : -1); // закроет обработчик popstate
  else hideSheet(el);
}

addEventListener('popstate', () => {
  const { sheet, step } = history.state ?? {};
  for (const el of document.querySelectorAll('dialog[open]')) if (el.id !== sheet) hideSheet(el);
  if (!sheet) return;
  if (!$(`#${sheet}`).open) return history.back(); // это окно уже закрыто, шаг в истории лишний
  if (sheet === 'cart') { if (step) renderCheckout('', 'next'); else renderCart('back'); }
});
document.querySelectorAll('dialog').forEach((el) => {
  el.addEventListener('cancel', (e) => { e.preventDefault(); if (!busy) { if (history.state?.step) history.back(); else closeSheet(el); } });
  el.addEventListener('click', (e) => { if (e.target === el && !busy) closeSheet(el); });
});

// ---------- карточка блюда ----------

function openDish(id) {
  const d = dish(id);
  dishQty = 1;
  $('#dish').innerHTML = skin()?.dish ? skin().dish(page, d) : `<div class="sky"><button type="button" class="round" data-act="close" aria-label="${t.close}">${icon('close')}</button>
${d.discount ? `<span class="off">−${d.discount}%</span>` : ''}<img class="moonlike" src="${esc(d.photo || 'img/plate.svg')}" alt=""><div class="skyline"></div></div>
<div class="scroll"><div class="dish-head"><div><h2 id="dish-name">${esc(nameOf(d))}</h2>${d.weight || d.badge ? `<p>${esc(portion(d))}${badge(d)}</p>` : ''}</div>${tulip('grow')}</div>
<p class="about">${esc(aboutOf(d))}</p>${d.ingredients.length ? `<p class="made">${t.made}: ${esc(madeOf(d).join(', ').toLowerCase())}</p>` : ''}</div>
<div class="foot" id="buy"></div>`;
  renderBuy(d);
  openSheet($('#dish'));
}

function renderBuy(d) {
  const box = $('#buy');
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  box.innerHTML = skin()?.buy ? skin().buy(page, d) : d.available
    ? `<div class="buy">${price(d)}<div class="qty"><button type="button" data-act="dish-less" aria-label="${t.fewer}">${icon('minus')}</button><b aria-live="polite">${dishQty}</b><button type="button" data-act="dish-more" aria-label="${t.more}">${icon('plus')}</button></div></div>
<button type="button" class="btn split" data-act="dish-add" data-id="${esc(d.id)}"><span>${t.toOrder}</span><span>${sum(d.finalPrice * dishQty)}</span></button>`
    : `<button type="button" class="btn" disabled>${t.goneToday}</button>`;
  box.dataset.id = d.id;
  if (focused) $(`[data-act="${focused}"]`, box)?.focus();
}

// ---------- корзина ----------
// Два шага в одном окне: корзина, потом оплата. «Назад» на телефоне возвращает на шаг раньше.

let notice = ''; // что изменилось в заказе, пока гость его оформлял

/** direction: 'next' или 'back', если это переход между шагами, а не обновление того же шага. */
function paintStage(html, direction = '') {
  const active = document.activeElement?.closest('#stage [data-act]')?.dataset;
  const top = $('#stage .scroll')?.scrollTop ?? 0;
  $('#stage').className = direction;
  $('#stage').innerHTML = html;
  if (direction) return;
  if ($('#stage .scroll')) $('#stage .scroll').scrollTop = top;
  if (active) [...document.querySelectorAll('#stage [data-act]')].find((b) => b.dataset.act === active.act && b.dataset.id === active.id)?.focus();
}

const stageHead = (title, back) => `<div class="cart-head"><button type="button" class="round" data-act="back" aria-label="${back}">${icon('back')}</button><div><h2 id="cart-title">${title}</h2>${table.fixed ? `<p>${t.table(table.number)}</p>` : ''}</div>${tulip()}</div>`;
const problem = (text) => (text ? `<p class="error" role="alert">${esc(text)}</p>` : '');

function totals() {
  const saved = cartLines().reduce((s, l) => s + (l.dish.price - l.dish.finalPrice) * l.qty, 0);
  return `<div class="total"><span>${t.total}</span><b aria-live="polite">${sum(cartTotal())}</b></div>${saved ? `<p class="saved">${t.saved(num(saved))}</p>` : ''}`;
}

const cartLine = ({ dish: d, qty }) => `<div class="line">${photo(d)}<div class="line-name"><h3>${esc(nameOf(d))}</h3>${qty > 1 ? `<p>${t.each(sum(d.finalPrice))}</p>` : ''}</div>
<button type="button" class="round drop-line" data-act="remove" data-id="${esc(d.id)}" aria-label="${t.drop}: ${esc(nameOf(d))}">${icon('close')}</button>${counter(d)}${price(d, qty)}</div>`;

function renderCart(direction) {
  const lines = cartLines();
  paintStage(`${stageHead(t.basket, t.toMenu)}
${lines.length ? `<div class="scroll">${lines.map(cartLine).join('')}
<div class="cart-links"><button type="button" class="link" data-act="back">${t.addMore}</button><button type="button" class="link" data-act="clear">${t.clear}</button></div>
<label class="wish"><span>${t.wish}</span><textarea id="comment" rows="2" maxlength="200" placeholder="${t.wishHint}">${esc(comment)}</textarea></label></div>
<div class="foot">${problem(notice)}${totals()}<button type="button" class="btn" data-act="next">${t.next}</button></div>`
    : `<div class="scroll empty">${problem(notice)}<p>${t.empty}</p></div><div class="foot"><button type="button" class="btn" data-act="back">${t.openMenu}</button></div>`}`, direction);
  notice = '';
}

/** Убирает блюда из корзины и даёт несколько секунд, чтобы передумать. */
function takeOut(ids, message) {
  const before = ids.map((id) => [id, cart[id]]);
  const apply = (list) => { for (const [id, qty] of list) setQty(id, qty); if ($('#cart').open) renderCart(); };
  apply(ids.map((id) => [id, 0]));
  toast(message, { label: t.undo, run: () => apply(before) });
}

function changeQty(id, step) {
  const qty = (cart[id] ?? 0) + step;
  if (!$('#cart').open) return setQty(id, qty);
  if (qty < 1) return takeOut([id], t.removed(nameOf(dish(id))));
  setQty(id, qty);
  renderCart();
}

// ---------- оплата ----------

function toCheckout() {
  hideToast();
  history.pushState({ sheet: 'cart', step: 'pay' }, '');
  renderCheckout('', 'next');
}

const sendLabel = () => (method === 'place' ? t.send : t.pay(sum(cartTotal())));

function renderCheckout(error = '', direction = '') {
  if (!cartCount()) return renderCart(direction);
  const methods = Object.keys(menu.methods);
  paintStage(`${stageHead(t.checkout, t.toBasket)}
<div class="scroll"><section class="bill"><div class="bill-head"><h3>${t.yourOrder}</h3><button type="button" class="link" data-act="back">${t.change}</button></div>
<ul>${cartLines().map((l) => `<li><b>${l.qty} ×</b><span>${esc(nameOf(l.dish))}</span><span>${num(l.dish.finalPrice * l.qty)}</span></li>`).join('')}</ul>${comment.trim() ? `<p class="bill-wish">${t.wish}: ${esc(comment.trim())}</p>` : ''}</section>
${table.fixed ? '' : `<label class="field"><span>${t.tableField}</span><input id="table" type="number" inputmode="numeric" min="1" max="999" value="${table.number ?? ''}"></label>`}
${methods.length === 1 && method === 'place' ? `<p class="pay-note">${t.payPlace}</p>` : `<fieldset class="pay"><legend>${t.method}</legend>${methods.map((id) => `<label><input type="radio" name="method" value="${id}"${id === method ? ' checked' : ''}><span>${esc(methodName(id))}</span></label>`).join('')}</fieldset>`}</div>
<div class="foot">${problem(error)}${totals()}<button type="button" class="btn" data-act="checkout">${sendLabel()}</button></div>`, direction);
}

async function checkout(button) {
  if (!table.number) {
    renderCheckout(t.noTable);
    $('#table').focus();
    return;
  }
  busy = true;
  button.disabled = true;
  const here = () => $('#cart').open && history.state?.step === 'pay'; // гость мог уйти назад, пока ждали ответ
  try {
    const order = await api('POST', 'api/orders', { table: table.number, method, expectedTotal: cartTotal(), comment: comment.trim(), items: cartLines().map((l) => ({ id: l.dish.id, qty: l.qty })) });
    if (order.status !== 'awaiting_payment') accepted(order); else if (here()) renderPayment(order);
  } catch (e) {
    const gone = dish(e.dishId);
    const message = say(e, gone && nameOf(gone)); // до загрузки меню: блюда там может уже не быть
    if (e.menuChanged) await loadMenu().catch(() => {});
    if (!here()) return;
    if (e.menuChanged) { notice = message; history.back(); } else renderCheckout(message);
  } finally { busy = false; }
}

/** Заказ ушёл на кухню: корзина больше не нужна, показываем статус. */
function accepted(order) {
  cart = {};
  comment = '';
  store.set('cart', cart);
  store.set('comment', comment);
  follow(order);
  renderList();
  openStatus(order.id);
}

// Экран есть только в демо: деньги не списываются, гость просто подтверждает оплату.
function renderPayment(order) {
  paintStage(`<div class="night"><div class="night-body"><span class="tag">${t.test}</span><h2 id="cart-title">${esc(methodName(method))}</h2><div class="big">${sum(order.total)}</div><p>${t.testText}</p></div>
<div class="skyline"></div><div class="night-foot"><p class="error" id="pay-error" role="alert" hidden></p><button type="button" class="btn light" data-act="pay" data-id="${esc(order.id)}">${t.payTest}</button><button type="button" class="btn ghost" data-act="other-method">${t.otherMethod}</button></div></div>`, 'next');
  $('[data-act="pay"]').focus();
}

async function pay(button) {
  busy = true;
  button.disabled = true;
  try {
    accepted(await api('POST', `api/orders/${button.dataset.id}/pay`, {}));
  } catch (e) {
    const box = $('#pay-error');
    box.hidden = false;
    box.textContent = say(e);
    button.disabled = false;
  } finally { busy = false; }
}

// ---------- статус заказа ----------

function follow(...list) {
  for (const order of list) tracked.set(order.id, order);
  stream?.close();
  const ids = [...tracked.keys()].slice(-10);
  if (ids.length) {
    stream = new EventSource(`api/events?ids=${ids.join(',')}`);
    stream.onmessage = (e) => update(JSON.parse(e.data));
    // После обрыва связи могли пропустить изменение, поэтому спрашиваем статусы заново.
    stream.onopen = () => ids.forEach((id) => api('GET', `api/orders/${id}`).then(update).catch(() => {}));
  }
  rememberOrders();
}

function rememberOrders() {
  store.set('orders', openOrders().map((o) => o.id));
  renderBar();
}

function update(order) {
  const known = tracked.get(order.id);
  if (!known || (known.status === order.status && known.paid === order.paid)) return;
  tracked.set(order.id, order);
  rememberOrders();
  if ($('#status').open && shown === order.id) paintStatus();
  else if (known.status !== order.status) toast(`${t.order(order.number)}: ${stepName(order.status)}`);
}

function openStatus(id) {
  shown = id;
  const order = tracked.get(id);
  $('#status').innerHTML = `<div class="night"><div class="night-body">${moon(order.status, 168)}<h2 id="status-title" aria-live="polite"></h2><p id="status-text"></p><p>${t.orderLine(order.number, order.table, sum(order.total))}</p><p id="status-pay"></p>
<ol class="steps">${Object.entries(t.steps).map(([id, name]) => `<li data-step="${id}">${name}</li>`).join('')}</ol></div>
<div class="skyline"></div><div class="night-foot"><button type="button" class="btn light" data-act="close">${t.backToMenu}</button></div></div>`;
  paintStatus();
  openSheet($('#status'));
}

function paintStatus() {
  const { status, paid } = tracked.get(shown);
  const [title, text] = t.phase[status];
  $('#status .moon-ph').dataset.phase = status;
  $('#status-title').textContent = title;
  $('#status-text').textContent = text;
  $('#status-pay').textContent = paid ? t.paid : status === 'cancelled' ? '' : t.payPlace;
  $('.steps').hidden = status === 'cancelled';
  const step = status === 'done' ? 'ready' : status;
  for (const li of document.querySelectorAll('.steps li')) li.toggleAttribute('aria-current', li.dataset.step === step);
}

// ---------- события ----------

const actions = {
  ...booking.actions,
  'show-dish': (b) => skin().show(page, b.dataset.id),
  'next-dish': (b) => { const i = menu.dishes.findIndex((d) => d.id === b.dataset.id); openDish(menu.dishes[(i + 1) % menu.dishes.length].id); $('#dish .next-dish').focus(); },
  open: (b) => openDish(b.dataset.id),
  close: (b) => closeSheet(b.closest('dialog')),
  back: () => history.back(),
  add: (b) => changeQty(b.dataset.id, 1),
  less: (b) => changeQty(b.dataset.id, -1),
  remove: (b) => takeOut([b.dataset.id], t.removed(nameOf(dish(b.dataset.id)))),
  clear: () => takeOut(Object.keys(cart), t.cleared),
  'dish-more': () => { dishQty = Math.min(50, dishQty + 1); renderBuy(dish($('#buy').dataset.id)); },
  'dish-less': () => { dishQty = Math.max(1, dishQty - 1); renderBuy(dish($('#buy').dataset.id)); },
  'dish-add': (b) => { setQty(b.dataset.id, (cart[b.dataset.id] ?? 0) + dishQty); closeSheet($('#dish')); },
  cart: () => { renderCart(); openSheet($('#cart')); },
  next: toCheckout,
  'other-method': () => renderCheckout('', 'back'),
  checkout, pay,
  tab: openTab,
  lang: setLang,
  track: (b) => openStatus(b.dataset.id),
  reload: start,
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b);
});
// «Гранат»: блюда листаются пальцем и стрелками.
let from = null;
$('#list').addEventListener('touchstart', (e) => { from = e.target.closest('.stage') ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
$('#list').addEventListener('touchend', (e) => {
  if (!from || !skin()?.turn) return;
  const [dx, dy] = [e.changedTouches[0].clientX - from[0], e.changedTouches[0].clientY - from[1]];
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) skin().turn(page, dx < 0 ? 1 : -1);
}, { passive: true });
document.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step && skin()?.turn && !document.querySelector('dialog[open]')) skin().turn(page, step);
});
document.addEventListener('input', (e) => {
  if (e.target.name === 'method') { method = e.target.value; $('[data-act="checkout"]').textContent = sendLabel(); }
  if (e.target.id === 'comment') { comment = e.target.value; store.set('comment', comment); }
  if (e.target.id === 'table') { const n = Number(e.target.value); table.number = Number.isInteger(n) && n > 0 && n < 1000 ? n : null; }
});

async function start() {
  paintLang();
  if (history.state?.sheet) history.replaceState(null, '');
  try {
    await loadMenu();
  } catch (e) {
    $('#list').innerHTML = `<div class="note"><p>${esc(say(e))}</p><button type="button" class="btn" data-act="reload">${t.retry}</button></div>`;
    return;
  }
  booking.restore();
  // Возвращаем заказы, за которыми гость следил до перезагрузки страницы.
  const ids = store.get('orders', []).filter((id) => !tracked.has(id));
  const found = await Promise.all(ids.map((id) => api('GET', `api/orders/${id}`).catch(() => null)));
  if (ids.length) follow(...found.filter(Boolean));
}
start();
