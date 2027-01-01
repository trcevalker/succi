// Risk kartı: puan ibresi ve sekiz kontrol tek görselde.
import { fileURLToPath } from 'node:url';
const font = n => fileURLToPath(new URL(`font/${n}.ttf`, import.meta.url));
const C = { green: '#2fd180', yellow: '#ffc83d', orange: '#ff8b3d', red: '#ff5263', gray: '#7d8496' };
const x = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x1f]/g, '');
const cut = (s, n) => { const t = [...String(s ?? '').replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}\p{P} $+]/gu, '').trim()]; return t.length > n ? t.slice(0, n - 1).join('') + '…' : t.join(''); };
const at = (deg, r, cx = 540, cy = 560) => [cx - r * Math.cos(deg * Math.PI / 180), cy - r * Math.sin(deg * Math.PI / 180)].map(v => v.toFixed(1)).join(' ');
const arc = (a, b, r, color) => `<path d="M ${at(a, r)} A ${r} ${r} 0 0 1 ${at(b, r)}" fill="none" stroke="${color}" stroke-width="44"/>`;
const mark = { // yazı tipine bağlı kalmayan simgeler
  green: '<path d="M-13 1 L-4 11 L14 -10"/>', yellow: '<path d="M0 -14 V4 M0 13 V14"/>', orange: '<path d="M0 -14 V4 M0 13 V14"/>',
  red: '<path d="M-11 -11 L11 11 M11 -11 L-11 11"/>', gray: '<path d="M-11 0 H11"/>',
};

// İlk 5 holder aldıysa kartın üstüne şerit: 1 numara dolu kırmızı, 2-3 kırmızı yazı, 4-5 turuncu yazı.
const strip = top => {
  const w = cut(top.best, 20), color = top.rank <= 3 ? '#ff1f3d' : C.orange;
  return top.rank === 1 ? `<rect width="1080" height="200" fill="#f0001f"/><text x="540" y="108" font-size="${w.length > 13 ? 76 : 96}" font-weight="800" fill="#fff" text-anchor="middle">${x(w)} ALDI</text><text x="540" y="168" font-size="42" font-weight="800" fill="#ffd02e" text-anchor="middle">1 NUMARALI HOLDER</text>`
    : `<rect x="40" y="30" width="1000" height="120" rx="26" fill="#1b2030" stroke="${color}" stroke-width="6"/><text x="540" y="112" font-size="${w.length > 13 ? 52 : 64}" font-weight="800" fill="${color}" text-anchor="middle">${x(w)} aldı</text>`;
};

export function cardSvg({ name, symbol, sub, photo, trust: t, top }) {
  const H = top ? top.rank === 1 ? 200 : 130 : 0;
  const pic = photo && /^image\/(png|jpe?g|webp|gif)$/.test(photo.type) ? `data:${photo.type};base64,${Buffer.from(photo.body).toString('base64')}` : null;
  const title = cut(name, 20) || cut(symbol, 12) || 'İsimsiz token', g = t.total;
  const zones = [[0, 30, 'red'], [30, 50, 'orange'], [50, 80, 'yellow'], [80, 100, 'green']];
  const tiles = t.rows.map((r, i) => {
    const X = 40 + (i % 2) * 510, Y = 700 + Math.floor(i / 2) * 128;
    return `<g transform="translate(${X} ${Y})"><rect width="490" height="112" rx="22" fill="#1b2030"/><circle cx="58" cy="56" r="31" fill="${C[r.color]}"/>
<g transform="translate(58 56)" stroke="#10131d" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none">${mark[r.color]}</g>
<text x="108" y="46" font-size="25" fill="#a4abbd">${x(r.title)}</text><text x="108" y="83" font-size="${r.text.length > 24 ? 25 : 30}" font-weight="800" fill="#fff">${x(r.text)}</text></g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="${1330 + H}" viewBox="0 0 1080 ${1330 + H}" font-family="Inter" font-weight="600">
<defs><clipPath id="p"><rect x="40" y="40" width="150" height="150" rx="34"/></clipPath></defs><rect width="1080" height="${1330 + H}" fill="#10131d"/>${top ? strip(top) : ''}<g transform="translate(0 ${H})">
<rect x="40" y="40" width="150" height="150" rx="34" fill="#2a3147"/>${pic ? `<image clip-path="url(#p)" x="40" y="40" width="150" height="150" preserveAspectRatio="xMidYMid slice" xlink:href="${pic}"/>` : `<text x="115" y="140" font-size="76" font-weight="800" fill="#fff" text-anchor="middle">${x([...title][0].toUpperCase())}</text>`}
<text x="220" y="108" font-size="${title.length > 14 ? 50 : 62}" font-weight="800" fill="#fff">${x(title)}</text><text x="220" y="164" font-size="32" fill="#a4abbd">${x(sub)}</text>
${zones.map(([a, b, c]) => arc(a * 1.8 + (a ? .8 : 0), b * 1.8 - (b < 100 ? .8 : 0), 290, g == null ? '#2a3147' : C[c])).join('')}
${g == null ? '' : `<path d="M ${at(g * 1.8, 256)} L ${at(g * 1.8 - 5, 214)} L ${at(g * 1.8 + 5, 214)} Z" fill="#fff" stroke="#fff" stroke-width="8" stroke-linejoin="round"/>`}
<text x="540" y="${g == null ? 520 : 525}" font-size="${g == null ? 120 : 150}" font-weight="800" fill="${C[t.level]}" text-anchor="middle">${g ?? '?'}</text>
<text x="540" y="572" font-size="30" fill="#a4abbd" text-anchor="middle">${g == null ? 'puan için erken' : 'güven puanı / 100'}</text>
<text x="540" y="655" font-size="48" font-weight="800" fill="${C[t.level]}" text-anchor="middle">${x(t.verdict)}</text>${tiles}
<text x="540" y="1256" font-size="32" font-weight="800" fill="#fff" text-anchor="middle">${t.limit ? x(`Tek alımda ~${t.limit} üstü fiyatı %5+ oynatır`) : 'Alım sınırı için likidite verisi yok'}</text>
<text x="540" y="1299" font-size="25" fill="#7d8496" text-anchor="middle">Otomatik kontrol. Kazanç garantisi değildir.</text></g>${top?.rank === 1 ? `<rect x="9" y="9" width="1062" height="${1312 + H}" fill="none" stroke="#f0001f" stroke-width="18"/>` : ''}</svg>`;
}

// Listedeki büyük cüzdan proje çıkarınca gönderilen kırmızı alarm görseli.
export function alarmSvg({ name, symbol, title, who, worth, team, photo }) {
  const pic = photo && /^image\/(png|jpe?g|webp|gif)$/.test(photo.type) ? `data:${photo.type};base64,${Buffer.from(photo.body).toString('base64')}` : null;
  const n = cut(name, 22) || cut(symbol, 12) || 'İsimsiz proje', tag = cut(symbol, 12), w = cut(who, 34);
  const tape = y => `<g transform="translate(0 ${y})"><rect width="1080" height="70" fill="#ffd02e"/>${Array.from({ length: 11 }, (_, i) => `<path d="M${i * 108 - 40} 70 L${i * 108 + 14} 0 H${i * 108 + 68} L${i * 108 + 14} 70 Z" fill="#14060a"/>`).join('')}</g>`;
  const siren = X => `<g transform="translate(${X} 215)"><g stroke="#fff" stroke-width="12" stroke-linecap="round"><path d="M0 -92 V-120 M-72 -62 L-94 -84 M72 -62 L94 -84 M-98 0 H-126 M98 0 H126"/></g><path d="M-58 44 V-4 A58 58 0 0 1 58 -4 V44 Z" fill="#fff"/><rect x="-78" y="50" width="156" height="30" rx="10" fill="#fff"/><circle cy="6" r="20" fill="#e4002b"/></g>`;
  const top = pic ? 750 : 610;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="1080" viewBox="0 0 1080 1080" font-family="Inter" font-weight="600" text-anchor="middle">
<defs><clipPath id="p"><rect x="425" y="488" width="230" height="230" rx="40"/></clipPath></defs><rect width="1080" height="1080" fill="#e4002b"/>${tape(0)}${tape(1010)}${siren(170)}${siren(910)}
<text x="540" y="195" font-size="64" font-weight="800" fill="#fff">KIRMIZI</text><text x="540" y="270" font-size="64" font-weight="800" fill="#fff">ALARM</text>
<rect x="40" y="335" width="1000" height="130" rx="26" fill="#fff"/><text x="540" y="423" font-size="${title.length > 20 ? 62 : 74}" font-weight="800" fill="#e4002b">${x(title)}!</text>
${pic ? `<image clip-path="url(#p)" x="425" y="488" width="230" height="230" preserveAspectRatio="xMidYMid slice" xlink:href="${pic}"/><rect x="425" y="488" width="230" height="230" rx="40" fill="none" stroke="#fff" stroke-width="8"/>` : ''}
<text x="540" y="${top + 50}" font-size="${n.length > 16 ? 62 : pic ? 70 : 100}" font-weight="800" fill="#fff">${x(n)}</text>${tag && !pic ? `<text x="540" y="${top + 125}" font-size="46" fill="#ffd9df">${x(tag)}</text>` : ''}
<rect x="40" y="845" width="1000" height="140" rx="26" fill="#14060a"/><text x="540" y="905" font-size="${w.length > 24 ? 36 : 46}" font-weight="800" fill="#fff">${x(w)}</text>
<text x="540" y="959" font-size="34" fill="#ffd02e">${worth ? x(`Ink'te yaklaşık ${worth} varlığı var`) : team ? 'Beklediğin ekip' : 'Listendeki büyük cüzdan'}</text></svg>`;
}

const png = async svg => {
  const { Resvg } = await import('@resvg/resvg-js');
  const opt = { font: { fontFiles: [font('Inter_600SemiBold'), font('Inter_800ExtraBold')], loadSystemFonts: false, defaultFontFamily: 'Inter' } };
  return { type: 'image/png', body: new Resvg(svg, opt).render().asPng() };
};
export const riskCard = async o => png(cardSvg(o));
export const alarmCard = async o => png(alarmSvg(o));
