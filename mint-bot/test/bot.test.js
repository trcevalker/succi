import test from 'node:test';
import assert from 'node:assert/strict';
import { Detector, newState } from '../detector.js';
import { TRANSFER, SEL, RpcError, decodeString } from '../chain.js';
import { render, parseCreated, isSerial, isMutedSite, holder, topHolder, dropTests, followersOf, ownerCount, toPhoto, safeGet, linksFromSource } from '../info.js';
import { wealthReader } from '../wealth.js';
import { score } from '../trust.js';
import { riskCard, cardSvg, alarmCard } from '../card.js';
import { Telegram } from '../telegram.js';
import { createdAddress } from '../create.js';

const A = c => '0x' + c.repeat(40), pad = a => '0x' + a.slice(2).padStart(64, '0'), n = x => '0x' + BigInt(x).toString(16);
const Z = '0x' + '0'.repeat(40), NFT = A('a'), TOK = A('b'), POOL = A('c'), DEV = A('d');
const cfg = { nftMinBuyers: 3, tokenMinBuyers: 5, minPaymentWei: 3n * 10n ** 14n, maxAgeHours: 72,
  maxHolders: 200, maxEarlyBuyers: 40, watchTokens: true, trackAgeHours: 168, maxMcapUsd: 50000, bigMinWallets: 3, payTokens: { [A('e')]: 'WETH' }, explorer: 'https://explorer.inkonchain.com' };
const nft = (tx, to, id = 1, from = Z) => ({ address: NFT, transactionHash: tx, blockNumber: n(1e6), topics: [TRANSFER, pad(from), pad(to), pad(n(id))], data: '0x' });
const erc = (tx, from, to, address = TOK) => ({ address, transactionHash: tx, blockNumber: n(1e6), topics: [TRANSFER, pad(from), pad(to)], data: pad(n(10n ** 18n)) });

const nameHex = t => '0x' + Buffer.from(t).toString('hex').padEnd(64, '0');

function setup({ logs, txs, balances = {}, calls = {}, old = [], receipts = {}, holders = 0, creator = A('f'), conf = {} }) {
  const alerts = [];
  const chain = {
    logs: async (f, _t, q) => f < 1e6 ? Array.from({ length: holders }, (_, i) => nft('0xold', pad(n(i + 1)).replace('0x' + '0'.repeat(24), '0x'))) : logs.filter(l => (!q.address || q.address.includes(l.address)) && [].concat(q.topics[0]).includes(l.topics[0])
      && (!q.topics[1] || q.topics[1] === l.topics[1]) && (!q.topics[2] || q.topics[2].includes(l.topics[2]))),
    rpc: async (m, [a]) => { assert.equal(m, 'eth_getCode'); return old.includes(a) ? '0x60' : '0x'; },
    call: async (a, d) => calls[a + d] ?? null, balance: async a => balances[a] ?? 0n,
    tx: async h => ({ hash: h, to: POOL, input: '0x', value: n(10n ** 16n), ...txs[h] }), receipt: async h => ({ logs: receipts[h] ?? logs.filter(l => l.transactionHash === h) }),
    explore: async () => null, creation: async () => ({ block: holders ? 1e6 - 10 : 1e6, tx: '0xcreate', from: creator }),
  };
  const det = new Detector({ chain, cfg: { ...cfg, ...conf }, state: newState(), onAlert: a => { alerts.push(a); } });
  return { det, alerts, run: () => det.process(1e6, 1e6) };
}
const buyers = k => Array.from({ length: k }, (_, i) => A(String(i + 1)));
const mints = k => ({ logs: buyers(k).map((b, i) => nft('0x' + i, b, i + 1)), txs: Object.fromEntries(buyers(k).map((b, i) => ['0x' + i, { from: b }])) });

test('üçüncü farklı ücretli alıcıda tek bildirim', async () => {
  const s = setup(mints(4)); await s.run();
  assert.deepEqual(s.alerts.map(a => [a.reasons, a.entity.buyers.length]), [[['buyers'], 3]]);
});
test('iki alıcı, ücretsiz mint, eski ve kalabalık proje bildirilmez', async () => {
  for (const o of [mints(2), { ...mints(4), old: [NFT] }, { ...mints(4), holders: 999 }]) { const s = setup(o); await s.run(); assert.equal(s.alerts.length, 0); }
  const m = mints(4); for (const t of Object.values(m.txs)) t.value = '0x0';
  const s = setup(m); await s.run(); assert.equal(s.alerts.length, 0);
});
test('kurucu ilk alımda bildirilir, yalnız ETH bakiyesi yüksek diye bildirilmez', async () => {
  const s = setup({ logs: [nft('0x1', DEV)], txs: { '0x1': { from: DEV } }, calls: { [NFT + SEL.owner]: pad(DEV) } });
  await s.run(); assert.deepEqual(s.alerts[0].reasons, ['founder']);
  const c = setup({ ...mints(1), creator: A('1') });
  await c.run(); assert.deepEqual(c.alerts[0].reasons, ['founder']);
  const w = setup({ ...mints(1), balances: { [A('1')]: 5n * 10n ** 18n } });
  await w.run(); assert.equal(w.alerts.length, 0);
});
test('Primordia tipi: havuzdan token alımı + NFT tek proje, satış sayılmaz', async () => {
  const b = buyers(3), txs = { '0xdep': { from: DEV, to: null }, '0xs': { from: A('9') } };
  const logs = [erc('0xdep', Z, POOL), erc('0xs', A('9'), POOL)];
  b.forEach((x, i) => { txs['0x' + i] = { from: x }; logs.push(erc('0x' + i, POOL, x), nft('0x' + i, x, i + 1)); });
  const s = setup({ logs, txs, calls: { [NFT + SEL.baseERC20]: pad(TOK), [TOK + SEL.mirrorERC721]: pad(NFT) } });
  await s.run();
  assert.equal(s.alerts.length, 1);
  const { entity: e } = s.alerts[0];
  assert.deepEqual([e.nft, e.token, e.buyers.length, e.buys], [NFT, TOK, 3, 3]);
});
test('tek taraflı eş iddiası kabul edilmez', async () => {
  const s = setup({ ...mints(3), calls: { [NFT + SEL.baseERC20]: pad(TOK) } }); await s.run();
  assert.equal(s.alerts[0].entity.token, null);
});
test('WETH ile ödeme sayılır, düz tokenlar kapatılabilir', async () => {
  const m = mints(3), receipts = {};
  for (const [h, t] of Object.entries(m.txs)) { t.value = '0x0'; receipts[h] = [erc(h, t.from, POOL, A('e'))]; }
  const s = setup({ ...m, receipts }); await s.run(); assert.equal(s.alerts[0].buy.paidWith, 'WETH');
  const logs = buyers(6).map((b, i) => erc('0x' + i, Z, b));
  for (const [watchTokens, count] of [[true, 1], [false, 0]]) { const t = setup({ logs, txs: mints(6).txs, conf: { watchTokens } }); await t.run(); assert.equal(t.alerts.length, count); }
});
test('mesaj: zararlı isim temizlenir, başlık sınırına sığar, linkler doğru', () => {
  const entity = { nft: NFT, token: TOK, nftId: '7', name: '<b>&'.repeat(40), symbol: 'X'.repeat(50), buyers: buyers(3) };
  const buy = { buyer: DEV, paid: (10n ** 17n).toString(), paidWith: 'ETH', nftCount: 2, tx: '0x1', balance: (5n * 10n ** 18n).toString() };
  const m = render({ entity, buy, reasons: ['founder', 'buyers'] }, { site: 'https://' + 'a'.repeat(60) + '.ink/', opensea: `https://opensea.io/item/ink/${NFT}/7` }, cfg);
  assert.ok(!m.text.includes('<b><b>'));
  assert.ok(m.text.replace(/<[^>]+>/g, '').replace(/&\w+;/g, '&').length <= 1024);
  assert.ok(m.buttons.flat().some(b => b.url.includes('opensea.io')) && m.text.includes('0.05'));
});
test('zincir üstü SVG fotoğrafa çevrilir, iç ağ adresleri reddedilir', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>';
  const p = await toPhoto(await safeGet('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')));
  assert.equal(p.body.subarray(1, 4).toString(), 'PNG');
  for (const u of ['http://example.com', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'file:///etc/passwd']) await assert.rejects(safeGet(u), u);
});
test('kaynak kodundan site ve X bulunur', () => {
  assert.deepEqual(linksFromSource('// https://github.com/a/b\n// https://primordia.ink/\n// https://x.com/primordia.'), { site: 'https://primordia.ink/', x: 'https://x.com/primordia' });
  assert.equal(decodeString('0x' + Buffer.from('AB').toString('hex').padEnd(64, '0')), 'AB');
});
test('Telegram resmi reddederse yazılı gönderilir', async () => {
  const seen = [];
  const tg = new Telegram('t', async u => { const m = u.split('/').pop(); seen.push(m); return Response.json(m === 'sendPhoto' ? { ok: false } : { ok: true, result: 1 }, { status: m === 'sendPhoto' ? 400 : 200 }); });
  await tg.send(1, { text: 'x', photo: { type: 'image/png', body: Buffer.from('x') } });
  assert.deepEqual(seen, ['sendPhoto', 'sendMessage']);
});
test('takip edilen kişi: yeni ve düşük değerli projede bildirilir; eski, uçmuş, hediye ve makbuz bildirilmez', async () => {
  const W = A('7'), base = { logs: [erc('0x1', POOL, W), erc('0x2', POOL, W)] }, mine = { '0x1': { from: W }, '0x2': { from: W } }, his = { '0x1': { from: A('9') }, '0x2': { from: A('9') } };
  const go = async ({ mcap = 20000, conf, ...o }) => { const s = setup({ ...base, ...o, conf: { watchTokens: false, market: async () => ({ mcap }), ...conf } }); s.det.state.watch = { [W]: 'Sergio' }; await s.run(); await s.run(); return s.alerts; };
  assert.deepEqual((await go({ txs: mine })).map(a => [a.reasons, a.who, a.entity.token]), [[['tracked'], 'Sergio', TOK]]);
  assert.equal((await go({ txs: mine, old: [TOK] })).length, 0);
  assert.equal((await go({ txs: mine, mcap: 60000 })).length, 0);
  assert.equal((await go({ txs: his })).length, 0);
  assert.equal((await go({ txs: mine, calls: { [TOK + SEL.underlying]: pad(POOL) } })).length, 0);
  assert.equal((await go({ txs: his, receipts: { '0x1': [erc('0x1', W, POOL, A('e')), erc('0x1', POOL, W)] } }))[0].buy.paidWith, 'WETH');
  // DexScreener'da yoksa: 0.01 ETH ile 1 token, arz 1000, ETH 4000$ => 40.000$; arz 2000 => 80.000$
  for (const [supply, count] of [[1000n, 1], [2000n, 0]])
    assert.equal((await go({ txs: mine, conf: { market: async () => null, ethUsd: async () => 4000 }, calls: { [TOK + SEL.totalSupply]: pad(n(supply * 10n ** 18n)) } })).length, count);
});
test('büyük cüzdanlar: üçüncüsü alınca tek bildirim, kayıttan sonra da sürer', async () => {
  const b = buyers(4), big = Object.fromEntries(b.map(x => [x, 'HKT'])), txs = Object.fromEntries(b.map((x, i) => ['0x' + i, { from: x }]));
  const s = setup({ logs: b.flatMap((x, i) => [erc('0x' + i, POOL, x), nft('0x' + i, x, i + 1)]), txs, conf: { watchTokens: false, nftMinBuyers: 99, bigWallets: big, market: async () => ({ mcap: 9000 }) },
    calls: { [NFT + SEL.baseERC20]: pad(TOK), [TOK + SEL.mirrorERC721]: pad(NFT) } });
  await s.run(); s.det.state = JSON.parse(JSON.stringify(s.det.state)); await s.run();
  assert.deepEqual(s.alerts.map(a => [a.reasons, a.big.length, a.entity.nft, a.entity.token]), [[['big'], 3, NFT, TOK]]);
  assert.ok(render(s.alerts[0], {}, cfg).text.includes('3 büyük cüzdan'));
});
test('takip edilen geliştirici kontrat çıkarınca bildirilir, sahte owner() bildirilmez', async () => {
  const o = { logs: [erc('0x1', Z, POOL)], txs: { '0x1': { from: DEV, to: null } } };
  const s = setup({ ...o, creator: DEV }); s.det.state.watch = { [DEV]: 'Dev' }; await s.run();
  assert.deepEqual(s.alerts.map(a => [a.reasons, a.who]), [[['dev'], 'Dev']]);
  assert.ok(render(s.alerts[0], {}, cfg).text.includes('Dev yeni kontrat'));
  const f = setup({ ...o, calls: { [TOK + SEL.owner]: pad(DEV) } }); f.det.state.watch = { [DEV]: 'Dev' }; await f.run();
  assert.equal(f.alerts.length, 0);
});
test('takip edilen cüzdan Token + NFT alınca tek bildirim', async () => {
  const W = A('7'), s = setup({ logs: [erc('0x1', POOL, W), nft('0x1', W, 5)], txs: { '0x1': { from: W } }, 
    calls: { [NFT + SEL.baseERC20]: pad(TOK), [TOK + SEL.mirrorERC721]: pad(NFT) } });
  s.det.state.watch = { [W]: 'X' }; s.det.cfg.market = async () => ({ mcap: 1 }); await s.run();
  assert.deepEqual(s.alerts.filter(a => a.reasons[0] === 'tracked').map(a => [a.entity.nft, a.entity.token, a.buy.nftCount]), [[NFT, TOK, 1]]);
});
test('mint yağmurunda proje başına inceleme sınırlı, kurucu kaçmaz', async () => {
  const logs = Array.from({ length: 50 }, (_, i) => nft('0x' + i, '0x' + String(i + 100).padStart(40, '0'), i)), txs = {};
  logs.forEach((l, i) => { txs['0x' + i] = { from: '0x' + String(i + 100).padStart(40, '0'), value: '0x0' }; });
  logs.push(nft('0xf', DEV, 99)); txs['0xf'] = { from: DEV };
  const s = setup({ logs, txs, creator: DEV }); let asked = 0; const tx = s.det.chain.tx; s.det.chain.tx = h => { asked++; return tx(h); };
  await s.run(); assert.ok(asked <= 8); assert.deepEqual(s.alerts.map(a => a.reasons), [['founder']]);
});
test('Siphons tipi: balina kurucu, ayrı NFT kontratı, ETH ödemeyen mint', async () => {
  const run = async o => {
    const s = setup({ logs: [erc('0xdep', Z, POOL), erc('0xb', POOL, DEV)], txs: { '0xdep': { from: DEV }, '0xb': { from: DEV } }, creator: DEV,
      calls: { [TOK + SEL.name]: nameHex('Siphons'), [NFT + SEL.name]: nameHex('SIPHONS') }, ...o, conf: { watchTokens: false, bigWallets: { [DEV]: 'HKT #1' }, market: async () => ({ mcap: 12000 }), ...o.conf } });
    s.det.state.launches = o.launches ?? {}; s.det.chain.creation = async a => ({ block: 1e6, tx: '0xdep', from: DEV }); await s.run(); return s;
  };
  const rich = { balances: { [DEV]: 3n * 10n ** 18n } };
  const a = await run(rich);
  assert.deepEqual(a.alerts.map(x => x.reasons), [['bigdev'], ['founder']]);
  assert.ok(render(a.alerts[0], {}, cfg).text.includes('Listendeki büyük cüzdan yeni proje'));
  assert.equal(a.alerts[0].who, 'HKT #1');
  assert.equal((await run({ ...rich, conf: { bigWallets: {} } })).alerts.length, 0); // zengin ama listede değil
  assert.equal((await run({ ...rich, conf: { walletUsd: { [DEV]: 900 } }, launches: { [DEV]: [999000, 999001, 999002] } })).alerts.length, 0);
  assert.deepEqual((await run({ ...rich, conf: { market: async () => ({ mcap: 90000 }) } })).alerts.map(x => x.reasons), [['bigdev']]);
  const asked = [], usd = v => run({ ...rich, conf: { bigWallets: {}, devMinUsd: 25000, wealth: async (x, b) => { asked.push(b); return { usd: v, by: { Ink: 4000, Ethereum: v - 4000, Base: 20 }, missing: [] }; } } });
  assert.equal((await usd(24999)).alerts.length, 0);
  assert.equal((await usd(25000)).alerts[0].reasons[0], 'bigdev');
  assert.ok(asked.length && asked.every(b => b === 1e6)); // varlık kurulduğu andaki haliyle sorulur
  const r = (await usd(310000)).alerts;
  assert.deepEqual(r.map(x => x.reasons), [['bigdev'], ['founder']]);
  assert.ok(render(r[0], {}, cfg).text.includes('~$310K varlığı var (Ethereum $306K, Ink $4K)'));
  const e = await a.det.discover(NFT, 'nft', 1e6);
  assert.deepEqual([e.nft, e.token, Object.keys(a.det.state.entities).length], [NFT, TOK, 1]);
});
test('sonradan gelen NFT: tokenı satın alanlara bildirilir, rastgele airdrop bildirilmez', async () => {
  const b = buyers(3), run = async ({ bought = true, paid = true } = {}) => {
    const logs = [erc('0xdep', Z, POOL)], txs = { '0xdep': { from: DEV } }, receipts = {};
    b.forEach((x, i) => {
      if (bought) { logs.push(erc('0xt' + i, POOL, x)); txs['0xt' + i] = { from: paid ? x : DEV, value: '0x0' }; receipts['0xt' + i] = paid ? [erc('0xt' + i, x, POOL, A('8')), erc('0xt' + i, POOL, x)] : [erc('0xt' + i, POOL, x)]; }
      logs.push(nft('0xn' + i, x, i + 1)); txs['0xn' + i] = { from: A('9'), value: '0x0' };
    });
    const s = setup({ logs, txs, receipts, calls: { [TOK + SEL.name]: nameHex('Siphons'), [NFT + SEL.name]: nameHex('Siphons') }, conf: { watchTokens: false, bigWallets: { [b[0]]: 'HKT #1' } } });
    s.det.chain.creation = async () => ({ block: 1e6, tx: '0xdep', from: DEV });
    await s.run(); await s.run(); return s.alerts;
  };
  const a = await run();
  assert.deepEqual(a.map(x => [x.reasons, x.gifted, x.big, x.entity.nftId, x.entity.gifts]), [[['gift'], 3, [[b[0], 'HKT #1']], '3', undefined]]);
  const t = render(a[0], {}, cfg).text; assert.ok(t.includes('Token alan 3 kişiye') && t.includes('Listenden alanlar'));
  assert.equal((await run({ bought: false })).length, 0);
  assert.equal((await run({ paid: false })).length, 0);
});
test('güven puanı: açık LP ve satılamayan token yüksek puan alamaz, bilinmeyen puan getirmez', async () => {
  const good = { lp: 'burned', liq: 90000, buys: 200, sells: 90, top10: 20, dev: 1, owned: false, paid: true, whales: 3 };
  assert.deepEqual([score(good).total, score(good).level], [100, 'green']);
  assert.equal(score({ ...good, lp: 'open' }).total, 45);
  assert.equal(score({ ...good, sells: 0 }).total, 15);
  assert.equal(score({ ...good, liq: 500 }).total, 25);
  assert.equal(score({ ...good, lp: null }).total, 75);
  const early = score({ lp: null, liq: null, buys: null, sells: null, top10: null, dev: 0, owned: false, paid: false, whales: 0 });
  assert.deepEqual([early.total, early.limit, early.rows.length], [null, null, 8]);
  assert.equal((await riskCard({ name: '<&🐙', symbol: '', sub: '', trust: early })).body.subarray(1, 4).toString(), 'PNG');
  assert.ok(!cardSvg({ name: '<b>x', sub: '"', trust: score(good) }).includes('<b>'));
  const e = { nft: null, token: TOK, name: 'T', symbol: 'T', buyers: [] };
  assert.ok(render({ entity: e, reasons: ['manual'] }, { trust: score(good) }, cfg).text.includes('Güven puanı: 100/100'));
});
test('deneme koleksiyonları sınıra sayılmaz', async () => {
  const c = n => ({ n, more: false, slugs: Array.from({ length: n }, (_, i) => `s${i}`) }), a = { entity: { nft: NFT }, reasons: ['buyers'] };
  const check = async (n, owners) => { const created = await dropTests(c(n), 10, async s => owners(Number(s.slice(1)))); return [created.n, isSerial(a, { created }, 10)]; };
  assert.deepEqual(await check(13, i => (i < 3 ? i % 2 : 50)), [10, false]); // 3 deneme, 10 gerçek
  assert.deepEqual(await check(13, i => (i < 2 ? 1 : 50)), [11, true]); // 11 gerçek
  assert.equal((await dropTests({ ...c(40), more: true }, 10, async () => 0)).n, 40);
  assert.deepEqual(await check(12, () => null), [12, true]); // okunamayan sayılır
  const page = v => async () => ({ ok: true, text: async () => `x{\\"totalSupply\\":3,\\"ownerCount\\":${v}}` });
  assert.deepEqual([await ownerCount('t-bir', page(1)), await ownerCount('t-cok', page(223)), await ownerCount('t-yok', async () => ({ ok: false }))], [1, 223, null]);
});
test('dev geçmişi gösterilir', () => {
  const page = k => `x{\\"userCreatedCollections\\":{\\"items\\":[${Array.from({ length: k }, (_, i) => `{\\"slug\\":\\"s${i}\\"}`)}],\\"nextPageCursor\\":null}}`;
  assert.deepEqual([parseCreated(page(12)), parseCreated(page(0)), parseCreated('<html>')], [{ n: 12, more: false, slugs: Array.from({ length: 12 }, (_, i) => `s${i}`) }, { n: 0, more: false, slugs: [] }, null]);
  const e = { nft: NFT, token: null, name: 'N', symbol: '', buyers: [1, 2, 3] }, a = reasons => ({ entity: e, reasons });
  const bad = { created: { n: 38, more: false }, x: 'https://x.com/ornek' };
  const ser = (n, ...r) => isSerial(a(r), { created: n == null ? null : { n } }, 10);
  assert.deepEqual([ser(23, 'founder'), ser(11, 'buyers'), ser(11, 'big'), ser(11, 'sequel'), ser(10, 'founder'), ser(null, 'buyers')], [true, true, true, true, false, false]);
  assert.deepEqual(['manual', 'tracked', 'dev', 'bigdev'].map(r => ser(23, r)), [false, false, false, false]);
  const r = render(a(['manual']), bad, cfg);
  assert.ok(r.text.includes('38 koleksiyon'));
});
test('SeaDrop mintleri hiçbir yoldan bildirilmez; tokenı varsa ve ayar açıksa bildirilir', async () => {
  const sea = { [NFT + SEL.isSeaDrop]: pad(n(1)) }, one = { logs: [nft('0x1', A('1'))], txs: { '0x1': { from: A('1') } } };
  const run = async (o, watch = {}) => { const s = setup(o); s.det.state.watch = watch; await s.run(); return s.alerts.map(a => a.reasons.join()); };
  assert.deepEqual(await run({ ...mints(4), calls: sea }), []);
  assert.deepEqual(await run({ ...mints(4), calls: sea, conf: { seadrop: true } }), ['buyers']);
  assert.deepEqual(await run({ ...mints(4), calls: { [NFT + SEL.isSeaDrop]: pad(n(0)) } }), ['buyers']);
  assert.deepEqual(await run({ ...one, calls: sea }, { [A('f')]: 'Dev', [A('1')]: 'Kişi' }), []);
  assert.deepEqual(await run({ ...one, calls: sea, conf: { bigWallets: { [A('f')]: 'HKT #1' } } }), []);
  const pair = { ...sea, [NFT + SEL.baseERC20]: pad(TOK), [TOK + SEL.mirrorERC721]: pad(NFT) }, both = mints(4);
  assert.deepEqual(await run({ ...both, calls: pair }), []); // OpenSea minti
  assert.deepEqual(await run({ ...both, logs: [...both.logs, ...buyers(4).map((b, i) => erc('0x' + i, POOL, b))], calls: pair }), ['buyers']); // token alımı
  // NFT önce, aynı isimli tokenı sonra: listedeki dev'in projesi token çıkınca bildirilir
  const m = { logs: [nft('0x1', A('1')), erc('0x2', Z, POOL)], txs: { '0x1': { from: A('1') }, '0x2': { from: A('f') } } };
  assert.deepEqual(await run({ ...m, calls: { ...sea, [NFT + SEL.name]: nameHex('Ayni'), [TOK + SEL.name]: nameHex('Ayni') }, conf: { bigWallets: { [A('f')]: 'HKT #1' } } }), ['bigdev']);
});
test('projenin istediği başka tokenla ödenen mint sayılır, değersiz token sayılmaz', async () => {
  const P = A('6'), m = mints(3), receipts = {}, calls = { [P + SEL.decimals]: pad(n(18)), [P + SEL.symbol]: nameHex('MNTA') };
  for (const [h, t] of Object.entries(m.txs)) { t.value = '0x0'; receipts[h] = [{ ...erc(h, t.from, POOL, P), data: pad(n(50000n * 10n ** 18n)) }]; }
  const go = async mk => { const s = setup({ ...m, receipts, calls, conf: { market: async a => a === P ? mk : null } }); await s.run(); return s.alerts; };
  const [a] = await go({ price: 0.0002, liq: 60000, mcap: 200000, x: 'https://x.com/MANTA__exchange' });
  assert.deepEqual([a.reasons, a.buy.paidWith, Math.round(a.buy.paidUsd)], [['buyers'], 'MNTA', 10]);
  assert.match(render(a, {}, cfg).text, /50\.000 MNTA \(~\$10\) → 1 NFT/);
  assert.match(render(a, {}, cfg).text, /Token ödemesi → NFT dönüşümü[^]*1 NFT = 50\.000 MNTA\n[^]*\$200K değerde[^]*@MANTA__exchange/);
  for (const [h, t] of Object.entries(m.txs)) receipts[h].push({ ...erc(h, POOL, Z, P), data: pad(n(25000n * 10n ** 18n)) });
  assert.match(render((await go({ price: 0.0002, liq: 60000, mcap: 200000 }))[0], {}, cfg).text, /Token yakımı[^]*%50'i yakılıyor/);
  for (const mk of [null, { price: 0.0002, liq: 500, mcap: 200000 }, { price: 1e-9, liq: 60000, mcap: 200000 }, { price: 0.0002, liq: 60000, mcap: 45000 }]) assert.equal((await go(mk)).length, 0);
});
test('tutmuş tokenın ekibi yeni NFT/404 kurunca mint beklenmeden bildirilir', async () => {
  const OLD = A('6'), mk = { mcap: 224000, liq: 60000, price: 1, site: 'https://manta.example/' }, one = { logs: [erc('0x1', Z, POOL)], txs: { '0x1': { from: A('f') } } };
  const pair = { [NFT + SEL.baseERC20]: pad(TOK), [TOK + SEL.mirrorERC721]: pad(NFT), [OLD + SEL.symbol]: nameHex('MNTA') };
  const go = async ({ calls = pair, m = mk, makers = { [A('f')]: [OLD] } } = {}) => { const s = setup({ ...one, calls, conf: { makers, market: async a => a === OLD ? m : null } }); await s.run(); return s; };
  const s = await go(), [a] = s.alerts;
  assert.deepEqual(s.alerts.map(x => x.reasons), [['sequel']]);
  const t = render(a, {}, cfg);
  assert.match(t.text, /MNTA ekibi yeni Token \+ NFT kurdu/); assert.match(t.text, /\$224K/); assert.ok(t.buttons.flat().some(b => b.url === mk.site));
  assert.equal((await go({ calls: {} })).alerts.length, 0); // düz token
  assert.equal((await go({ m: { ...mk, mcap: 45000 } })).alerts.length, 0);
  assert.equal((await go({ makers: { [A('f')]: Array.from({ length: 6 }, (_, i) => A(String(i))) } })).alerts.length, 0);
  // bot eski projeyi unuturken tutmuşsa ekibini hatırlar
  const p = await go({ makers: {}, calls: { ...pair, [OLD + SEL.decimals]: pad(n(18)) } }); assert.equal(p.alerts.length, 0);
  p.det.state.entities[TOK].token = OLD; await p.det.prune(1e7);
  assert.deepEqual(p.det.state.makers, { [A('f')]: [OLD] });
});
test('top 5 sahibi tek başına yeter, 6-10 arası için iki cüzdan gerekir', async () => {
  const [a, b] = buyers(2);
  const go = async (la, lb) => { const s = setup({ logs: [erc('0x1', POOL, a), ...(lb ? [erc('0x2', POOL, b)] : [])], txs: { '0x1': { from: a }, '0x2': { from: b } },
    conf: { watchTokens: false, bigMinWallets: 2, market: async () => ({ mcap: 9000 }), bigWallets: { [a]: la, ...(lb && { [b]: lb }) } } }); await s.run(); return s.alerts; };
  const [one, ...more] = await go('HKT #5');
  assert.equal(more.length, 0); assert.match(render(one, {}, cfg).text, /Top 5 büyük cüzdan aldı[^]*HKT #5/);
  assert.equal((await go('WIRED #12, SIPHON NFT #3')).length, 1);
  for (const l of ['HKT #6', 'HKT #10', 'HKT #50']) assert.equal((await go(l)).length, 0, l);
  assert.equal((await go('HKT #6', 'WIRED #9')).length, 1);
  assert.equal((await go('HKT #1', 'WIRED #2')).length, 1); // aynı proje ikinci kez gelmez
});
test('listedeki 5K üstü cüzdan token ya da NFT basınca kırmızı alarm', async () => {
  const go = async (o = {}, conf = {}) => { const s = setup({ logs: [erc('0x1', Z, POOL)], txs: { '0x1': { from: DEV } }, creator: DEV, ...o, conf: { watchTokens: false, bigWallets: { [DEV]: 'HKT #1' }, walletUsd: { [DEV]: 612000 }, ...conf } }); Object.assign(s.det.state, o.state ?? {}); await s.run(); return s.alerts; };
  const [a, ...more] = await go(); assert.equal(more.length, 0);
  assert.match(render(a, {}, cfg).text, /KIRMIZI ALARM: BALİNA TOKEN BASTI![^]*HKT #1[^]*\$612K/);
  const nftOnly = { logs: [nft('0x1', POOL)] };
  assert.match(render((await go(nftOnly))[0], {}, cfg).text, /BALİNA NFT BASTI/);
  assert.ok((await go({ state: { launches: { [DEV]: [999000, 999001, 999002] } } }))[0].alarm); // sık çıkarsa da
  assert.deepEqual((await go({ state: { watch: { [DEV]: 'Ultrapara' } } })).map(x => [x.reasons, x.alarm]), [[['bigdev'], true]]);
  const low = await go({}, { walletUsd: { [DEV]: 4200 } });
  assert.deepEqual(low.map(x => [x.reasons, x.alarm]), [[['bigdev'], undefined]]);
  assert.ok(!render(low[0], {}, cfg).text.includes('KIRMIZI ALARM'));
  assert.equal((await go({}, { bigWallets: {} })).length, 0); // listede değil
  assert.equal((await go({ ...nftOnly, calls: { [NFT + SEL.isSeaDrop]: pad(n(1)) } })).length, 0); // OpenSea minti
  assert.equal((await alarmCard({ name: 'Siphons', symbol: 'SIPHON', who: 'HKT #1', worth: '$612K', title: 'BALİNA TOKEN BASTI' })).body.subarray(1, 4).toString(), 'PNG');
});
test('token beklenen ekip çıkarınca kırmızı alarm', async () => {
  const go = async (o = {}, conf = {}) => { const s = setup({ logs: [erc('0x1', Z, POOL)], txs: { '0x1': { from: DEV } }, creator: DEV, ...o, conf: { watchTokens: false, bigWallets: {}, teams: { [DEV]: 'InkySquad kurucusu' }, ...conf } }); Object.assign(s.det.state, o.state ?? {}); await s.run(); return s.alerts; };
  const [a, ...more] = await go(); assert.equal(more.length, 0);
  const t = render(a, {}, cfg).text; assert.match(t, /KIRMIZI ALARM: EKİP TOKEN BASTI![^]*InkySquad kurucusu/); assert.ok(!/BALİNA|büyük cüzdan/.test(t));
  assert.match(render((await go({ logs: [nft('0x1', POOL)] }))[0], {}, cfg).text, /EKİP NFT BASTI/);
  assert.equal((await go({}, { teams: {} })).length, 0);
  assert.equal((await go({ state: { unwatch: { [DEV]: 1 } } })).length, 0); // /takipsil
});
test('alımı sessize alınan cüzdan: alım sayılmaz, token basınca alarm gelir', async () => {
  const [a, b] = buyers(2);
  const go = async (conf, watch = {}) => { const s = setup({ logs: [erc('0x1', POOL, a), erc('0x2', POOL, b)], txs: { '0x1': { from: a }, '0x2': { from: b } },
    conf: { watchTokens: false, bigMinWallets: 2, market: async () => ({ mcap: 9000 }), bigWallets: { [a]: 'THINK #4', [b]: 'HKT #7' }, ...conf } }); s.det.state.watch = watch; await s.run(); return s.alerts.map(x => x.reasons); };
  assert.deepEqual(await go({}), [['big']]);
  assert.deepEqual(await go({ quiet: [a] }), []); // ne tek başına ne ikinci cüzdan olarak
  assert.deepEqual(await go({ quiet: [a] }, { [a]: 'Ben ekledim' }), [['tracked']]);
  const s = setup({ logs: [erc('0x1', Z, POOL)], txs: { '0x1': { from: DEV } }, creator: DEV, conf: { watchTokens: false, bigWallets: { [DEV]: 'THINK #4' }, quiet: [DEV] } });
  await s.run(); assert.deepEqual(s.alerts.map(x => [x.reasons, x.alarm]), [[['bigdev'], true]]);
});
test('erken avcı: 25K altında tek alımı yeter, üstünde yetmez, cüzdan başına bir kez gelir', async () => {
  const [a, b] = buyers(2);
  const go = async (mcap, conf = {}, o = {}) => { const s = setup({ logs: [erc('0x1', POOL, a), erc('0x3', POOL, a)], txs: { '0x1': { from: a }, '0x3': { from: a } }, ...o,
    conf: { watchTokens: false, bigMinWallets: 2, market: async () => ({ mcap }), bigWallets: { [a]: 'Erken avcı 6e78 · 7/8 kârlı', [b]: 'HKT #7' }, fast: [a], fastMaxMcap: 25000, ...conf } }); Object.assign(s.det.state, o.state ?? {}); await s.run(); return s.alerts; };
  const [one, ...more] = await go(15000);
  assert.equal(more.length, 0); assert.deepEqual(one.reasons, ['fast']);
  assert.match(render(one, {}, cfg).text, /⚡[^]*Düşükten girip katlayan cüzdan aldı[^]*Erken avcı 6e78/);
  assert.equal((await go(30000)).length, 0);
  assert.equal((await go(15000, { fast: [] })).length, 0);
  assert.equal((await go(15000, {}, { old: [TOK] })).length, 0); // eski token
  assert.equal((await go(15000, {}, { state: { unwatch: { [a]: 1 } } })).length, 0); // /takipsil
  const two = { logs: [erc('0x1', POOL, a), erc('0x2', POOL, b)], txs: { '0x1': { from: a }, '0x2': { from: b } } };
  assert.deepEqual((await go(30000, {}, two)).map(x => x.reasons), [['big']]); // 25-50K: ikinci cüzdan kuralı sürer
});
test('erken avcı aracı kontratla alınca da sayılır, bedava gelen ve küçük tutar sayılmaz', async () => {
  const [a] = buyers(1), R = A('9'), USD = A('8');
  const go = async (dollars, conf = {}) => { const pay = { ...erc('0x1', R, POOL, USD), data: pad(n(BigInt(dollars) * 10n ** 6n)) };
    const s = setup({ logs: [erc('0x1', POOL, R), erc('0x1', R, a)], receipts: { '0x1': [...(dollars ? [pay] : []), erc('0x1', POOL, R), erc('0x1', R, a)] }, txs: { '0x1': { from: DEV } },
      conf: { watchTokens: false, payTokens: { [USD]: 'USDC' }, market: async () => ({ mcap: 15000 }), bigWallets: { [a]: 'Erken avcı' }, fast: [a], routers: [R], ...conf } }); await s.run(); return s.alerts; };
  const [one, ...more] = await go(300);
  assert.equal(more.length, 0); assert.deepEqual([one.reasons, one.buy.paid, one.buy.paidWith, one.buy.buyer], [['fast'], '300000000', 'USDC', a]);
  assert.equal((await go(0)).length, 0); assert.equal((await go(5)).length, 0);
  assert.equal((await go(300, { routers: [] })).length, 0);
});
test('varlık bütün ağlardan toplanır, cevap vermeyen ağ atlanır', async () => {
  const w = n => n.toString(16).padStart(64, '0');
  const net = (wei, token = 0n) => ({ balance: async () => wei, call: async (_, data) => { // aggregate cevabı: her token için aynı bakiye
    const n = Number(BigInt('0x' + data.slice(10 + 128, 10 + 192)));
    return '0x' + w(32) + w(n) + Array.from({ length: n }, (_, i) => w(n * 32 + i * 128)).join('') + (w(1) + w(64) + w(32) + w(token)).repeat(n);
  } });
  const one = 10n ** 18n, ink = net(one), assets = [['0x' + 'a'.repeat(40), [6, 1]]];
  const make = base => wealthReader({ chain: ink, market: async () => null, ethUsd: async () => 2000, waitMs: 30,
    others: [{ name: 'Ethereum', chain: net(10n * one, 5000n * 10n ** 6n), assets }, { name: 'Base', chain: base, assets }] });
  assert.deepEqual(await make(net(one))(DEV), { usd: 29000, by: { Ink: 2000, Ethereum: 25000, Base: 2000 }, missing: [] });
  for (const bad of [{ balance: async () => { throw new Error('x'); }, call: net(0n).call }, { balance: () => new Promise(() => {}), call: net(0n).call }])
    assert.deepEqual(await make(bad)(DEV), { usd: 27000, by: { Ink: 2000, Ethereum: 25000 }, missing: ['Base'] });
  // BNB gibi ağlarda kendi parasının fiyatı kullanılır, fiyat okunamazsa o ağ atlanır
  const bnb = price => wealthReader({ chain: ink, market: async () => null, coinPrice: async where => (where === 'bsc' ? price : 0), ethUsd: async () => 2000, others: [{ name: 'BNB', chain: net(100n * one), assets: [], coin: ['bsc', '0xb'] }] })(DEV);
  assert.deepEqual(await bnb(460), { usd: 48000, by: { Ink: 2000, BNB: 46000 }, missing: [] });
  assert.deepEqual(await bnb(null), { usd: 2000, by: { Ink: 2000 }, missing: ['BNB'] });
});
test('zengin dev: OpenSea minti ve seri üretim kuralları uygulanmaz', async () => {
  const run = async ({ usd, big = {}, calls = {}, launches = {} }) => {
    const s = setup({ logs: [nft('0xdep', DEV)], txs: { '0xdep': { from: DEV } }, creator: DEV, calls: { [NFT + SEL.name]: nameHex('Zengin NFT'), ...calls },
      conf: { bigWallets: big, walletUsd: { [DEV]: 900 }, devMinUsd: 25000, wealth: async () => ({ usd, by: { Ethereum: usd }, missing: [] }), seadrop: false } });
    s.det.state.launches = launches; s.det.chain.creation = async () => ({ block: 1e6, tx: '0xdep', from: DEV }); await s.run();
    return s.alerts.filter(a => a.reasons[0] === 'bigdev');
  };
  const sea = { [NFT + SEL.isSeaDrop]: pad(n(1)) }, busy = { [DEV]: [999000, 999001, 999002] };
  assert.equal((await run({ usd: 30000 })).length, 1);
  assert.equal((await run({ usd: 30000, calls: sea })).length, 1);
  assert.equal((await run({ usd: 30000, calls: sea, launches: busy })).length, 1);
  assert.equal((await run({ usd: 24000, calls: sea })).length, 0);
  const listed = await run({ usd: 30000, calls: sea, big: { [DEV]: 'HKT #1' } });
  assert.deepEqual([listed.length, listed[0].who, listed[0].wealth], [1, 'HKT #1', null]);
  assert.equal((await run({ usd: 24000, calls: sea, big: { [DEV]: 'HKT #1' } })).length, 0); // listede ama parası yok: OpenSea kuralı geçerli
  assert.equal((await run({ usd: 24000, launches: busy, big: { [DEV]: 'HKT #1' } })).length, 0);
});
test('OpenSea takipçisi çok olan dev: OpenSea minti olsa da bildirilir', async () => {
  const run = async ({ f, usd = 0, launches = {} }) => {
    const s = setup({ logs: [nft('0xdep', DEV)], txs: { '0xdep': { from: DEV } }, creator: DEV, calls: { [NFT + SEL.name]: nameHex('Ünlü NFT'), [NFT + SEL.isSeaDrop]: pad(n(1)) },
      conf: { bigWallets: {}, devMinUsd: 25000, wealth: async () => ({ usd, by: { Ink: usd }, missing: [] }), devMinFollowers: 1000, followers: async () => f, seadrop: false } });
    s.det.state.launches = launches; s.det.chain.creation = async () => ({ block: 1e6, tx: '0xdep', from: DEV }); await s.run(); return s.alerts;
  };
  const text = async o => { const a = await run(o); return [a.length, a[0] && render(a[0], {}, cfg).text]; };
  const [k, t] = await text({ f: { n: 1250, name: 'unlu' } });
  assert.equal(k, 1); assert.ok(t.includes("OpenSea'de tanınan biri yeni proje çıkardı</b> · 1.250 takipçi (unlu)"));
  assert.equal((await run({ f: { n: 999, name: null } })).length, 0);
  assert.equal((await run({ f: null })).length, 0);
  assert.equal((await run({ f: { n: 1250, name: null }, launches: { [DEV]: [999000, 999001, 999002] } })).length, 0); // haftada 3 sınırı takipçide geçerli
  const [r, both] = await text({ f: { n: 1250, name: null }, usd: 60000 });
  assert.equal(r, 1); assert.ok(both.includes("(Ink $60K) · OpenSea'de 1.250 takipçi"));
  const page = (kind, name, c) => `x{\\"address\\":\\"${DEV}\\",\\"accountId\\":\\"abc1\\",\\"kind\\":\\"${kind}\\",\\"username\\":\\"${name}\\",\\"followerCount\\":${c}}`;
  const web = async u => ({ ok: true, text: async () => (u.includes('/abc1/') ? page('ACCOUNT', 'unlu', 1250) : page('WALLET', DEV, 0)) });
  assert.deepEqual(await followersOf(DEV, web), { n: 1250, name: 'unlu' });
  assert.equal(await followersOf(NFT, async () => ({ ok: false })), null);
  const pump = async () => ({ ok: true, text: async () => `x{\\"address\\":\\"Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6\\",\\"accountId\\":null,\\"username\\":\\"0xchair\\",\\"followerCount\\":80848}` });
  assert.deepEqual(await followersOf(TOK, pump), { n: 80848, name: '0xchair' });
});
test('aracıyla alan listedeki cüzdan: tek başına bildirilmez, ikinci kişiyle birlikte sayılır', async () => {
  const [a, b] = buyers(2), R = A('9'), USD = A('8'), usd = (tx, from) => ({ ...erc(tx, from, POOL, USD), data: pad(n(300n * 10n ** 6n)) });
  const go = async (both, relay = [a]) => {
    const s = setup({ logs: [erc('0x1', POOL, R), erc('0x1', R, a), ...(both ? [erc('0x2', POOL, b)] : [])], txs: { '0x1': { from: DEV }, '0x2': { from: b } },
      receipts: { '0x1': [usd('0x1', R), erc('0x1', POOL, R), erc('0x1', R, a)], '0x2': [usd('0x2', b), erc('0x2', POOL, b)] },
      conf: { watchTokens: false, payTokens: { [USD]: 'USDC' }, market: async () => ({ mcap: 15000 }), bigWallets: { [a]: 'sized', [b]: 'HKT listesi' }, bigMinWallets: 2, relay, routers: [R] } });
    await s.run(); return s.alerts.length;
  };
  assert.deepEqual([await go(false), await go(true), await go(true, [])], [0, 1, 0]);
});
test('gruba gönderirken bağlantı koparsa tekrar denenir, reddedilen mesaj tekrarlanmaz', async () => {
  const go = async answers => { let k = 0;
    const tg = new Telegram('T', async () => { const a = answers[k++]; if (a === 'kop') throw new TypeError('fetch failed'); return { status: a, json: async () => ({ ok: a === 200, result: 'tamam', description: 'x' }) }; });
    const r = await tg.sendSure(1, { text: 'a', photo: { type: 'image/png', body: Buffer.from('x') } }, undefined, [1, 1]).catch(e => e.message.includes('T/') ? 'token sızdı' : 'hata'); return [r, k]; };
  assert.deepEqual(await go(['kop', 200]), ['tamam', 2]);
  assert.deepEqual(await go(['kop', 502, 200]), ['tamam', 3]);
  assert.deepEqual(await go(['kop', 'kop', 'kop', 200]), ['hata', 3]);
  assert.deepEqual(await go([403, 200]), ['hata', 1]);
});
test('Inkio tipi: dev projeyi çıkardığı işlemde havuzdan alırsa kurucu alımı sayılır, bedava ilk arz sayılmaz', async () => {
  const V4 = '0x360e68faccca8ca495c1b759fd9eee466db9fb32', two = v => BigInt.asUintN(256, v).toString(16).padStart(64, '0');
  const swap = (wei, amount) => ({ ...erc('0xdep', V4, DEV), address: V4, topics: ['0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', pad(n(1)), pad(DEV)], data: '0x' + two(-wei) + two(amount) });
  const paid = 3n * 10n ** 16n, run = async ({ from = V4, swaps = true, value = 32n * 10n ** 15n, pair = true } = {}) => {
    const got = erc('0xdep', from, DEV), amount = BigInt(got.data);
    const s = setup({ logs: [erc('0xdep', Z, POOL), got], txs: { '0xdep': { from: DEV, value: '0x' + value.toString(16) } }, creator: DEV, receipts: { '0xdep': [erc('0xdep', Z, POOL), got, ...(swaps ? [swap(paid, amount)] : [])] },
      calls: pair ? { [TOK + SEL.mirrorERC721]: pad(NFT), [NFT + SEL.baseERC20]: pad(TOK) } : {}, conf: { watchTokens: false, bigWallets: {} } });
    s.det.chain.creation = async () => ({ block: 1e6, tx: '0xdep', from: DEV }); await s.run(); return s.alerts;
  };
  const [a, ...more] = await run();
  assert.equal(more.length, 0); assert.deepEqual([a.reasons, a.buy.paid, a.buy.paidWith], [['founder'], paid.toString(), 'ETH']);
  assert.ok(render(a, {}, cfg).text.includes('projeyi çıkarırken'));
  assert.equal((await run({ from: Z })).length, 0); // bedava basılan arz
  assert.equal((await run({ swaps: false })).length, 0);
  assert.equal((await run({ value: 0n })).length, 0);
  assert.equal((await run({ pair: false })).length, 0); // düz token
});
test('INKTERNS tipi: NFT ayrı kontratsa token çıkınca hemen eşleşir, dev alımı mint beklenmeden bildirilir', async () => {
  const V4 = '0x360e68faccca8ca495c1b759fd9eee466db9fb32', two = v => BigInt.asUintN(256, v).toString(16).padStart(64, '0');
  assert.equal(createdAddress('0x58022a724a0672832e3837cb74dec885dfad6e3b', 0), '0x646c6488da55233f0aab9e9061861ab6fffacd6d');
  const own = createdAddress(DEV, 0), str = t => '0x' + two(32n) + two(BigInt(t.length)) + Buffer.from(t).toString('hex').padEnd(64, '0');
  const got = erc('0xdep', V4, DEV), swap = { ...got, address: V4, topics: ['0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', pad(n(1)), pad(DEV)], data: '0x' + two(-(10n ** 16n)) + two(BigInt(got.data)) };
  const run = async (nftName, is721 = 1) => {
    const s = setup({ logs: [erc('0xdep', Z, POOL), got], txs: { '0xdep': { from: DEV, value: '0x' + (2n * 10n ** 16n).toString(16), nonce: '0x1' } }, creator: DEV, receipts: { '0xdep': [got, swap] },
      calls: { [TOK + SEL.name]: str('INKTERNS'), [own + SEL.name]: str(nftName), [own + '0x01ffc9a7' + '80ac58cd'.padEnd(64, '0')]: pad(n(is721)) }, conf: { watchTokens: false, bigWallets: {} } });
    s.det.chain.creation = async () => ({ block: 1e6, tx: '0xdep', from: DEV }); await s.run(); return s.alerts;
  };
  const a = await run('Inkterns');
  assert.equal(a.length, 1); assert.deepEqual(a[0].reasons, ['founder']); assert.equal(a[0].entity.nft, own); assert.equal(a[0].entity.token, TOK);
  assert.equal((await run('Baska')).length, 0); // adı farklı
  assert.equal((await run('INKTERNS', 0)).length, 0); // NFT değil
});
test('NFT tokendan sonra ortaya çıkarsa dev\'in önceki alımı o an bildirilir', async () => {
  const buy = { ...erc('0xb', POOL, DEV), blockNumber: n(1e6) }, mint = { ...nft('0xm', A('7')), blockNumber: n(1e6 + 60) };
  const run = async who => {
    const logs = [erc('0xdep', Z, POOL), { ...buy, topics: [TRANSFER, pad(POOL), pad(who)] }, mint];
    const s = setup({ logs, txs: { '0xdep': { from: DEV }, '0xb': { from: who }, '0xm': { from: A('7'), value: '0x0' } }, creator: DEV, calls: { [TOK + SEL.name]: nameHex('Ayri'), [NFT + SEL.name]: nameHex('Ayri') }, conf: { watchTokens: false, bigWallets: {} } });
    const all = s.det.chain.logs; s.det.chain.logs = async (f, t, q) => (await all(1e6, t, q)).filter(l => Number(l.blockNumber) >= f && Number(l.blockNumber) <= t);
    await s.det.process(1e6, 1e6); assert.equal(s.alerts.length, 0); await s.det.process(1e6 + 60, 1e6 + 60); return s.alerts;
  };
  const a = await run(DEV); assert.equal(a.length, 1); assert.deepEqual([a[0].reasons, a[0].buy.tx, a[0].entity.nft], [['founder'], '0xb', NFT]);
  assert.equal((await run(A('8'))).length, 0);
});
test('SERCAN: tek cüzdanın alımı sınırsız bildirilir, 24 saatte bir kez, eski kurallara karışmaz', async () => {
  const w = A('7'), V4SWAP = { ...erc('0x1', POOL, w), address: A('3'), topics: ['0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', pad(n(1)), pad(w)] };
  const go = async ({ from = w, value = 10n ** 16n, swap = false, price = 100, guests = { [w]: 8 }, extra = [], conf = {} } = {}) => {
    const got = erc('0x1', POOL, w);
    const s = setup({ logs: [got, ...extra], old: [TOK], txs: { '0x1': { from, value: '0x' + value.toString(16) } }, receipts: { '0x1': [got, ...extra.filter(l => l.transactionHash === '0x1'), ...(swap ? [V4SWAP] : [])] },
      calls: { [TOK + SEL.decimals]: pad(n(18)) }, conf: { watchTokens: false, bigWallets: {}, guests, market: async () => ({ mcap: 9e6, price }), ...conf } });
    await s.run(); return s;
  };
  const s = await go(), [a] = s.alerts; // eski token, 9M dolar değer, tek cüzdan
  assert.equal(s.alerts.length, 1); assert.deepEqual([a.reasons, a.guest, a.buy.paidWith], [['guest'], 8, 'ETH']);
  assert.ok(render(a, {}, cfg).text.startsWith('<b>SERCAN</b>\n<b>8. WALLET</b>\n'));
  s.det.state.guestBlock = 0; await s.run(); assert.equal(s.alerts.length, 1);
  const r = await go({ from: A('9'), value: 0n, swap: true }); // aracı ödedi
  assert.equal(r.alerts.length, 1); assert.equal(r.alerts[0].buy.worth, 100); assert.ok(render(r.alerts[0], {}, cfg).text.includes('~$100'));
  assert.equal((await go({ from: A('9'), value: 0n })).alerts.length, 0); // hediye
  assert.equal((await go({ from: A('9'), value: 0n, swap: true, price: 1 })).alerts.length, 0); // kırıntı
  assert.equal((await go({ extra: [erc('0x1', w, POOL)] })).alerts.length, 0); // satış
  const sold = [erc('0x1', w, POOL, A('e'))]; // başka token verip karşılığında aldı
  assert.equal((await go({ from: A('9'), value: 0n, swap: true, extra: sold, conf: { payTokens: {} } })).alerts.length, 1);
  assert.equal((await go({ from: A('9'), value: 0n, swap: true, extra: sold, conf: { payTokens: {}, quoteTokens: [TOK] } })).alerts.length, 0);
  assert.equal((await go({ guests: {} })).alerts.length, 0);
  const both = await go({ conf: { bigWallets: { [w]: 'WIRED #5' } } }); assert.equal(both.alerts.length, 1); assert.deepEqual(Object.keys(both.det.state.hits), []);
});
test('SERCAN taraması hata verirse eski bildirimler sürer, kaçan bloklar tekrar okunur', async () => {
  const w = A('7'), s = setup({ ...mints(4), conf: { guests: { [w]: 1 } } }), all = s.det.chain.logs; let asked = [];
  s.det.chain.logs = async (f, t, q) => { if (q.topics[2]?.includes(pad(w)) && !q.address) { asked.push(f); if (asked.length === 1) throw new Error('rpc'); return []; } return all(f, t, q); };
  s.det.state.guestBlock = 1e6 - 5; await s.run(); assert.equal(s.alerts.length, 1); assert.equal(s.det.state.guestBlock, 1e6 - 5);
  await s.det.process(1e6 + 1, 1e6 + 1); assert.deepEqual(asked, [1e6 - 4, 1e6 - 4]); assert.equal(s.det.state.guestBlock, 1e6 + 1);
});
test('otomate.fun projelerinin mint bildirimi susar, cüzdan bildirimleri gelir', () => {
  const sites = ['otomate.fun'], uri = { contractUri: 'https://www.otomate.fun/api/launcher037/x' }, m = (reasons, info) => isMutedSite({ reasons }, info, sites);
  for (const r of ['founder', 'buyers', 'gift', 'sequel']) assert.ok(m([r], uri));
  assert.ok(m(['founder'], { site: 'https://otomate.fun/p/1' }));
  for (const r of ['big', 'fast', 'tracked', 'dev', 'bigdev', 'guest', 'manual']) assert.ok(!m([r], uri));
  for (const i of [{}, { contractUri: 'ipfs://abc', site: 'https://inkterns.ink' }, { site: 'https://notomate.fun' }, { site: 'https://otomate.fun.evil.com' }]) assert.ok(!m(['founder'], i));
  assert.ok(!isMutedSite({ reasons: ['founder'] }, uri, []));
});
test('holder sırası: 1 numara en üstte kırmızı, 2-3 kırmızı, 4-5 turuncu, diğerleri başlıksız', () => {
  assert.deepEqual([holder('QUOTRON #8, WIRED #1').text, holder('GM #10').rank, holder('Erken avcı 6e78 · 7/8 kârlı').dot], ['WIRED #1, QUOTRON #8', 10, '⚪']);
  const e = { nft: null, token: TOK, name: 'Deneme', symbol: 'DNM', buyers: [], founders: [] }, text = (...l) => render({ entity: e, buy: null, reasons: ['big'], big: l.map((x, i) => [A(String(i + 1)), x]) }, {}, cfg).text;
  const one = text('GM #7', 'QUOTRON #8, WIRED #1'); assert.ok(one.startsWith('🔴🔴🔴') && one.includes('<b>WIRED #1 ALDI</b>') && one.includes('1 NUMARALI HOLDER')); assert.ok(one.indexOf('🔴 <b>WIRED #1, QUOTRON #8</b>') < one.indexOf('🟡 GM #7'));
  assert.ok(text('INKY #3').startsWith('🔴 <b>INKY #3 aldı</b>') && !text('INKY #3').includes('NUMARALI'));
  assert.ok(text('INKY #5').startsWith('🟠 <b>INKY #5 aldı</b>')); assert.ok(text('INKY #6', 'GM #10').startsWith('🚨'));
  assert.equal(topHolder(undefined), null); assert.ok(render({ entity: e, buy: null, reasons: ['manual'] }, {}, cfg).text.startsWith('🚨'));
});
