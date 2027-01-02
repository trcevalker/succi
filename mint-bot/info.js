// Bildirimin içeriği: resim, site ve OpenSea linkleri, mesaj metni.
import { lookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { SEL, decodeString } from './chain.js';

const blocked = new BlockList();
for (const [n, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) blocked.addSubnet(n, p, 'ipv4');
for (const [n, p] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0', 96]]) blocked.addSubnet(n, p, 'ipv6');

export const resolveUri = u => u.startsWith('ipfs://') ? 'https://ipfs.io/ipfs/' + u.slice(7).replace(/^ipfs\//, '')
  : u.startsWith('ar://') ? 'https://arweave.net/' + u.slice(5) : u;

// Bu adresleri tanımadığımız kontratlar veriyor: yalnız https, iç ağa istek yok, boyut sınırlı.
export async function safeGet(uri, max = 8e6) {
  uri = resolveUri(uri.trim());
  if (uri.startsWith('data:')) {
    const i = uri.indexOf(','), head = uri.slice(5, i), body = uri.slice(i + 1);
    let text = body;
    if (!head.endsWith(';base64')) try { text = decodeURIComponent(body); } catch { /* kaçışsız yazılmış */ }
    return { type: head.split(';')[0], body: Buffer.from(text, head.endsWith(';base64') ? 'base64' : 'utf8') };
  }
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(uri);
    if (u.protocol !== 'https:' || isIP(u.hostname.replace(/[[\]]/g, ''))) throw new Error('izin verilmeyen adres');
    for (const { address, family } of await lookup(u.hostname, { all: true }))
      if (blocked.check(address, family === 6 ? 'ipv6' : 'ipv4')) throw new Error('iç ağ adresi');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { uri = new URL(r.headers.get('location'), u).href; continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const parts = []; let size = 0;
    for await (const c of r.body) { if ((size += c.length) > max) throw new Error('dosya çok büyük'); parts.push(c); }
    return { type: (r.headers.get('content-type') ?? '').split(';')[0], body: Buffer.concat(parts) };
  }
  throw new Error('çok fazla yönlendirme');
}

export async function toPhoto({ type, body }) {
  const start = body.subarray(0, 300).toString('utf8').trimStart();
  if (type.includes('svg') || /^(<\?xml|<svg)/.test(start)) {
    const { Resvg } = await import('@resvg/resvg-js');
    return { type: 'image/png', body: new Resvg(body.toString('utf8'), { fitTo: { mode: 'width', value: 800 } }).render().asPng() };
  }
  return /^image\/(png|jpe?g|webp|gif)$/.test(type) ? { type, body } : null;
}

const httpUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && x.href.length < 300 ? x.href : null; } catch { return null; } };
const NOISE = /(openzeppelin|github|githubusercontent|ethereum\.org|soliditylang|eips|etherscan|consensys|solady|vectorized|mozilla|w3\.org|wikipedia|hardhat|uniswap|ipfs|arweave|blockscout|inkonchain|stackexchange|medium\.com|readthedocs|spdx|gnu\.org|remix|npmjs|opensea|xn--2-umb)/i;

export function linksFromSource(src) {
  const urls = [...new Set((src ?? '').match(/https:\/\/[^\s"'<>)\\\]`*,;]+/g) ?? [])]
    .map(u => httpUrl(u.replace(/[.:]+$/, ''))).filter(u => u && !NOISE.test(u));
  const social = /^https:\/\/(www\.)?(x|twitter)\.com\//;
  return { x: urls.find(u => social.test(u)), site: urls.find(u => !social.test(u) && !/^https:\/\/(t\.me|discord)/.test(u)) };
}

async function json(uri) { try { return JSON.parse((await safeGet(uri, 2e6)).body.toString('utf8')); } catch { return null; } }

// OpenSea profil sayfasından dev'in çıkardığı koleksiyon sayısı. Okunamazsa null.
export function parseCreated(html) {
  const s = html.replaceAll('\\"', '"');
  let best = null;
  for (const m of s.matchAll(/userCreatedCollections":\{"items":\[(.*?)\](?:,"nextPageCursor":(null|"[^"]*"))?/gs)) {
    const slugs = [...new Set([...m[1].matchAll(/"slug":"([^"]+)"/g)].map(x => x[1]))], n = slugs.length;
    if (m[2] !== undefined && (!best || n > best.n)) best = { n, more: m[2] !== 'null', slugs };
  }
  return best;
}

const createdCache = new Map();
export async function createdBy(addr, fetchFn = fetch) {
  const hit = createdCache.get(addr);
  if (hit && Date.now() - hit.at < 36e5) return hit.v;
  try {
    const r = await fetchFn(`https://opensea.io/${addr}/created`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const v = r.ok ? parseCreated(await r.text()) : null;
    if (createdCache.size > 1000) createdCache.clear();
    if (v) createdCache.set(addr, { at: Date.now(), v });
    return v;
  } catch { return null; }
}

// OpenSea takipçi sayısı: { n, name }. Okunamazsa null. Adres sayfası hep 0 gösterir; asıl profil oradaki hesap numarasıyla açılır.
// fomo/pump hesaplarında hesap numarası yoktur, sayı ilk sayfadadır (pump'ta adres Solana adresidir).
const fansCache = new Map();
export async function followersOf(addr, fetchFn = fetch) {
  const hit = fansCache.get(addr);
  if (hit && Date.now() - hit.at < 36e5) return hit.v;
  const page = async p => {
    const r = await fetchFn(`https://opensea.io/${p}/created`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
    return r.ok ? (await r.text()).replaceAll('\\"', '"').match(/"address":"\w+","accountId":(?:null|"(\w+)").*?"username":(?:null|"([^"]*)").*?"followerCount":(\d+)/s) : null;
  };
  try {
    const first = await page(addr);
    if (!first) return null;
    const m = first[1] ? await page(first[1]) : first;
    if (!m || m[1] !== first[1]) return null;
    const v = { n: Number(m[3]), name: m[2] && !/^0x[0-9a-f]{40}$/i.test(m[2]) ? m[2] : null };
    if (fansCache.size > 1000) fansCache.clear();
    fansCache.set(addr, { at: Date.now(), v });
    return v;
  } catch { return null; }
}

// Koleksiyonun OpenSea sayfasındaki sahip sayısı. Okunamazsa null.
const ownersCache = new Map();
export async function ownerCount(slug, fetchFn = fetch) {
  const hit = ownersCache.get(slug);
  if (hit && Date.now() - hit.at < 36e5) return hit.v;
  try {
    const r = await fetchFn(`https://opensea.io/collection/${encodeURIComponent(slug)}`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const m = r.ok && (await r.text()).match(/\\?"ownerCount\\?":(\d+)/);
    if (!m) return null;
    if (ownersCache.size > 1000) ownersCache.clear();
    ownersCache.set(slug, { at: Date.now(), v: Number(m[1]) });
    return Number(m[1]);
  } catch { return null; }
}

// Kimsenin almadığı ya da yalnız bir cüzdanda duran koleksiyonlar denemedir, sınıra sayılmaz. Okunamayan sayılır.
// Denemeler çıkınca sınır aşılmıyorsa ya da kesin aşılıyorsa durur.
export async function dropTests(created, max, owners = ownerCount) {
  if (created.more) return created; // tek sayfaya sığmıyor, kalanı görülemez
  let tests = 0, real = 0;
  const slugs = created.slugs ?? [];
  for (let i = 0; i < slugs.length && real <= max && created.n - tests > max; i += 3) {
    for (const n of await Promise.all(slugs.slice(i, i + 3).map(s => owners(s)))) n !== null && n <= 1 ? tests++ : real++;
  }
  return { ...created, n: created.n - tests, tests };
}

// Seri koleksiyon basan dev'in projesi gönderilmez. Takip edilen ya da listedeki kişinin kendi projesi istisna.
export const isSerial = (a, info, max) => !!max && !!a.entity.nft && info.created?.n > max && !a.reasons.some(r => ['manual', 'tracked', 'dev', 'bigdev', 'guest'].includes(r));

// Boş çıkan mint siteleri (MUTE_SITES): kontratı ya da sitesi orayı gösteren projenin yalnız mint ve kurucu bildirimleri susar.
// Listedeki cüzdanların alımı, kırmızı alarm, zengin ya da tanınan dev, /takip, SERCAN ve /kontrol gelmeye devam eder.
const host = u => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
export const isMutedSite = (a, info, sites = []) => a.reasons.every(r => ['founder', 'buyers', 'gift', 'sequel'].includes(r))
  && [info.contractUri, info.site].some(u => sites.some(s => host(u) === s || host(u).endsWith('.' + s)));

export async function enrich(chain, e, cfg) {
  const out = { site: null, x: null, photo: null, opensea: null, fn: null, slug: false }, main = e.nft ?? e.token;
  const idHex = e.nftId != null ? BigInt(e.nftId).toString(16).padStart(64, '0') : null;
  const get = async (a, data) => decodeString(await chain.call(a, data).catch(() => null));
  const osHeaders = cfg.openseaKey ? { 'x-api-key': cfg.openseaKey } : {}; // bu iki sorgu anahtarsız da çalışıyor
  const osGet = async p => {
    try {
      const r = await fetch(`https://api.opensea.io/api/v2/${p}`, { headers: osHeaders, signal: AbortSignal.timeout(10000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const [mk, tokenUri, contractUri, srcs, tok, os] = await Promise.all([
    e.token ? market(e.token) : null,
    e.nft && idHex ? get(e.nft, (e.erc1155 ? SEL.uri : SEL.tokenURI) + idHex) : '',
    get(main, SEL.contractURI),
    Promise.all([e.nft, e.token].filter(Boolean).map(a => chain.explore(`smart-contracts/${a}`))),
    chain.explore(`tokens/${main}`),
    e.nft ? osGet(`chain/ink/contract/${e.nft}`) : null,
  ]);
  const [meta, cmeta, col] = await Promise.all([
    tokenUri ? json(tokenUri.replace('{id}', idHex)) : null, contractUri ? json(contractUri) : null,
    os?.collection ? osGet(`collections/${encodeURIComponent(os.collection)}`) : null,
  ]);
  const src = linksFromSource(srcs.map(s => [s?.source_code, ...(s?.additional_sources ?? []).map(x => x.source_code)].join('\n')).join('\n'));
  out.market = mk; out.contractUri = contractUri;
  if (e.nft) {
    const devs = [...new Set([col?.owner, e.deployer].filter(a => /^0x[0-9a-f]{40}$/i.test(a ?? '')).map(a => a.toLowerCase()))];
    out.created = (await Promise.all(devs.map(a => createdBy(a)))).filter(Boolean).sort((a, b) => b.n - a.n)[0] ?? null;
  }
  out.site = [mk?.site, NOISE.test(col?.project_url ?? '') ? null : col?.project_url, cmeta?.external_link, cmeta?.external_url, meta?.external_url, src.site].map(httpUrl).find(Boolean) ?? null;
  out.x = mk?.x ?? src.x ?? (col?.twitter_username ? httpUrl(`https://x.com/${encodeURIComponent(col.twitter_username)}`) : null);
  if (os?.collection) { out.opensea = `https://opensea.io/collection/${encodeURIComponent(os.collection)}`; out.slug = true; }
  else if (mk?.opensea) out.opensea = mk.opensea;
  else if (e.nft) out.opensea = e.nftId != null ? `https://opensea.io/item/ink/${e.nft}/${e.nftId}` : `https://opensea.io/assets/ink/${e.nft}`;
  for (const u of [meta?.image, meta?.image_data, meta?.image_url, cmeta?.image, mk?.image, col?.image_url, tok?.icon_url]) {
    if (typeof u !== 'string' || !u) continue;
    try { out.photo = await toPhoto(u.trimStart().startsWith('<svg') ? { type: 'image/svg+xml', body: Buffer.from(u) } : await safeGet(u)); } catch { /* sıradaki */ }
    if (out.photo) break;
  }
  return out;
}

// DexScreener: piyasa değeri, likidite, resim ve projenin linkleri. Veri yoksa null.
export async function market(addr) {
  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/ink/${addr}`, { signal: AbortSignal.timeout(10000) });
    const ps = (await r.json()).filter(p => p.baseToken?.address?.toLowerCase() === addr).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
    if (!ps.length) return null;
    const p = ps[0], info = ps.find(x => x.info)?.info ?? {}, webs = (info.websites ?? []).map(w => httpUrl(w.url)).filter(Boolean);
    const isOs = u => new URL(u).hostname === 'opensea.io';
    return {
      mcap: p.marketCap ?? p.fdv ?? null, liq: p.liquidity?.usd ?? null, created: Math.min(...ps.map(x => x.pairCreatedAt ?? Infinity)), price: Number(p.priceUsd),
      site: webs.find(u => !isOs(u)) ?? null, opensea: webs.find(isOs) ?? null, image: httpUrl(info.imageUrl),
      x: (info.socials ?? []).filter(x => x.type === 'twitter').map(x => httpUrl(x.url)).find(Boolean) ?? null,
    };
  } catch { return null; }
}

// ETH/USD: WETH karşılığı işlem gören en likit havuzdan.
export const ethUsdPrice = () => coinPrice('ink', '0x4200000000000000000000000000000000000006');
// Bir ağın ana parasının dolar fiyatı. Havuzda karşı taraftaki token olsa da okunur.
export async function coinPrice(net, weth) {
  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/${net}/${weth}`, { signal: AbortSignal.timeout(10000) });
    const ps = (await r.json()).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
    for (const p of ps) {
      const usd = p.baseToken?.address?.toLowerCase() === weth ? Number(p.priceUsd) : p.quoteToken?.address?.toLowerCase() === weth ? Number(p.priceUsd) / Number(p.priceNative) : 0;
      if (usd > 0 && Number.isFinite(usd)) return usd;
    }
  } catch { /* fiyat yok */ }
  return 0;
}

export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clean = (s, n) => esc([...String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, n).join(''));
export const eth = wei => { const n = Number(BigInt(wei)) / 1e18; return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))); };
const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;

const usd = n => n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`;
export const alarmTitle = (kind, team) => team ? ALARM[kind].replace('BALİNA', 'EKİP') : ALARM[kind];
const ALARM = { Token: 'BALİNA TOKEN BASTI', NFT: 'BALİNA NFT BASTI', 'Token + NFT': 'BALİNA TOKEN + NFT BASTI' };
// "QUOTRON #8, WIRED #1" etiketinde en iyi sıra 1'dir ve öne yazılır. Sırası olmayan etiket (Erken avcı…) en sonda kalır.
const rankOf = p => Number(/#(\d+)/.exec(p)?.[1] ?? 99);
export function holder(label) {
  const parts = String(label ?? '').split(', ').sort((a, b) => rankOf(a) - rankOf(b)), rank = rankOf(parts[0]);
  return { rank, best: parts[0], text: parts.join(', '), dot: rank <= 3 ? '🔴' : rank <= 5 ? '🟠' : rank <= 10 ? '🟡' : '⚪' };
}
// Alanların en önemlisi: ilk 5 holder değilse null.
export const topHolder = big => { const h = (big ?? []).map(([, l]) => holder(l)).sort((a, b) => a.rank - b.rank)[0]; return h?.rank <= 5 ? h : null; };
const AT = { Hookit: "HOOKIT'TE", Sentry: "SENTRY'DE" };
function xpostText({ handle, followers, joined, smart, url, minutes }) {
  const L = [`✅ <b>Tokenın X hesabı CA'yı kendisi paylaştı</b> · token çıktıktan ${minutes < 1 ? 'hemen' : `${minutes} dakika`} sonra`,
    `👥 <a href="https://x.com/${handle}">@${handle}</a> · <b>${followers.toLocaleString('tr-TR')} takipçi</b>${joined ? ` · hesap açılışı: ${new Date(joined).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}` : ''}`];
  if (smart.length) L.push(`🧠 <b>Smart takipçi: ${smart.length}</b> · ${smart.slice(0, 6).map(h => '@' + esc(h)).join(', ')}${smart.length > 6 ? '…' : ''}`);
  const post = httpUrl(url?.replace('//twitter.com/', '//x.com/'));
  if (post) L.push(`🐦 <a href="${esc(post)}">Paylaştığı tweeti aç</a>`);
  return L.join('\n');
}
const DOT = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴', gray: '⚪' };

export function render({ entity: e, buy: b, reasons, who, hunter, wallet, guest, big, devBalance, wealth, fans, gifted, prev, alarm, worth, team: crew, market: mk, xpost }, info, cfg) {
  if (xpost) info = { ...info, x: `https://x.com/${xpost.handle}` };
  const fansText = fans && `${fans.n.toLocaleString('tr-TR')} takipçi${fans.name ? ` (${clean(fans.name, 40)})` : ''}`;
  const team = prev ?? (b?.nftCount ? b.via : null); // projenin arkasındaki tutmuş token: site ve X'i oradan da bulunur
  if (team) info = { ...info, site: info.site ?? team.site, x: info.x ?? team.x };
  const kind = e.nft && e.token ? 'Token + NFT' : e.nft ? 'NFT' : 'Token';
  const why = {
    founder: `👑 <b>Kurucu cüzdan alım yaptı</b>${b?.launch ? ' (projeyi çıkarırken)' : ''}`,
    buyers: `🔥 <b>Ücretli alımlar başladı:</b> ${e.buyers.length} farklı alıcı`, tracked: `⭐ <b>Takip ettiğin ${clean(who, 40)} alım yaptı</b>`,
    big: big?.length === 1 ? '🐳 <b>Top 5 büyük cüzdan aldı</b>' : `🐳 <b>${big?.length} büyük cüzdan aldı</b>`,
    fast: `⚡ <b>Düşükten girip katlayan cüzdan aldı</b> (${clean(hunter, 40)})`,
    gift: `🎁 <b>Token alan ${gifted} kişiye NFT'leri gelmeye başladı</b>`,
    bigdev: crew ? `🛠 <b>Beklediğin ekip yeni proje çıkardı</b> (${clean(who, 40)})` : wealth ? `💎🛠 <b>Zengin bir cüzdan yeni proje çıkardı</b> · toplam ~$${Math.round(wealth.usd / 1e3)}K varlığı var (${Object.entries(wealth.by).filter(([, v]) => v >= 1000).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} $${Math.round(v / 1e3)}K`).join(', ')})${fans ? ` · OpenSea'de ${fansText}` : ''}` : fans ? `🌟🛠 <b>OpenSea'de tanınan biri yeni proje çıkardı</b> · ${fansText}` : `🐋🛠 <b>Listendeki büyük cüzdan yeni proje çıkardı</b>${who ? ` (${clean(who, 40)})` : ''}${devBalance ? ` · ${eth(devBalance)} ETH` : ''}`,
    sequel: `🧬 <b>${clean(prev?.symbol, 15) || 'Tutmuş bir proje'} ekibi yeni ${kind} kurdu</b> · önceki tokenı ${prev ? usd(prev.mcap) : ''} değerde\n⏳ Mint henüz açılmamış olabilir, siteyi ve X hesabını takip et`,
    dev: `🛠 <b>Takip ettiğin ${clean(who, 40)} yeni kontrat çıkardı</b>`, manual: '🔎 İstediğin kontratın özeti', guest: '🛒 <b>Token aldı</b>',
    xpost: xpost && xpostText(xpost),
  };
  const ex = cfg.explorer, L = [];
  if (guest) L.push('<b>SERCAN</b>', `<b>${guest}. WALLET</b>`, '');
  const top = topHolder(big), line = '🔴'.repeat(9);
  if (top) L.push(...(top.rank === 1 ? [line, `🔴 <b>${clean(top.best, 30)} ALDI</b>`, '🔴 <b>1 NUMARALI HOLDER</b>', line] : [`${top.dot} <b>${clean(top.best, 30)} aldı</b>`]), '');
  if (xpost) { // öbür bildirimlerle karışmasın diye kendi başlığı var: Hookit mor, Sentry mavi, büyük hesap kırmızı
    const big = xpost.smart.length >= 3 ? 'TANINMIŞLARIN TAKİP ETTİĞİ HESAP' : xpost.followers >= 5000 ? 'BÜYÜK X HESABI' : null;
    const dot = big ? '🔴' : xpost.site === 'Sentry' ? '🔵' : '🟣', bar = dot.repeat(9);
    L.push(bar, `🚀 <b>${AT[xpost.site]} TOKEN BASILDI</b>`, '𝕏 <b>HESABI CA\'YI PAYLAŞTI</b>', ...(big ? [`🔴 <b>${big}</b>`] : []), bar, '');
  }
  if (alarm) L.push('🚨🔴🚨🔴🚨🔴🚨🔴🚨🔴', `🔴 <b>KIRMIZI ALARM: ${alarmTitle(kind, crew)}!</b> 🔴`, `${crew ? '⏳' : '🐋'} <b>${clean(who, 40)}</b>${worth ? ` · Ink'te yaklaşık ${usd(worth)} varlığı var` : ''}`, '🚨🔴🚨🔴🚨🔴🚨🔴🚨🔴', '');
  L.push(`${xpost ? '🪙' : '🚨'} <b>${clean(e.name, 50) || 'İsimsiz'}</b>${e.symbol ? ` (${clean(e.symbol, 15)})` : ''} · ${kind}`, '');
  L.push(...reasons.map(r => why[r]).filter(Boolean));
  if (b && !b.paid) L.push(...(b.worth ? [`💰 Alım: ~$${Math.round(b.worth).toLocaleString('tr-TR')}`] : []), `👤 Alıcı: <a href="${ex}/address/${b.buyer}">${short(b.buyer)}</a>`);
  else if (b) {
    const amount = b.paidUsd ? (Number(b.paid) / 10 ** b.paidDec).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : b.paidWith === 'ETH' || b.paidWith === 'WETH' ? eth(b.paid) : String(Number(b.paid) / 1e6);
    const free = b.nftCount > 1 && b.paidWith === 'ETH' ? ` (tanesi ~${eth(BigInt(b.paid) / BigInt(b.nftCount))})` : '';
    L.push(`💰 Son alım: ${amount} ${esc(b.paidWith)}${b.paidUsd ? ` (~$${Math.round(b.paidUsd).toLocaleString('tr-TR')})` : ''}${b.nftCount ? ` → ${b.nftCount} NFT` : ''}${free}`);
    if (b.via && b.nftCount) {
      const coin = clean(b.paidWith, 15), form = e.token ? 'NFT dönüşümü (404)' : 'NFT dönüşümü', each = (Number(b.paid) / 10 ** b.paidDec / b.nftCount).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
      L.push(`♻️ <b>${b.via.burn ? 'Token yakımı' : 'Token ödemesi'} → ${form}</b>`,
        `1 NFT = ${each} ${coin}${b.via.burn ? ` · ${b.via.burn >= 99 ? 'tamamı' : `%${b.via.burn}'i`} yakılıyor` : ''}`, `🪙 ${coin} şu an ${usd(b.via.mcap)} değerde`);
    }
    L.push(`👤 Alıcı: <a href="${ex}/address/${b.buyer}">${short(b.buyer)}</a>`);
  }
  if (gifted && big?.length) L.push('🐳 Listenden alanlar:');
  for (const [a, h] of (big ?? []).map(([a, l]) => [a, holder(l)]).sort((x, y) => x[1].rank - y[1].rank).slice(0, 5)) {
    const text = clean(h.text, 40);
    L.push(`${h.dot} ${h.rank <= 5 ? `<b>${text}</b>` : text} · <a href="${ex}/address/${a}">${short(a)}</a>`);
  }
  const m = info.market ?? mk;
  if (m?.mcap) L.push(`📊 Piyasa değeri: ${usd(m.mcap)}${m.liq ? ` · Likidite: ${usd(m.liq)}` : ''}`);
  if (Number.isFinite(m?.created)) { const h = (Date.now() - m.created) / 36e5; L.push(`🕐 ${h < 1 ? Math.max(1, Math.round(h * 60)) + ' dakika' : h < 48 ? Math.round(h) + ' saat' : Math.round(h / 24) + ' gün'} önce açıldı`); }
  const handle = team?.x && /^https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/?$/.exec(team.x)?.[1];
  if (handle) L.push(`𝕏 Ekip: <a href="https://x.com/${handle}">@${handle}</a>`);
  if (!b && wallet) L.push(`👤 Cüzdan: <a href="${ex}/address/${wallet}">${short(wallet)}</a>`);
  if (info.created) L.push(`🧑‍💻 Dev OpenSea'de ${info.created.n}${info.created.more ? '+' : ''} koleksiyon çıkarmış${info.created.tests ? ` (denemeler hariç)` : ''}`);
  const t = info.trust;
  if (t) L.push(`${DOT[t.level]} <b>Güven puanı: ${t.total ?? '?'}${t.total == null ? '' : '/100'}</b> · ${esc(t.verdict)}`);
  L.push('', '<b>Nereden alınır?</b>');
  if (info.site) L.push(`1. Site: ${esc(new URL(info.site).hostname)} (alttaki 🌐 butonu)`);
  else L.push('1. Site bulunamadı. 𝕏 butonuyla ara' + (b || e.lastTx ? ', 🧾 Örnek alım butonunda alıcının ne yaptığına bak' : ''));
  if (e.nft) L.push('2. OpenSea butonundan koleksiyona bak');
  if (e.token) L.push(`${e.nft ? 3 : 2}. Token için DexScreener butonu`);
  if (e.nft) L.push('', `NFT: <code>${e.nft}</code>`);
  if (e.token) L.push(`Token: <code>${e.token}</code>`);
  L.push('', '⚠️ Otomatik bulundu, güvenli olduğu doğrulanmadı.');

  const btn = (text, url) => ({ text, url });
  const rows = [
    [info.site && btn('🌐 Site', info.site), info.x ? btn('𝕏 Hesabı', info.x) : btn("𝕏'te ara", `https://x.com/search?q=${encodeURIComponent(e.token ?? e.nft)}&f=live`)],
    [info.opensea && btn('🌊 OpenSea', info.opensea), e.token && btn('📈 DexScreener', `https://dexscreener.com/ink/${e.token}`)],
    [(b || e.lastTx) && btn('🧾 Örnek alım', `${ex}/tx/${b?.tx ?? e.lastTx}`), btn('📄 Kontrat', `${ex}/address/${e.nft ?? e.token}`)],
  ].map(r => r.filter(Boolean)).filter(r => r.length);
  return { text: L.join('\n'), buttons: rows };
}
