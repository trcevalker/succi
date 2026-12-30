// Token risk analizi: yalnız zincirden ve DexScreener'dan doğrulanabilen şeyler puan alır, bilinmeyen puan almaz.
import { SEL, TRANSFER, decodeAddr } from './chain.js';

const V4_MANAGER = '0x360e68faccca8ca495c1b759fd9eee466db9fb32', V4_POSITIONS = '0x1b35d13a2e2528f192637f14b05f0dc0e7deb566';
const INIT = '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438', MODIFY = '0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec';
const MULTICALL = '0xca11bde05977b3631167028862be2a173976ca11', DEAD = '0x000000000000000000000000000000000000dead', ZERO20 = '0x' + '0'.repeat(40);
const w = x => BigInt(x).toString(16).padStart(64, '0'), burned = a => a === DEAD || a === ZERO20;

const balances = (chain, token, addrs) => multiBalance(chain, addrs.map(a => [token, a]));

// [token, cüzdan] çiftlerinin bakiyeleri, tek istekte 250 tane
export async function multiBalance(chain, addrs, block) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 250) {
    const part = addrs.slice(i, i + 250), n = part.length;
    // tryAggregate(false, [(token, balanceOf(adres))]): her kayıt 160 bayt
    const heads = part.map((_, k) => w(n * 32 + k * 160)).join('');
    const body = part.map(([t, a]) => w(t) + w(64) + w(36) + ('70a08231' + w(a)).padEnd(128, '0')).join('');
    const r = (await chain.call(MULTICALL, '0xbce38bd7' + w(0) + w(64) + w(n) + heads + body, block))?.slice(2);
    if (!r) throw new Error('bakiyeler okunamadı');
    const at = p => Number('0x' + r.slice(p * 2, p * 2 + 64)), base = at(0) + 32;
    for (let k = 0; k < n; k++) {
      const p = base + at(base + k * 32), q = p + at(p + 32);
      out.push(at(p) && at(q) >= 32 ? BigInt('0x' + r.slice((q + 32) * 2, (q + 64) * 2)) : 0n);
    }
  }
  return out;
}

const chunks = async (chain, from, to, max, filter) => {
  const starts = [];
  for (let f = from; f <= to && starts.length < max; f += 1000) starts.push(f);
  return (await Promise.all(starts.map(f => chain.logs(f, Math.min(to, f + 999), filter)))).flat();
};
const isContract = async (chain, a) => { const c = await chain.rpc('eth_getCode', [a, 'latest']); return !!c && c !== '0x' && !c.startsWith('0xef0100'); };

// Likiditeyi kim çekebilir? 'burned' yakılmış, 'contract' bir kontratta, 'open' kişisel cüzdanda, 'unburned' v2 yakılmamış.
async function lpStatus(chain, token, pair, born, head) {
  let pool = pair?.pairAddress?.toLowerCase(), start = born;
  if (pool?.length === 42) {
    if (!pair.labels?.includes('v2')) return null;
    const [supply, bal] = [await chain.call(pool, SEL.totalSupply), await balances(chain, pool, [DEAD, ZERO20])];
    return supply && BigInt(supply) ? ((bal[0] + bal[1]) * 100n >= BigInt(supply) * 90n ? 'burned' : 'unburned') : null;
  }
  if (pair && pair.dexId !== 'uniswap') return null;
  if (!pool) {
    if (!born) return null;
    const t = '0x' + w(token);
    const found = (await Promise.all([[INIT, null, t], [INIT, null, null, t]].map(topics => chunks(chain, born, head, 10, { address: [V4_MANAGER], topics })))).flat();
    pool = found.sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber))[0]?.topics[1];
    if (!pool) return null;
  } else if (pair.pairCreatedAt) start = Math.max(born ?? 1, head - Math.ceil((Date.now() - pair.pairCreatedAt) / 1000) - 600);
  if (!start) return null;
  const pos = {};
  for (const l of await chunks(chain, start, head, 40, { address: [V4_MANAGER], topics: [MODIFY, pool] })) {
    const d = l.data.slice(2).match(/.{64}/g), sender = '0x' + l.topics[2].slice(26).toLowerCase(), k = sender + d[3];
    (pos[k] ??= { sender, id: d[3], liq: 0n }).liq += BigInt.asIntN(256, BigInt('0x' + d[2]));
  }
  const sum = { burned: 0n, contract: 0n, open: 0n };
  for (const p of Object.values(pos).sort((a, b) => (b.liq > a.liq ? 1 : -1)).slice(0, 8)) {
    let owner = p.sender, liq = p.liq;
    if (owner === V4_POSITIONS) {
      const [o, now] = await Promise.all([chain.call(owner, '0x6352211e' + p.id), chain.call(owner, '0x1efeed33' + p.id)]);
      owner = o ? '0x' + o.slice(26).toLowerCase() : null; // yakılmış konumun sahibi olmaz
      liq = now ? BigInt(now) : 0n;
    }
    if (liq > 0n && owner) sum[burned(owner) ? 'burned' : await isContract(chain, owner) ? 'contract' : 'open'] += liq;
  }
  const all = sum.burned + sum.contract + sum.open;
  if (!all) return null;
  if (sum.open * 5n > all) return 'open'; // beşte birinden fazlası bir kişinin elinde
  return sum.burned * 10n >= all * 9n ? 'burned' : 'contract';
}

const pct = (a, b) => Number(a * 10000n / b) / 100;

export async function analyze(chain, e, cfg, getJson = async u => (await fetch(u, { signal: AbortSignal.timeout(10000) })).json()) {
  const token = e.token, head = await chain.head(), soft = p => p.catch(() => null);
  let born = e.bornBlock ?? null, deployer = e.deployer ?? null;
  if (!born) { const c = await soft(chain.creation(token, 1, head)); born = c?.block ?? null; deployer = c?.from ?? deployer; }
  const [pairs, orders, supplyHex, owner] = await Promise.all([
    soft(getJson(`https://api.dexscreener.com/token-pairs/v1/ink/${token}`)), soft(getJson(`https://api.dexscreener.com/orders/v1/ink/${token}`)),
    chain.call(token, SEL.totalSupply), chain.call(token, SEL.owner),
  ]);
  const pair = (Array.isArray(pairs) ? pairs : []).filter(p => p.baseToken?.address?.toLowerCase() === token).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0] ?? null;
  const supply = supplyHex ? BigInt(supplyHex) : 0n, big = Object.keys(cfg.bigWallets ?? {});
  const holders = async () => {
    if (!supply || !born || head - born > 40000) return null; // eski tokenda bütün geçmişi taramak çok uzun sürer
    const to = new Set((await chunks(chain, born, head, 41, { address: [token], topics: [TRANSFER] })).map(l => '0x' + l.topics[2].slice(26).toLowerCase()));
    if (!to.size || to.size > 3000) return null;
    const list = [...to].filter(a => !burned(a)), bal = await balances(chain, token, list);
    let sum = 0n, n = 0;
    for (const [a, b] of list.map((a, i) => [a, bal[i]]).sort((x, y) => (y[1] > x[1] ? 1 : -1)).slice(0, 25)) {
      if (!b || n >= 10) break;
      if (!await isContract(chain, a)) { sum += b; n++; }
    }
    return n >= 10 ? pct(sum, supply) : null; // 10 kişi yoksa oran bir şey anlatmaz
  };
  const [lp, dev, top10, bigBal] = await Promise.all([
    soft(lpStatus(chain, token, pair, born, head)),
    supply && deployer ? soft(balances(chain, token, [deployer]).then(b => pct(b[0], supply))) : null,
    soft(holders()), supply && big.length ? soft(balances(chain, token, big)) : null,
  ]);
  const tx = pair?.txns?.h24;
  return score({
    lp, dev, top10, liq: pair?.liquidity?.usd ?? null, buys: tx?.buys ?? null, sells: tx?.sells ?? null,
    owned: supplyHex ? !!decodeAddr(owner) : null,
    paid: Array.isArray(orders?.orders ?? orders) ? (orders.orders ?? orders).some(o => o.type === 'tokenProfile' && o.status === 'approved') : null,
    whales: bigBal ? bigBal.filter(b => b * 100000n > supply).length : null, // en az arzın %0,001'i: toz sayılmaz
  });
}

const usd = n => n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}K` : `$${Math.round(n)}`;
const p1 = n => `%${n < 10 ? n.toFixed(1).replace('.', ',') : Math.round(n)}`;

export function score(f) {
  const rows = [], add = (title, max, known, pts, text, bad = 'red') => rows.push({ title, max, pts: known ? pts : 0, text: known ? text : 'Bilinmiyor', color: !known ? 'gray' : pts >= max * .8 ? 'green' : pts >= max * .35 ? 'yellow' : bad });
  add('LP (likidite) kimde?', 25, !!f.lp, { burned: 25, contract: 15, unburned: 9, open: 0 }[f.lp], { burned: 'Yakılmış, çekilemez', contract: 'Kontratta, kilit belirsiz', unburned: 'Yakılmamış', open: 'Kişisel cüzdanda, çekebilir' }[f.lp]);
  add('Likidite', 15, f.liq != null, f.liq >= 50000 ? 15 : f.liq >= 15000 ? 10 : f.liq >= 5000 ? 6 : 0, f.liq != null && usd(f.liq));
  const sold = f.sells >= 20 ? 15 : f.sells >= 3 ? 10 : f.sells ? 6 : 0;
  add('Satılabiliyor mu?', 15, f.sells != null && (f.sells > 0 || f.buys >= 10), sold, sold ? `${f.sells} satış yapılmış` : `${f.buys} alım, hiç satış yok`);
  add('İlk 10 cüzdanın payı', 15, f.top10 != null, f.top10 <= 25 ? 15 : f.top10 <= 40 ? 10 : f.top10 <= 60 ? 6 : 0, f.top10 != null && p1(f.top10));
  add('Çıkaranın elindeki', 10, f.dev != null, f.dev <= 3 ? 10 : f.dev <= 8 ? 6 : f.dev <= 12 ? 4 : 0, f.dev != null && (f.dev < .05 ? 'Yok denecek kadar az' : p1(f.dev)));
  add('Kontrat yöneticisi', 10, f.owned != null, f.owned ? 4 : 10, f.owned ? 'Var, ayar değiştirebilir' : 'Görünmüyor');
  add('DEX ödemesi', 5, f.paid != null, f.paid ? 5 : 0, f.paid ? 'Ödenmiş' : 'Ödenmemiş', 'yellow');
  add('Büyük cüzdanlar', 5, f.whales != null, f.whales >= 2 ? 5 : f.whales ? 3 : 0, f.whales ? `Listeden ${f.whales} kişi tutuyor` : 'Listeden kimse yok', 'yellow');
  let total = rows.reduce((s, r) => s + r.pts, 0);
  if (f.lp === 'open') total = Math.min(total, 45);           // likidite tek kişinin elindeyse diğerleri kurtarmaz
  if (f.liq != null && f.liq < 2000) total = Math.min(total, 25);
  if (!f.sells && f.buys >= 20) total = Math.min(total, 15);  // çok alan var, satabilen yok
  // LP, likidite ve satış bilinmeden puan vermek yanıltır.
  const early = rows.slice(0, 3).filter(r => r.color === 'gray').length >= 2;
  const [level, verdict] = early ? ['gray', 'ÇOK YENİ, VERİ YOK'] : total >= 80 ? ['green', 'RİSKİ DAHA DÜŞÜK'] : total >= 50 ? ['yellow', 'ORTA RİSK, KÜÇÜK DENE'] : total >= 30 ? ['orange', 'RİSKLİ'] : ['red', 'ÇOK RİSKLİ, UZAK DUR'];
  // Tek alımda fiyatı yaklaşık %5 oynatan tutar (x·y=k havuzunda: likiditenin yarısı × (√1,05 − 1)).
  const cap = f.liq >= 100 ? f.liq / 2 * (Math.sqrt(1.05) - 1) : null;
  return { total: early ? null : total, level, verdict, rows, limit: cap ? usd(Number(cap.toPrecision(1))) : null };
}
