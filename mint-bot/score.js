// Karne: gönderilen bildirimlerin sonradan ne yaptığı. Yalnız /sonuc yazılınca gösterilir, kendisi bildirim göndermez.
import { holder } from './info.js';

const DAY = 864e5, KEEP = 14 * DAY, MAX = 1500;
const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const KINDS = {
  guest: '🛒 SERCAN', big: '🐳 Büyük cüzdan', fast: '⚡ Erken avcı', tracked: '⭐ Takip', founder: '👑 Kurucu',
  buyers: '🔥 3 alıcı', gift: '🎁 NFT geldi', sequel: '🧬 Ekip', bigdev: '🛠 Büyük dev', dev: '🛠 Takip dev',
};

export function remember(state, a, mcap, now = Date.now()) {
  const list = state.history ?? [];
  const kind = Object.keys(KINDS).find(k => a.reasons.includes(k));
  if (!kind) return;
  const rank = kind === 'big' ? Math.min(99, ...(a.big ?? []).map(([, label]) => holder(label).rank)) : 99;
  const row = { t: now, name: a.entity.name || a.entity.symbol || 'İsimsiz', token: a.entity.token ?? null, kind };
  if (a.guest) row.guest = a.guest;
  if (rank < 99) row.rank = rank;
  if (mcap > 0) Object.assign(row, { m0: mcap, max: mcap, now: mcap });
  state.history = [...list, row].filter(h => h.t > now - KEEP).slice(-MAX);
}

// Son 7 günün tokenlarının değeri yenilenir. Bildirim anında fiyat yoksa ilk 20 dakikadaki fiyat başlangıç sayılır.
export async function refresh(state, fetchFn = fetch, now = Date.now()) {
  const list = (state.history ?? []).filter(h => h.token && h.t > now - 7 * DAY);
  const ids = [...new Set(list.map(h => h.token))];
  for (let i = 0; i < ids.length; i += 30) {
    const url = 'https://api.dexscreener.com/tokens/v1/ink/' + ids.slice(i, i + 30).join(',');
    const r = await fetchFn(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`DexScreener ${r.status}`);
    const best = new Map();
    for (const p of await r.json()) {
      const a = p.baseToken?.address?.toLowerCase(), liq = p.liquidity?.usd ?? 0;
      if (a && !(best.get(a)?.liq >= liq)) best.set(a, { liq, mcap: p.marketCap ?? p.fdv });
    }
    for (const h of list) {
      const m = best.get(h.token);
      if (!(m?.mcap > 0)) continue;
      if (!h.m0) {
        if (now - h.t > 12e5) continue;
        h.m0 = h.max = m.mcap;
      }
      h.now = m.liq < 300 ? 0 : m.mcap; // havuzu boşalmış token satılamaz
      h.max = Math.max(h.max, h.now);
    }
  }
}

const times = v => v >= 10 ? `${Math.round(v)}x` : `${v.toFixed(1)}x`;
const pct = v => v >= 2 ? times(v) : `${v >= 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`;
const usd = n => n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`;
function median(list) {
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function groups(list, key) {
  const out = new Map();
  for (const h of list) out.set(key(h), [...(out.get(key(h)) ?? []), h]);
  return [...out];
}
function line(name, list) {
  const doubled = list.filter(h => h.max >= 2 * h.m0).length;
  return `${name}: ${list.length} bildirim · ${doubled} tanesi 2x gördü · şu an ortanca ${pct(median(list.map(h => h.now / h.m0)))}`;
}

export function report(state, days = 7, now = Date.now()) {
  const all = (state.history ?? []).filter(h => h.t > now - days * DAY), ok = all.filter(h => h.m0);
  if (!all.length) return 'Henüz kayıt yok. Bundan sonra gelen bildirimler burada birikir.';
  const L = [`📊 <b>Son ${days} günün karnesi</b>`, `${all.length} bildirim${all.length > ok.length ? ` (${all.length - ok.length} tanesinin fiyatı yok)` : ''}`];
  if (!ok.length) return L.join('\n');
  L.push('', line('<b>Hepsi</b>', ok), '', '<b>Türüne göre</b>');
  for (const [k, list] of groups(ok, h => h.kind).sort((a, b) => b[1].length - a[1].length)) L.push(line(KINDS[k], list));
  const top = ok.filter(h => h.kind === 'big' && h.rank <= 3);
  if (top.length) L.push(line('🔴 ilk 3 holder', top));
  const guests = groups(ok.filter(h => h.guest), h => h.guest).sort((a, b) => a[0] - b[0]);
  if (guests.length) L.push('', '<b>SERCAN cüzdanları</b>', ...guests.map(([g, list]) => line(`${g}. WALLET`, list)));
  const seen = new Set(), best = [];
  for (const h of [...ok].sort((a, b) => b.max / b.m0 - a.max / a.m0)) {
    if (seen.has(h.token) || best.length === 5) continue;
    seen.add(h.token);
    best.push(`• ${esc([...h.name].slice(0, 25).join(''))} ${usd(h.m0)} → en yüksek ${usd(h.max)} (${pct(h.max / h.m0)}) · şimdi ${usd(h.now)}`);
  }
  L.push('', '<b>En çok yükselenler</b>', ...best);
  L.push('', 'Değerler 10 dakikada bir ölçülür, aradaki kısa zirveler kaçabilir. "2x gördü", o kazancı almak mümkündü demek değildir.');
  return L.join('\n');
}
