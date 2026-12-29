// Вид ресторана: вся палитра получается из одного цвета. Файл общий для страниц, сервера и демо.
export const DEFAULT_COLOR = '#2d5289';
export const ORNAMENTS = { '': 'Без рисунка', istanbul: 'Стамбул' };

/**
 * Готовые стили меню: цвета и шрифты заданы заранее, расположение в public/skins.js и skins.css.
 * color: цвет для админки и иконки. full: в этом стиле фото блюда может занимать весь экран.
 */
export const STYLES = {
  '': { name: 'Классика', about: 'Светлый список с круглыми тарелками. Цвет выбираешь сам.' },
  coal: {
    name: 'Уголь', about: 'Чёрный фон и фото блюда во весь экран.', color: '#a34a22', full: true, fonts: 'Golos+Text:wght@400;500;600&family=Tenor+Sans',
    vars: { '--paper': '#0a0908', '--ink': '#f4efea', '--soft': '#d5ccc4', '--mute': '#b9afa7', '--line': '#35302c', '--card': '#16120f', '--edge': '#6b6059', '--main': '#f4efea', '--on-main': '#0a0908', '--main-dark': '#ffffff', '--main-soft': '#25201c', '--red': '#ff9a5c', '--gold': '#ff9a5c', '--night': '#1a1411', '--night-2': '#0a0908', '--ground': '#050403', '--night-mute': '#d5ccc4', '--shade': '#0a0908cc', '--shade-2': '#0a0908f0', '--moon': '#f4efea', '--display': '"Tenor Sans", Georgia, serif', '--r': '4px', '--r-small': '4px', '--r-card': '4px', '--r-window': '20px' },
  },
  linen: {
    name: 'Белая скатерть', about: 'Белое на белом, тонкие буквы и много воздуха.', color: '#424855', full: true, fonts: 'Jost:wght@300;400;500;600',
    vars: { '--paper': '#ffffff', '--ink': '#1b1c1f', '--soft': '#44464b', '--mute': '#5f6268', '--line': '#e6e6e8', '--card': '#ffffff', '--edge': '#a9abb0', '--main': '#1b1c1f', '--on-main': '#ffffff', '--main-dark': '#000000', '--main-soft': '#f1f1f2', '--red': '#9e2b1e', '--gold': '#f0e3c8', '--night': '#3a3c42', '--night-2': '#1b1c1f', '--ground': '#141517', '--night-mute': '#d3d4d8', '--shade': '#1b1c1fb8', '--shade-2': '#1b1c1fe0', '--display': 'Jost, "Century Gothic", sans-serif', '--font': 'Jost, "Century Gothic", sans-serif', '--r': '30px', '--r-small': '14px', '--r-card': '18px' },
  },
  pome: {
    name: 'Гранат', about: 'Тёмный гранатовый фон, одно большое блюдо, листаешь пальцем.', color: '#8f2a48', fonts: 'Golos+Text:wght@400;500;600&family=Yeseva+One',
    vars: { '--paper': '#2a0b18', '--ink': '#fbedef', '--soft': '#f0d5db', '--mute': '#e3c3cb', '--line': '#5a2238', '--card': '#3b1122', '--edge': '#b77c8d', '--main': '#ff8b78', '--on-main': '#2a0b18', '--main-dark': '#ffa394', '--main-soft': '#4b1a2f', '--red': '#ff8b78', '--gold': '#ffb8a8', '--night': '#511830', '--night-2': '#2a0b18', '--ground': '#1c0610', '--night-mute': '#e3c3cb', '--shade': '#2a0b18c4', '--shade-2': '#2a0b18c4', '--moon': '#fbedef', '--display': '"Yeseva One", Georgia, serif', '--r': '30px', '--r-small': '18px', '--r-card': '24px' },
  },
  bazaar: {
    name: 'Базар', about: 'Цветные плитки: нажал на блюдо, и оно в заказе.', color: '#3a3a78', fonts: 'Rubik:wght@400;500;700&family=Unbounded:wght@700',
    vars: { '--paper': '#ffffff', '--ink': '#20203a', '--soft': '#3d3d58', '--mute': '#5d5d78', '--line': '#e6e6ef', '--card': '#ffffff', '--edge': '#a5a5bb', '--main': '#20203a', '--on-main': '#ffffff', '--main-dark': '#34345a', '--main-soft': '#efeff4', '--red': '#b8351d', '--gold': '#ffcb52', '--night': '#34345a', '--night-2': '#20203a', '--ground': '#14142a', '--night-mute': '#d9d9e8', '--shade': '#20203ac4', '--shade-2': '#20203ac4', '--moon': '#ffcb52', '--display': 'Unbounded, "Arial Black", sans-serif', '--font': 'Rubik, system-ui, sans-serif', '--r': '20px', '--r-small': '16px', '--r-card': '28px', '--r-window': '32px' },
  },
};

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

/** Что подключить странице гостя в готовом стиле: шрифты и расположение. */
export function styleSheets(look) {
  const { fonts } = STYLES[look.style ?? ''] ?? {};
  return fonts ? [`https://fonts.googleapis.com/css2?family=${fonts}&display=swap`, 'skins.css'] : [];
}

/** Цвета страницы гостя: у готового стиля свои. */
export const guestVars = (look) => ({ ...lookVars(look), ...STYLES[look.style ?? '']?.vars });

/** Применяет вид к открытой странице. */
export function applyLook(look, vars = lookVars(look)) {
  for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value);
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
export function lookHtml({ restaurant, look }, vars = lookVars(look)) {
  const icon = iconUrl(restaurant, look);
  return `<link rel="icon" href="${esc(icon)}">
${icon.startsWith('data:') ? '' : `<link rel="apple-touch-icon" href="${esc(look.logo || 'img/icon-180.png')}">\n`}<style>:root { ${Object.entries(vars).map(([k, v]) => `${k}: ${v}`).join('; ')} }</style>`;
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
` : ''}${styleSheets(look).map((href) => `<link rel="stylesheet" href="${href.replaceAll('&', '&amp;')}">
`).join('')}${lookHtml({ restaurant, look }, guestVars(look))}`;
}
