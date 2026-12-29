// Готовые стили меню: что где стоит на экране. Цвета и шрифты в look.js, отступы и размеры в skins.css.
// У классики своего стиля нет: её рисует menu.js. a: надписи, меню и корзина с открытой страницы.
import { $, esc, icon, num } from './ui.js';

const picture = (d, lazy = true) => `<img src="${esc(d.photo || 'img/plate.svg')}" alt=""${lazy ? ' loading="lazy"' : ''}>`;
const cost = (d) => `<span class="cost">${d.discount ? `<s>${num(d.price)}</s> ` : ''}${num(d.finalPrice)}</span>`;
export const bookButton = (a) => (a.menu.booking ? `<button type="button" class="to-book" data-act="book">${a.mine ? a.t.book.mine : a.t.book.open}</button>` : '');

/** Название, запись на столик, номер стола и язык: одинаково во всех стилях. */
const top = (a) => `<div class="top-row"><h1>${a.menu.look.logo ? `<img class="logo" src="${esc(a.menu.look.logo)}" alt="">` : ''}${esc(a.menu.restaurant)}</h1>${bookButton(a)}</div>
<div class="top-row small"><p>${a.table.number ? a.t.table(a.table.number) : ''}</p>${a.langs()}</div>`;
const chips = (a, tabs, current) => tabs.map((x) => `<button type="button" data-act="tab" data-tab="${esc(x.id)}" aria-pressed="${x.id === current}">${esc(x.name)}</button>`).join('');

// ---------- «Уголь» и «Белая скатерть»: список без картинок, фото открывается на весь экран ----------

const line = (a, d) => { const n = a.qty(d.id); return `<button type="button" class="dish-line${d.available ? '' : ' gone'}" data-act="open" data-id="${esc(d.id)}"><span class="line-title">${n ? `<b>${n} ×</b> ` : ''}${esc(a.nameOf(d))}${a.badge(d)}</span>${d.available ? cost(d) : `<span class="gone-label">${a.t.gone}</span>`}</button>`; };

/** byTab: на экране одна категория, остальные за кнопками внизу. Иначе всё меню подряд. */
const listSkin = (byTab) => {
  const list = (a) => {
    const tabs = a.tabs().filter((x) => x.id !== 'all').sort((x, y) => (x.id === 'sale') - (y.id === 'sale')); // скидки последними
    const current = tabs.find((x) => x.id === a.tab) ?? tabs.find((x) => x.id !== 'sale');
    $('#tabs').hidden = !byTab || tabs.length < 2;
    $('#tabs').innerHTML = chips(a, tabs, current?.id);
    const groups = byTab ? current?.groups ?? [] : a.tabs()[0].groups;
    $('#list').innerHTML = groups.map((g) => `<section><h2>${esc(g.name)}</h2>${g.dishes.map((d) => line(a, d)).join('')}</section>`).join('');
  };
  return {
    head: (a) => `${a.menu.look.cover ? `<div class="cover"><img src="${esc(a.menu.look.cover)}" alt=""></div>` : ''}${top(a)}`,
    list,
    changed: list,
    dish: (a, d) => `<div class="shot${d.full ? ' full' : ''}">${picture(d, false)}</div>
<div class="shot-top"><button type="button" class="round" data-act="close" aria-label="${a.t.close}">${icon('close')}</button>${d.discount ? `<span class="off">−${d.discount}%</span>` : ''}</div>
<div class="shot-text"><h2 id="dish-name">${esc(a.nameOf(d))}</h2><div class="shot-about"><p class="about">${esc(a.aboutOf(d))}</p><p class="made">${[a.portion(d), d.ingredients.length ? a.madeOf(d).join(', ').toLowerCase() : ''].filter(Boolean).map(esc).join('. ')}</p></div></div>
<div class="shot-foot" id="buy"></div>`,
    buy: (a, d) => {
      const n = a.qty(d.id);
      const name = esc(a.nameOf(d));
      const main = !d.available ? `<button type="button" class="btn" disabled>${a.t.goneToday}</button>`
        : n ? `<div class="buy-count"><button type="button" data-act="less" data-id="${esc(d.id)}" aria-label="${a.t.less}: ${name}">${icon('minus')}</button><span aria-live="polite">${a.t.inOrder(n)}</span><button type="button" data-act="add" data-id="${esc(d.id)}" aria-label="${a.t.add}: ${name}">${icon('plus')}</button></div>`
          : `<button type="button" class="btn split" data-act="add" data-id="${esc(d.id)}"><span>${a.t.toOrder}</span><span>${a.sum(d.finalPrice)}</span></button>`;
      return `${main}<button type="button" class="next-dish" data-act="next-dish" data-id="${esc(d.id)}" aria-label="${a.t.nextDish}">${icon('next')}</button>`;
    },
  };
};

// ---------- «Гранат»: одно блюдо на экране, остальные листаются пальцем или лентой внизу ----------

let shownId = null;
const pome = {
  current: (a) => a.menu.dishes.find((d) => d.id === shownId) ?? a.menu.dishes[0],
  head: top,
  list(a, turned = false) {
    const d = pome.current(a);
    shownId = d.id;
    $('#tabs').hidden = true;
    $('#list').innerHTML = `<div class="stage${turned ? ' turned' : ''}"><button type="button" class="plate" data-act="open" data-id="${esc(d.id)}" aria-label="${a.t.details}: ${esc(a.nameOf(d))}">${picture(d, false)}</button>
<div class="stage-text"><h2>${esc(a.nameOf(d))}</h2><p>${esc(a.aboutOf(d))}</p></div><div class="picker" id="picker"></div></div>
<nav class="strip" aria-label="${a.t.categories}">${a.menu.dishes.map((x) => `<button type="button" data-act="show-dish" data-id="${esc(x.id)}" aria-label="${esc(a.nameOf(x))}" aria-pressed="${x.id === d.id}">${picture(x)}</button>`).join('')}</nav>`;
    pome.changed(a);
    pome.center();
  },
  center() { const strip = $('.strip'); const b = $('[aria-pressed="true"]', strip); strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2; },
  changed(a) {
    const d = pome.current(a);
    const n = a.qty(d.id);
    const name = esc(a.nameOf(d));
    const focused = $('#picker').contains(document.activeElement) ? document.activeElement.dataset.act : null;
    $('#picker').innerHTML = `<button type="button" class="minus" data-act="less" data-id="${esc(d.id)}" aria-label="${a.t.less}: ${name}"${n ? '' : ' disabled'}>${icon('minus')}</button>
<div>${a.price(d)}<span aria-live="polite">${!d.available ? a.t.gone : n ? a.t.inOrder(n) : esc(a.portion(d))}</span></div>
<button type="button" class="plus" data-act="add" data-id="${esc(d.id)}" aria-label="${a.t.add}: ${name}"${d.available ? '' : ' disabled'}>${icon('plus')}</button>`;
    if (focused) ($(`#picker [data-act="${focused}"]:not(:disabled)`) ?? $('#picker button:not(:disabled)'))?.focus();
  },
  show(a, id) {
    shownId = id;
    const focused = document.activeElement?.closest('.strip');
    const left = $('.strip').scrollLeft;
    pome.list(a, true);
    const to = $('.strip').scrollLeft;
    $('.strip').scrollLeft = left; // лента плавно доезжает, а не прыгает
    $('.strip').scrollTo({ left: to, behavior: 'smooth' });
    if (focused) $('.strip [aria-pressed="true"]').focus({ preventScroll: true });
  },
  /** Перелистнуть на step блюд, по кругу. */
  turn(a, step) { const { dishes } = a.menu; const i = dishes.indexOf(pome.current(a)); pome.show(a, dishes[(i + step + dishes.length) % dishes.length].id); },
};

// ---------- «Базар»: нажал на плитку, и блюдо в заказе ----------

const TINTS = 5; // столько цветов у плиток в skins.css
const tileBody = (a, d) => {
  const n = a.qty(d.id);
  const name = esc(a.nameOf(d));
  return `<button type="button" class="tile-add" data-act="${d.available ? 'add' : 'open'}" data-id="${esc(d.id)}" aria-label="${a.t.add}: ${name}, ${a.sum(d.finalPrice)}"><span>${name}</span>${d.available ? cost(d) : `<span class="cost">${a.t.gone}</span>`}</button><div class="tile-pic" aria-hidden="true">${picture(d)}</div>
${n ? `<b class="tile-count" aria-live="polite">${n}</b><button type="button" class="tile-less" data-act="less" data-id="${esc(d.id)}" aria-label="${a.t.less}: ${name}">${icon('minus')}</button>` : `<button type="button" class="tile-info" data-act="open" data-id="${esc(d.id)}" aria-label="${a.t.details}: ${name}">i</button>`}`;
};
const bazaar = {
  head: top,
  list(a) {
    const tabs = a.tabs();
    const current = tabs.find((x) => x.id === a.tab) ?? tabs[0];
    const order = a.menu.dishes;
    const dishes = [...new Set(current.groups.flatMap((g) => g.dishes))];
    $('#tabs').hidden = tabs.length < 3;
    $('#tabs').innerHTML = chips(a, tabs, current.id);
    // Сосед справа и сосед снизу всегда другого цвета.
    $('#list').innerHTML = `<div class="tiles">${dishes.map((d) => `<article class="tile tint-${(Math.floor(order.indexOf(d) / 2) + (order.indexOf(d) % 2) * 2) % TINTS}${d.available ? '' : ' gone'}${a.qty(d.id) ? ' on' : ''}" data-tile="${esc(d.id)}">${tileBody(a, d)}</article>`).join('')}</div>`;
  },
  changed(a, id) {
    const tile = $(`[data-tile="${CSS.escape(id)}"]`);
    if (!tile) return;
    const focused = tile.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    tile.innerHTML = tileBody(a, a.menu.dishes.find((d) => d.id === id));
    tile.classList.toggle('on', a.qty(id) > 0);
    if (focused) ($(`[data-act="${focused}"]`, tile) ?? $('button', tile)).focus();
  },
};

export const SKINS = { coal: listSkin(true), linen: listSkin(false), pome, bazaar };
