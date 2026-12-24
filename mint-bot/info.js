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

export async function enrich(chain, e, cfg) {
  const out = { site: null, x: null, photo: null, opensea: null, fn: null, slug: false }, main = e.nft ?? e.token;
  const idHex = e.nftId != null ? BigInt(e.nftId).toString(16).padStart(64, '0') : null;
  const get = async (a, data) => decodeString(await chain.call(a, data).catch(() => null));
  const osHeaders = { 'x-api-key': cfg.openseaKey };
  const osGet = async p => {
    if (!cfg.openseaKey) return null;
    try {
      const r = await fetch(`https://api.opensea.io/api/v2/${p}`, { headers: osHeaders, signal: AbortSignal.timeout(10000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const [tokenUri, contractUri, srcs, tok, os] = await Promise.all([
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
  out.site = [col?.project_url, cmeta?.external_link, cmeta?.external_url, meta?.external_url, src.site].map(httpUrl).find(Boolean) ?? null;
  out.x = src.x ?? (col?.twitter_username ? httpUrl(`https://x.com/${encodeURIComponent(col.twitter_username)}`) : null);
  if (os?.collection) { out.opensea = `https://opensea.io/collection/${encodeURIComponent(os.collection)}`; out.slug = true; }
  else if (e.nft) out.opensea = e.nftId != null ? `https://opensea.io/item/ink/${e.nft}/${e.nftId}` : `https://opensea.io/assets/ink/${e.nft}`;
  for (const u of [meta?.image, meta?.image_data, meta?.image_url, cmeta?.image, col?.image_url, tok?.icon_url]) {
    if (typeof u !== 'string' || !u) continue;
    try { out.photo = await toPhoto(u.trimStart().startsWith('<svg') ? { type: 'image/svg+xml', body: Buffer.from(u) } : await safeGet(u)); } catch { /* sıradaki */ }
    if (out.photo) break;
  }
  return out;
}

export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clean = (s, n) => esc([...String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, n).join(''));
export const eth = wei => { const n = Number(BigInt(wei)) / 1e18; return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))); };
const short = a => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function render({ entity: e, buy: b, reasons, who, wallet }, info, cfg) {
  const kind = e.nft && e.token ? 'Token + NFT' : e.nft ? 'NFT' : 'Token';
  const why = {
    founder: '👑 <b>Kurucu cüzdan alım yaptı</b>',
    whale: `🐋 <b>Bakiyesi yüksek bir cüzdan aldı</b>${b?.balance ? ` (${eth(b.balance)} ETH)` : ''}`,
    buyers: `🔥 <b>Ücretli alımlar başladı:</b> ${e.buyers.length} farklı alıcı`, tracked: `⭐ <b>Takip ettiğin ${clean(who, 40)} alım yaptı</b>`,
    dev: `🛠 <b>Takip ettiğin ${clean(who, 40)} yeni kontrat çıkardı</b>`, manual: '🔎 İstediğin kontratın özeti',
  };
  const ex = cfg.explorer, L = [];
  L.push(`🚨 <b>${clean(e.name, 50) || 'İsimsiz'}</b>${e.symbol ? ` (${clean(e.symbol, 15)})` : ''} · ${kind}`, '');
  L.push(...reasons.map(r => why[r]));
  if (b) {
    const amount = b.paidWith === 'ETH' || b.paidWith === 'WETH' ? eth(b.paid) : String(Number(b.paid) / 1e6);
    const free = b.nftCount > 1 && b.paidWith === 'ETH' ? ` (tanesi ~${eth(BigInt(b.paid) / BigInt(b.nftCount))})` : '';
    L.push(`💰 Son alım: ${amount} ${b.paidWith}${b.nftCount ? ` → ${b.nftCount} NFT` : ''}${free}`);
    L.push(`👤 Alıcı: <a href="${ex}/address/${b.buyer}">${short(b.buyer)}</a>`);
  }
  if (!b && wallet) L.push(`👤 Cüzdan: <a href="${ex}/address/${wallet}">${short(wallet)}</a>`);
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
