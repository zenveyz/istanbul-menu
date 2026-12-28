// Вид ресторана: вся палитра получается из одного цвета. Файл общий для страниц, сервера и демо.
export const DEFAULT_COLOR = '#2d5289';
export const ORNAMENTS = { '': 'Без рисунка', istanbul: 'Стамбул' };

const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** share: сколько первого цвета в смеси, от 0 до 1. */
const mix = (a, b, share) => `#${parse(a).map((v, i) => Math.round(v * share + parse(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
const light = (hex) => parse(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Белые надписи должны читаться, поэтому слишком светлый цвет темнеет сам. */
export function readable(color) {
  let c = color;
  while (1.05 / (light(c) + 0.05) < 4.5) c = mix(c, '#000000', 0.93);
  return c;
}

/** Фон тёплый и почти белый, тёмные окна приглушённые: так глаза меньше устают. */
export function palette(color = DEFAULT_COLOR) {
  const main = readable(color);
  return {
    '--main': main, '--main-dark': mix(main, '#16181f', 0.82), '--main-soft': mix(main, '#fbf9f6', 0.09), '--paper': mix(main, '#fbf9f6', 0.02), '--edge': mix(main, '#ddd8d0', 0.22),
    '--night': mix(main, '#1b1d26', 0.46), '--night-2': mix(main, '#1b1d26', 0.68), '--ground': mix(main, '#12141b', 0.22), '--night-mute': mix(main, '#f4f2ee', 0.2),
  };
}

/** Пять оттенков цвета ресторана от тёмного к светлому: доли в диаграмме. */
export function ramp(color) {
  const main = readable(color);
  return [mix(main, '#000000', 0.68), main, mix(main, '#ffffff', 0.81), mix(main, '#ffffff', 0.65), mix(main, '#ffffff', 0.51)];
}

/** Всё, что вид ресторана меняет в стилях: цвета, рисунок и обложка под тёмными окнами. */
export function lookVars(look) {
  const colors = palette(look.color);
  return {
    ...colors,
    '--ornament': look.ornament === 'istanbul' ? 'block' : 'none',
    '--cover': look.cover ? `url("${look.cover}")` : 'none',
    '--shade': `${colors['--night']}c4`, '--shade-2': `${colors['--night-2']}c4`,
  };
}

/** Применяет вид к открытой странице. */
export function applyLook(look) {
  for (const [name, value] of Object.entries(lookVars(look))) document.documentElement.style.setProperty(name, value);
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Иконка вкладки: логотип, а без него первая буква названия. */
export function iconUrl(restaurant, look) {
  if (look.logo) return look.logo;
  if (look.ornament === 'istanbul') return 'img/icon.svg';
  const letter = esc([...restaurant.trim()][0]?.toUpperCase() ?? '');
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="${readable(look.color)}"/><text x="32" y="45" font-family="Georgia,serif" font-size="38" text-anchor="middle" fill="#fff">${letter}</text></svg>`)}`;
}

/** Иконка и цвета: нужны и меню, и админке. */
export function lookHtml({ restaurant, look }) {
  const icon = iconUrl(restaurant, look);
  return `<link rel="icon" href="${esc(icon)}">
${icon.startsWith('data:') ? '' : `<link rel="apple-touch-icon" href="${esc(look.logo || 'img/icon-180.png')}">\n`}<style>:root { ${Object.entries(lookVars(look)).map(([k, v]) => `${k}: ${v}`).join('; ')} }</style>`;
}

/** Начало страницы меню: название, превью для мессенджеров, иконка и цвета. site: полный адрес страницы, без него картинки в превью не будет. */
export function headHtml({ restaurant, look, site = '', title = `${restaurant}: меню` }) {
  const about = esc(look.description || 'Меню с фото: выбери блюда и закажи прямо со стола.');
  const picture = look.cover || (look.ornament === 'istanbul' ? 'img/preview.jpg' : '');
  return `<title>${esc(title)}</title>
<meta name="description" content="${about}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${about}">
${site && picture ? `<meta property="og:image" content="${esc(site + picture)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
` : ''}${lookHtml({ restaurant, look })}`;
}
