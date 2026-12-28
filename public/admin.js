import { $, esc, num, sum, icon, moon, api, toast } from './ui.js';

// Этапы заказа. Луна растёт вместе с готовностью: месяц, половина, полная.
const STEPS = [
  { status: 'new', title: 'Новые', short: 'Новые', button: 'Принять', next: 'cooking', done: 'принят' },
  { status: 'cooking', title: 'Готовятся', short: 'Готовятся', button: 'Готово', next: 'ready', done: 'готов' },
  { status: 'ready', title: 'Можно подавать', short: 'Подавать', button: 'Отнесли', next: 'done', done: 'отдан' },
];
const SOUND_KEY = 'admin-sound';

let restaurant = '';
let orders = new Map();
let menu = null;
let view = 'orders';
let phase = 'new';
let stream = null;
let retry = null;
let offline = false;
const fresh = new Set();

// ---------- вход ----------

function showLogin(error = '') {
  stream?.close();
  clearTimeout(retry);
  if ($('#editor').open) $('#editor').close();
  document.title = 'Вход в админку';
  $('#app').innerHTML = `<main class="login"><form id="login">${moon('new', 72)}<h1>Админка</h1>
<label>Пароль<input name="password" type="password" autocomplete="current-password" required></label>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}<button class="btn light">Войти</button></form><div class="skyline"></div></main>`;
  $('#login input').focus();
}

/** Общая обработка ошибок: истёк вход, значит показываем форму входа. */
function fail(e) {
  if (e.status === 401) showLogin('Вход истёк, введи пароль ещё раз');
  else toast(e.message);
}

// ---------- каркас ----------

function showShell() {
  $('#app').innerHTML = `<header class="top"><div class="top-in"><h1 id="name"></h1>
<nav aria-label="Разделы"><button type="button" data-act="view" data-view="orders">Заказы</button><button type="button" data-act="view" data-view="menu">Меню и скидки</button></nav>
<div class="tools"><button type="button" data-act="sound" id="sound"></button><button type="button" data-act="logout">Выйти</button></div></div></header>
<div class="offline" id="offline" role="alert" hidden>Нет связи с сервером, новые заказы пока не приходят. Подключаемся…</div>
<main class="page" id="page"></main>`;
  paintSound();
  paintOffline();
  render();
}

function render() {
  if (!$('#page')) return;
  $('#name').textContent = restaurant;
  document.querySelectorAll('.top nav button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.view === view));
  const waiting = [...orders.values()].filter((o) => o.status === 'new').length;
  document.title = `${waiting ? `(${waiting}) ` : ''}${view === 'orders' ? 'Заказы' : 'Меню и скидки'}`;
  if (view === 'orders') renderOrders(); else renderMenu();
}

// ---------- заказы ----------

function ago(time) {
  const min = Math.floor((Date.now() - time) / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин`;
  return `${Math.floor(min / 60)} ч ${min % 60} мин`;
}

const orderCard = (o, step) => `<article class="order${fresh.has(o.id) ? ' fresh' : ''}"><header><h3>Стол ${o.table}</h3><span>№ ${o.number}</span><time data-since="${o.paidAt}">${ago(o.paidAt)}</time></header>
<ul>${o.items.map((i) => `<li><b>${i.qty} ×</b><span>${esc(i.name)}</span></li>`).join('')}</ul>
<p class="sum"><b>${sum(o.total)}</b><span>${esc(o.method)}${o.test ? ', тестовая оплата' : ''}</span></p>
<button type="button" class="btn${step.status === 'new' ? '' : ' ghost'}" data-act="step" data-id="${esc(o.id)}" data-to="${step.next}">${step.button}</button></article>`;

function renderOrders() {
  const all = [...orders.values()].sort((a, b) => a.paidAt - b.paidAt);
  const by = (status) => all.filter((o) => o.status === status);
  const done = by('done').sort((a, b) => b.doneAt - a.doneAt);
  const opened = $('.served')?.open;
  $('#page').innerHTML = `<div class="phases" role="group" aria-label="Этап">${STEPS.map((s) => `<button type="button" data-act="phase" data-phase-name="${s.status}"${phase === s.status ? ' aria-current="true"' : ''}>${moon(s.status, 18)}<span>${s.short}</span><span>${by(s.status).length}</span></button>`).join('')}</div>
<div class="board">${STEPS.map((s) => { const list = by(s.status); return `<section class="col${phase === s.status ? ' shown' : ''}"><h2>${moon(s.status, 24)}${s.title}<b>${list.length}</b></h2>${list.map((o) => orderCard(o, s)).join('') || `<p class="none">${s.status === 'new' ? 'Новых заказов нет. Когда гость оплатит, заказ появится здесь сам.' : 'Пусто'}</p>`}</section>`; }).join('')}</div>
${done.length ? `<details class="served"${opened ? ' open' : ''}><summary>Отданы за сутки: ${done.length}, на ${sum(done.reduce((s, o) => s + o.total, 0))}</summary><table><tbody>${done.map((o) => `<tr><td>Стол ${o.table}, № ${o.number}</td><td>${sum(o.total)}</td><td>${o.items.map((i) => `${i.qty} × ${esc(i.name)}`).join(', ')}</td><td><button type="button" class="link" data-act="step" data-id="${esc(o.id)}" data-to="ready">Вернуть</button></td></tr>`).join('')}</tbody></table></details>` : ''}`;
  fresh.clear();
}

async function step(button) {
  const { id, to } = button.dataset;
  const before = orders.get(id).status;
  button.disabled = true;
  try {
    const order = await api('POST', `/api/admin/status/${id}`, { status: to });
    orders.set(id, order);
    render();
    const word = STEPS.find((s) => s.next === to)?.done;
    if (word && before !== 'done') toast(`Заказ № ${order.number} ${word}`, { label: 'Отменить', run: () => undo(id, before) });
  } catch (e) {
    button.disabled = false;
    fail(e);
  }
}

async function undo(id, status) {
  try {
    orders.set(id, await api('POST', `/api/admin/status/${id}`, { status }));
    render();
  } catch (e) { fail(e); }
}

async function loadOrders() {
  const data = await api('GET', '/api/admin/orders');
  restaurant = data.restaurant;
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
  stream = new EventSource('/api/admin/events');
  stream.onopen = () => { setOffline(false); loadOrders().then(() => view === 'orders' && render()).catch(fail); };
  stream.onmessage = (e) => {
    const order = JSON.parse(e.data);
    const known = orders.get(order.id);
    if (known?.status === order.status) return;
    orders.set(order.id, order);
    if (!known) {
      arrived(order);
      if (view === 'menu') toast(`Новый заказ: стол ${order.table}`, { label: 'Открыть', run: () => { view = 'orders'; phase = 'new'; render(); } });
    }
    if (view === 'orders') render(); else renderTitle();
  };
  stream.onerror = () => {
    setOffline(true);
    if (stream.readyState !== EventSource.CLOSED) return; // браузер переподключится сам
    clearTimeout(retry);
    retry = setTimeout(() => api('GET', '/api/admin/orders').then(listen).catch((e) => (e.status === 401 ? fail(e) : listen())), 3000);
  };
}

function renderTitle() {
  const waiting = [...orders.values()].filter((o) => o.status === 'new').length;
  document.title = `${waiting ? `(${waiting}) ` : ''}Меню и скидки`;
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
  $('#sound').innerHTML = `${icon(soundOn ? 'sound' : 'mute')}<span>${soundOn ? 'Звук включён' : 'Включить звук'}</span>`;
}

// ---------- меню и скидки ----------

async function loadMenu() {
  menu = await api('GET', '/api/menu');
}

const dishPhoto = (d) => esc(d?.photo || '/img/plate.svg');

function renderMenu() {
  if (!menu) {
    $('#page').innerHTML = '<p class="none">Загружаем меню…</p>';
    loadMenu().then(() => view === 'menu' && render()).catch(fail);
    return;
  }
  $('#page').innerHTML = `<div class="menu-head"><label class="f">Название ресторана<input id="restaurant" maxlength="60" value="${esc(restaurant)}"></label><button type="button" class="btn" data-act="new-dish">${icon('plus')}Новое блюдо</button></div>
${menu.categories.map((c) => `<section class="cat"><h2>${esc(c)}</h2>${menu.dishes.filter((d) => d.category === c).map((d) => `<article class="item${d.available ? '' : ' off'}"><img src="${dishPhoto(d)}" alt="" loading="lazy"><h3>${esc(d.name)}</h3>
<div class="cost${d.discount ? ' sale' : ''}">${sum(d.finalPrice)}${d.discount ? `<s>${num(d.price)}</s>` : ''}</div>
<label class="percent">Скидка<input type="number" inputmode="numeric" min="0" max="90" step="1" value="${d.discount}" data-discount="${esc(d.id)}" aria-label="Скидка в процентах: ${esc(d.name)}">%</label>
<label class="switch"><input type="checkbox" data-available="${esc(d.id)}"${d.available ? ' checked' : ''} aria-label="В наличии: ${esc(d.name)}"><span>${d.available ? 'В наличии' : 'Закончилось'}</span></label>
<button type="button" class="edit" data-act="edit-dish" data-id="${esc(d.id)}" aria-label="Изменить: ${esc(d.name)}">${icon('edit')}</button></article>`).join('')}</section>`).join('')}`;
}

const findDish = (id) => menu.dishes.find((d) => d.id === id);

async function patchDish(id, change, message) {
  try {
    await api('PUT', `/api/admin/dishes/${id}`, { ...findDish(id), ...change });
    await loadMenu();
    toast(message);
  } catch (e) { fail(e); }
  if (view === 'menu') render();
}

let photoFile = null;
let photoUrl = '';

function openEditor(d) {
  photoFile = null;
  $('#editor').innerHTML = `<form id="dish-form" data-id="${esc(d?.id ?? '')}" novalidate><header><h2 id="editor-title">${d ? 'Изменить блюдо' : 'Новое блюдо'}</h2><button type="button" class="edit" data-act="close-editor" aria-label="Закрыть">${icon('close')}</button></header>
<div class="photo"><img id="preview" src="${dishPhoto(d)}" alt=""><label>${d?.photo ? 'Заменить фото' : 'Добавить фото'}<input type="file" id="photo" accept="image/jpeg,image/png,image/webp"></label></div>
<label class="f">Название<input name="name" maxlength="60" value="${esc(d?.name)}"></label>
<div class="pair"><label class="f">Категория<input name="category" list="cats" maxlength="40" value="${esc(d?.category)}"></label><label class="f">Порция<input name="weight" maxlength="20" placeholder="300 г" value="${esc(d?.weight)}"></label></div>
<datalist id="cats">${menu.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
<div class="pair"><label class="f">Цена, сум<input name="price" type="number" inputmode="numeric" min="100" value="${d?.price ?? ''}"></label><label class="f">Скидка, %<input name="discount" type="number" inputmode="numeric" min="0" max="90" value="${d?.discount ?? 0}"></label></div>
<label class="f">Описание<textarea name="description" maxlength="600">${esc(d?.description)}</textarea></label>
<label class="f">Состав, через запятую<input name="ingredients" value="${esc(d?.ingredients.join(', '))}"></label>
<label class="switch"><input type="checkbox" name="available"${d?.available === false ? '' : ' checked'}><span>В наличии</span></label>
<p class="error" id="form-error" role="alert" hidden></p>
<footer><button class="btn">Сохранить</button>${d ? `<button type="button" class="link danger" data-act="delete-dish" data-id="${esc(d.id)}">Удалить</button>` : ''}</footer></form>`;
  $('#editor').showModal();
}

/** Фото с телефона весит несколько мегабайт: обрезаем до квадрата и уменьшаем прямо в браузере. */
async function shrink(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('Не получилось открыть фото. Подойдут JPG, PNG и WebP'); }
  const side = Math.min(img.width, img.height);
  const size = Math.min(side, 900);
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('Не получилось обработать фото'))), 'image/webp', 0.86));
}

async function pickPhoto(input) {
  const file = input.files[0];
  if (!file) return;
  try {
    photoFile = await shrink(file);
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
  const body = {
    ...Object.fromEntries(['name', 'category', 'weight', 'description'].map((k) => [k, f.get(k)])),
    price: Number(f.get('price')), discount: Number(f.get('discount')), available: f.has('available'),
    ingredients: f.get('ingredients').split(',').map((s) => s.trim()).filter(Boolean),
  };
  button.disabled = true;
  try {
    const saved = await api(form.dataset.id ? 'PUT' : 'POST', `/api/admin/dishes${form.dataset.id ? `/${form.dataset.id}` : ''}`, body);
    form.dataset.id = saved.id; // если фото не загрузится, повтор не создаст второе блюдо
    if (photoFile) await api('PUT', `/api/admin/photos/${saved.id}`, photoFile);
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
    await api('DELETE', `/api/admin/dishes/${button.dataset.id}`);
    await loadMenu();
    $('#editor').close();
    render();
    toast('Блюдо удалено');
  } catch (e) { if (e.status === 401) fail(e); else formError(e.message); }
}

// ---------- события ----------

const actions = {
  view: (b) => { view = b.dataset.view; if (view === 'menu') menu = null; render(); },
  phase: (b) => { phase = b.dataset.phaseName; render(); },
  step,
  sound: toggleSound,
  logout: async () => { try { await api('POST', '/api/admin/logout', {}); orders = new Map(); showLogin(); } catch (e) { fail(e); } },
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
  if (t.id === 'photo') return pickPhoto(t);
  if (t.dataset.discount) {
    const d = findDish(t.dataset.discount);
    const value = Number(t.value);
    return patchDish(d.id, { discount: value }, value ? `${d.name}: скидка ${value}%` : `${d.name}: без скидки`);
  }
  if (t.dataset.available) {
    const d = findDish(t.dataset.available);
    return patchDish(d.id, { available: t.checked }, `${d.name}: ${t.checked ? 'снова в наличии' : 'закончилось'}`);
  }
  if (t.id === 'restaurant') {
    try {
      restaurant = (await api('PUT', '/api/admin/settings', { restaurantName: t.value })).restaurantName;
      toast('Название сохранено');
    } catch (err) { fail(err); }
    render();
  }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'dish-form') return saveDish(e.target);
  const button = $('button', e.target);
  button.disabled = true;
  try {
    await api('POST', '/api/admin/login', { password: new FormData(e.target).get('password') });
    await start();
  } catch (err) { showLogin(err.message); }
});

async function start() {
  try {
    await loadOrders();
  } catch (e) {
    if (e.status === 401) return showLogin();
    offline = true;
  }
  showShell();
  listen();
}
start();
