import { $, esc, num, sum, icon, moon, tulip, api, toast } from './ui.js';

const PHASE = {
  new: ['Заказ принят', 'Передали на кухню. Скоро начнём готовить.'],
  cooking: ['Готовим', 'Повар уже занят твоим заказом.'],
  ready: ['Готово', 'Несём к твоему столу.'],
  done: ['Приятного аппетита', 'Спасибо, что пришёл к нам.'],
};

const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* приватный режим: работаем без сохранения */ } },
};

let menu;
let cart = store.get('cart', {}); // id блюда → количество
let table = readTable();
let method = 'payme';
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

const dish = (id) => menu.dishes.find((d) => d.id === id);
const cartLines = () => Object.entries(cart).map(([id, qty]) => ({ dish: dish(id), qty }));
const cartTotal = () => cartLines().reduce((s, l) => s + l.dish.finalPrice * l.qty, 0);
const openOrders = () => [...tracked.values()].filter((o) => o.status !== 'done');
const cartCount = () => Object.values(cart).reduce((s, q) => s + q, 0);
const photo = (d) => `<img src="${esc(d.photo || '/img/plate.svg')}" alt="" loading="lazy">`;
const price = (d, k = 1) => `<span class="price${d.discount ? ' sale' : ''}">${sum(d.finalPrice * k)}${d.discount ? `<s><span class="hidden">было </span>${num(d.price * k)}</s>` : ''}</span>`;

// ---------- меню ----------

async function loadMenu() {
  menu = await api('GET', '/api/menu');
  document.title = `${menu.restaurant}: меню`;
  for (const id of Object.keys(cart)) if (!dish(id)?.available) delete cart[id];
  store.set('cart', cart);
  renderHead();
  renderList();
  renderBar();
}

function counter(d) {
  if (!d.available) return '<span class="gone-label">Закончилось</span>';
  const q = cart[d.id] ?? 0;
  const plus = `<button type="button" data-act="add" data-id="${esc(d.id)}" aria-label="Добавить: ${esc(d.name)}">${icon('plus')}</button>`;
  if (!q) return `<div class="qty" data-qty="${esc(d.id)}">${plus}</div>`;
  return `<div class="qty on" data-qty="${esc(d.id)}"><button type="button" data-act="less" data-id="${esc(d.id)}" aria-label="Убрать одну: ${esc(d.name)}">${icon('minus')}</button><b aria-live="polite">${q}</b>${plus}</div>`;
}

function renderHead() {
  $('#head').innerHTML = `<h1>${esc(menu.restaurant)}</h1>${table.number ? `<span>Стол ${table.number}</span>` : ''}`;
}

/** Вкладки: «Все», «Скидки» (если они есть) и каждая категория отдельно. */
function tabList() {
  const groups = menu.categories.map((c) => ({ id: `cat:${c}`, name: c, dishes: menu.dishes.filter((d) => d.category === c) }));
  const sale = menu.dishes.filter((d) => d.available && d.discount);
  return [
    { id: 'all', name: 'Все', groups },
    ...(sale.length ? [{ id: 'sale', name: 'Скидки', groups: [{ name: 'Скидки', dishes: sale }] }] : []),
    ...groups.map((g) => ({ id: g.id, name: g.name, groups: [g] })),
  ];
}

const row = (d) => `<article class="row${d.available ? '' : ' gone'}">
<button type="button" class="row-open" data-act="open" data-id="${esc(d.id)}">${photo(d)}<span class="row-text"><span class="row-name">${esc(d.name)}</span><span class="row-desc">${esc(d.description)}</span>${price(d)}</span></button>${counter(d)}</article>`;

function renderList() {
  const tabs = tabList();
  if (!tabs.some((t) => t.id === tab)) tab = 'all'; // категорию или скидки могли убрать в админке
  $('#tabs').innerHTML = tabs.map((t) => `<button type="button" data-act="tab" data-tab="${esc(t.id)}" aria-pressed="${t.id === tab}">${esc(t.name)}</button>`).join('');
  renderDishes(tabs);
}

function renderDishes(tabs) {
  $('#list').innerHTML = tabs.find((t) => t.id === tab).groups.map((g) => `<section><h2>${esc(g.name)}</h2><div class="rows">${g.dishes.map(row).join('')}</div></section>`).join('');
}

function openTab(button) {
  tab = button.dataset.tab;
  for (const b of $('#tabs').children) b.setAttribute('aria-pressed', b === button);
  renderDishes(tabList());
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
  renderBar();
}

function renderBar() {
  const n = cartCount();
  const open = openOrders();
  $('#bar').innerHTML = `${open.length ? `<div class="tracks">${open.map((o) => `<button type="button" class="track" data-act="track" data-id="${esc(o.id)}">${moon(o.status, 24)}<span>${open.length > 1 ? '' : 'Заказ '}№ ${o.number}: ${PHASE[o.status][0].toLowerCase().replace('заказ ', '')}</span></button>`).join('')}</div>` : ''}
${n ? `<button type="button" class="btn" data-act="cart"><span>Заказ, ${n} шт.</span><span>${sum(cartTotal())}</span></button>` : ''}`;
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
  if (history.state?.sheet === el.id) history.back(); // закроет обработчик popstate
  else hideSheet(el);
}

addEventListener('popstate', () => {
  for (const el of document.querySelectorAll('dialog[open]')) if (el.id !== history.state?.sheet) hideSheet(el);
});
document.querySelectorAll('dialog').forEach((el) => {
  el.addEventListener('cancel', (e) => { e.preventDefault(); if (!busy) closeSheet(el); });
  el.addEventListener('click', (e) => { if (e.target === el && !busy) closeSheet(el); });
});

// ---------- карточка блюда ----------

function openDish(id) {
  const d = dish(id);
  dishQty = 1;
  $('#dish').innerHTML = `<div class="sky"><button type="button" class="round" data-act="close" aria-label="Закрыть">${icon('close')}</button>
${d.discount ? `<span class="off">−${d.discount}%</span>` : ''}<img class="moonlike" src="${esc(d.photo || '/img/plate.svg')}" alt=""><div class="skyline"></div></div>
<div class="scroll"><div class="dish-head"><div><h2 id="dish-name">${esc(d.name)}</h2>${d.weight ? `<p>${esc(d.weight)}</p>` : ''}</div>${tulip('grow')}</div>
<p class="about">${esc(d.description)}</p>${d.ingredients.length ? `<p class="made">Состав: ${esc(d.ingredients.join(', ').toLowerCase())}</p>` : ''}</div>
<div class="foot" id="buy"></div>`;
  renderBuy(d);
  openSheet($('#dish'));
}

function renderBuy(d) {
  const box = $('#buy');
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  box.innerHTML = d.available
    ? `<div class="buy">${price(d)}<div class="qty"><button type="button" data-act="dish-less" aria-label="Меньше">${icon('minus')}</button><b aria-live="polite">${dishQty}</b><button type="button" data-act="dish-more" aria-label="Больше">${icon('plus')}</button></div></div>
<button type="button" class="btn split" data-act="dish-add" data-id="${esc(d.id)}"><span>В заказ</span><span>${sum(d.finalPrice * dishQty)}</span></button>`
    : '<button type="button" class="btn" disabled>Сегодня закончилось</button>';
  box.dataset.id = d.id;
  if (focused) $(`[data-act="${focused}"]`, box)?.focus();
}

// ---------- корзина ----------

function renderCart(error = '') {
  const lines = cartLines();
  const saved = lines.reduce((s, l) => s + (l.dish.price - l.dish.finalPrice) * l.qty, 0);
  const top = $('#cart .scroll')?.scrollTop ?? 0;
  $('#cart').innerHTML = `<div class="cart-head"><button type="button" class="round" data-act="close" aria-label="Назад в меню">${icon('back')}</button><div><h2 id="cart-title">Твой заказ</h2>${table.fixed ? `<p>Стол ${table.number}</p>` : ''}</div>${tulip()}</div>
${lines.length ? `<div class="scroll">${lines.map((l) => `<div class="line">${photo(l.dish)}<div><h3>${esc(l.dish.name)}</h3>${price(l.dish, l.qty)}</div>${counter(l.dish)}</div>`).join('')}
<div class="total"><span>Итого</span><b>${sum(cartTotal())}</b></div>${saved ? `<p class="saved">Скидка ${num(saved)} уже учтена</p>` : ''}
${table.fixed ? '' : `<label class="field"><span>Номер твоего стола</span><input id="table" type="number" inputmode="numeric" min="1" max="999" value="${table.number ?? ''}"></label>`}
<fieldset class="pay"><legend>Чем оплатить</legend>${Object.entries(menu.methods).map(([id, name]) => `<label><input type="radio" name="method" value="${id}"${id === method ? ' checked' : ''}><span>${esc(name)}</span></label>`).join('')}</fieldset></div>
<div class="foot">${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}<button type="button" class="btn" data-act="checkout">Оплатить ${sum(cartTotal())}</button></div>`
    : '<p class="empty">Здесь пока пусто.<br>Выбери что-нибудь в меню.</p>'}`;
  const scroll = $('#cart .scroll');
  if (scroll) scroll.scrollTop = top;
}

async function checkout(button) {
  if (!table.number) {
    renderCart('Напиши номер стола, чтобы мы знали, куда нести');
    $('#table').focus();
    return;
  }
  busy = true;
  button.disabled = true;
  try {
    const order = await api('POST', '/api/orders', { table: table.number, method, expectedTotal: cartTotal(), items: cartLines().map((l) => ({ id: l.dish.id, qty: l.qty })) });
    renderPayment(order);
  } catch (e) {
    if (e.menuChanged) await loadMenu().catch(() => {});
    renderCart(e.message);
  } finally { busy = false; }
}

// Пока нет договора с Payme и Click, деньги не списываются: гость просто подтверждает оплату.
function renderPayment(order) {
  $('#cart').innerHTML = `<div class="night"><div class="night-body"><span class="tag">Тестовый режим</span><h2 id="cart-title">${esc(order.method)}</h2><div class="big">${sum(order.total)}</div><p>Деньги не спишутся. Когда подключим платёжную систему, здесь откроется её страница оплаты.</p></div>
<div class="skyline"></div><div class="night-foot"><p class="error" id="pay-error" role="alert" hidden></p><button type="button" class="btn light" data-act="pay" data-id="${esc(order.id)}">Оплатить, тест</button><button type="button" class="btn ghost" data-act="back-to-cart">Вернуться к заказу</button></div></div>`;
  $('[data-act="pay"]').focus();
}

async function pay(button) {
  busy = true;
  button.disabled = true;
  try {
    const order = await api('POST', `/api/orders/${button.dataset.id}/pay`, {});
    cart = {};
    store.set('cart', cart);
    follow(order);
    renderList();
    openStatus(order.id);
  } catch (e) {
    const box = $('#pay-error');
    box.hidden = false;
    box.textContent = e.message;
    button.disabled = false;
  } finally { busy = false; }
}

// ---------- статус заказа ----------

function follow(...list) {
  for (const order of list) tracked.set(order.id, order);
  stream?.close();
  const ids = [...tracked.keys()].slice(-10);
  if (ids.length) {
    stream = new EventSource(`/api/events?ids=${ids.join(',')}`);
    stream.onmessage = (e) => update(JSON.parse(e.data));
    // После обрыва связи могли пропустить изменение, поэтому спрашиваем статусы заново.
    stream.onopen = () => ids.forEach((id) => api('GET', `/api/orders/${id}`).then(update).catch(() => {}));
  }
  rememberOrders();
}

function rememberOrders() {
  store.set('orders', openOrders().map((o) => o.id));
  renderBar();
}

function update(order) {
  if (!tracked.has(order.id) || tracked.get(order.id).status === order.status) return;
  tracked.set(order.id, order);
  rememberOrders();
  if ($('#status').open && shown === order.id) paintStatus();
  else toast(`Заказ № ${order.number}: ${PHASE[order.status][0].toLowerCase()}`);
}

function openStatus(id) {
  shown = id;
  const order = tracked.get(id);
  $('#status').innerHTML = `<div class="night"><div class="night-body">${moon(order.status, 168)}<h2 id="status-title" aria-live="polite"></h2><p id="status-text"></p><p>Заказ № ${order.number}, стол ${order.table}, ${sum(order.total)}</p>
<ol class="steps"><li data-step="new">Принят</li><li data-step="cooking">Готовим</li><li data-step="ready">Готово</li></ol></div>
<div class="skyline"></div><div class="night-foot"><button type="button" class="btn light" data-act="close">Вернуться в меню</button></div></div>`;
  paintStatus();
  openSheet($('#status'));
}

function paintStatus() {
  const { status } = tracked.get(shown);
  const [title, text] = PHASE[status];
  $('#status .moon-ph').dataset.phase = status;
  $('#status-title').textContent = title;
  $('#status-text').textContent = text;
  const step = status === 'done' ? 'ready' : status;
  for (const li of document.querySelectorAll('.steps li')) li.toggleAttribute('aria-current', li.dataset.step === step);
}

// ---------- события ----------

const actions = {
  open: (b) => openDish(b.dataset.id),
  close: (b) => closeSheet(b.closest('dialog')),
  add: (b) => { setQty(b.dataset.id, (cart[b.dataset.id] ?? 0) + 1); if ($('#cart').open) renderCart(); },
  less: (b) => { setQty(b.dataset.id, (cart[b.dataset.id] ?? 0) - 1); if ($('#cart').open) renderCart(); },
  'dish-more': () => { dishQty = Math.min(50, dishQty + 1); renderBuy(dish($('#buy').dataset.id)); },
  'dish-less': () => { dishQty = Math.max(1, dishQty - 1); renderBuy(dish($('#buy').dataset.id)); },
  'dish-add': (b) => { setQty(b.dataset.id, (cart[b.dataset.id] ?? 0) + dishQty); closeSheet($('#dish')); },
  cart: () => { renderCart(); openSheet($('#cart')); },
  'back-to-cart': () => renderCart(),
  checkout, pay,
  tab: openTab,
  track: (b) => openStatus(b.dataset.id),
  reload: start,
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b);
});
document.addEventListener('input', (e) => {
  if (e.target.name === 'method') method = e.target.value;
  if (e.target.id === 'table') { const n = Number(e.target.value); table.number = Number.isInteger(n) && n > 0 && n < 1000 ? n : null; }
});

async function start() {
  if (history.state?.sheet) history.replaceState(null, '');
  try {
    await loadMenu();
  } catch (e) {
    $('#list').innerHTML = `<div class="note"><p>${esc(e.message)}</p><button type="button" class="btn" data-act="reload">Загрузить снова</button></div>`;
    return;
  }
  // Возвращаем заказы, за которыми гость следил до перезагрузки страницы.
  const ids = store.get('orders', []).filter((id) => !tracked.has(id));
  const found = await Promise.all(ids.map((id) => api('GET', `/api/orders/${id}`).catch(() => null)));
  if (ids.length) follow(...found.filter(Boolean));
}
start();
