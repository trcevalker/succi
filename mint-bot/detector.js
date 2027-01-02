// Blokları tarar; yeni projelerdeki ilk ücretli alımları bulur.
import { TRANSFER, SINGLE, BATCH, ZERO, SEL, topicAddr, decodeAddr, decodeString, hex, RpcError } from './chain.js';
import { createdAddress } from './create.js';

const BLOCKS_PER_HOUR = 3600; // Ink: 1 saniyelik bloklar
const ZERO_ADDR = '0x' + '0'.repeat(40), DEAD = '0x' + '0'.repeat(36) + 'dead';

const V4_MANAGER = '0x360e68faccca8ca495c1b759fd9eee466db9fb32', V4_SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f';
// Havuz takası: Uniswap V4, V3, V2.
const SWAPS = [V4_SWAP, '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67', '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822'];
export const newState = () => ({ lastBlock: 0, owner: null, entities: {}, index: {}, old: {}, outbox: [], watch: {}, unwatch: {}, seen: {}, hits: {}, alias: {}, skip: {}, launches: {}, groups: {}, makers: {}, guests: {}, guestBlock: 0, history: [] });

// Bir projenin en büyük 5 sahibinden biri ("HKT #1" … "HKT #5"): tek başına alması yeter.
export const isTop5 = label => /#[1-5](?!\d)/.test(label ?? '');
const plainName = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const sameName = (a, b) => plainName(a) !== '' && plainName(a) === plainName(b);

export function parseLog(l) {
  const base = { address: l.address.toLowerCase(), tx: l.transactionHash, block: Number(l.blockNumber) };
  const t = l.topics;
  if (t[0] === TRANSFER && t.length === 4)
    return { ...base, kind: 'nft', from: topicAddr(t[1]), to: topicAddr(t[2]), id: BigInt(t[3]).toString(), amount: 1n };
  if (t[0] === TRANSFER && t.length === 3 && l.data?.length >= 66)
    return { ...base, kind: 'token', from: topicAddr(t[1]), to: topicAddr(t[2]), amount: BigInt(l.data.slice(0, 66)) };
  if ((t[0] === SINGLE || t[0] === BATCH) && t.length === 4) {
    const w = i => BigInt('0x' + (l.data.slice(2 + i * 64, 66 + i * 64) || '0'));
    let id, amount;
    if (t[0] === SINGLE) [id, amount] = [w(0), w(1)];
    else {
      const a = Number(w(0) / 32n), b = Number(w(1) / 32n), n = Math.min(Number(w(b)), 500);
      id = w(a + 1); amount = 0n;
      for (let i = 1; i <= n; i++) amount += w(b + i);
    }
    return { ...base, kind: 'nft', erc1155: true, from: topicAddr(t[2]), to: topicAddr(t[3]), id: id.toString(), amount };
  }
  return null;
}

export class Detector {
  constructor({ chain, cfg, state, onAlert, log = () => {} }) { Object.assign(this, { chain, cfg, state, onAlert, log, young: new Set(), prices: new Map() }); }

  // Mint yeri OpenSea (SeaDrop) olan NFT'ler bildirilmez (SEADROP=1 açar). Tokenı da varsa yalnız token tarafı sayılır.
  async muted(e, kind) {
    if (this.cfg.seadrop || !e.nft || (e.token && kind !== 'nft')) return false;
    if (e.seadrop === undefined) {
      const r = await this.chain.call(e.nft, SEL.isSeaDrop);
      e.seadrop = r?.length === 66 && BigInt(r) === 1n;
      if (e.seadrop) this.log(`SeaDrop mint, bildirilmeyecek: ${e.name || e.nft}`);
    }
    return e.seadrop;
  }

  // true: yeni, false: eski, null: anlaşılamadı
  async isYoung(addr, block, hours = this.cfg.maxAgeHours) {
    const past = Math.max(1, block - Math.round(hours * BLOCKS_PER_HOUR));
    try {
      const code = await this.chain.rpc('eth_getCode', [addr, hex(past)]);
      return !code || code === '0x';
    } catch (e) {
      if (!(e instanceof RpcError)) throw e; // düğüm eski blokları tutmuyor: explorer'a sor
      const a = await this.chain.explore(`addresses/${addr}`);
      const tx = a?.creation_transaction_hash && await this.chain.tx(a.creation_transaction_hash);
      return tx?.blockNumber ? Number(tx.blockNumber) > past : null;
    }
  }

  async origin(addr, block) {
    if (!block) return null;
    try { return await this.chain.creation(addr, Math.max(1, block - Math.round(this.cfg.maxAgeHours * BLOCKS_PER_HOUR)), block); }
    catch (e) { if (!(e instanceof RpcError)) throw e; }
    const h = (await this.chain.explore(`addresses/${addr}`))?.creation_transaction_hash, tx = h && await this.chain.tx(h);
    return tx ? { block: Number(tx.blockNumber), tx: h, from: tx.from.toLowerCase() } : null;
  }

  // Bot görmeden önce kaç farklı cüzdana ulaşmış. Ink RPC tek seferde 1000 blok veriyor; en fazla son ~8 saate bakılır.
  async holdersBefore(addr, from, to) {
    const seen = new Set();
    for (let t = to, i = 0; t >= from && i < 30 && seen.size <= this.cfg.maxHolders; t -= 1000, i++)
      for (const l of await this.chain.logs(Math.max(from, t - 999), t, { address: [addr], topics: [[TRANSFER, SINGLE, BATCH]] })) {
        const p = parseLog(l);
        if (p) seen.add(p.to);
      }
    return seen.size;
  }

  async describe(addr, kind, block) {
    const c = this.chain;
    const [name, symbol, owner, base, mirror, born] = await Promise.all([
      c.call(addr, SEL.name), c.call(addr, SEL.symbol), c.call(addr, SEL.owner),
      kind === 'nft' ? c.call(addr, SEL.baseERC20) : null, kind === 'token' ? c.call(addr, SEL.mirrorERC721) : null,
      this.origin(addr, block),
    ]);
    return {
      name: decodeString(name), symbol: decodeString(symbol), creationTx: born?.tx ?? null, bornBlock: born?.block ?? null,
      founders: [...new Set([decodeAddr(owner), born?.from].filter(Boolean))],
      deployer: born?.from ?? null,
      partner: decodeAddr(base) ?? decodeAddr(mirror),
      holders: born && born.block < block ? await this.holdersBefore(addr, born.block, block - 1) : 0,
    };
  }

  // Token + NFT ikilisi (DN404 gibi) tek proje olarak tutulur.
  async discover(addr, kind, block, { force = false } = {}) {
    const s = this.state;
    if (s.index[addr] || (s.old[addr] && !force)) return s.entities[s.index[addr]];
    if (!force) {
      const young = await this.isYoung(addr, block);
      if (young === null) return this.log(`yaşı anlaşılamadı, atlandı: ${addr}`);
      if (!young) { s.old[addr] = block; return; }
    }
    if (kind === 'token') { // likidite ve kasa makbuzları proje değildir
      const [t0, asset] = await Promise.all([this.chain.call(addr, SEL.token0), this.chain.call(addr, SEL.asset)]);
      if (!force && (decodeAddr(t0) || decodeAddr(asset))) { s.old[addr] = block; return; }
    }
    const d = await this.describe(addr, kind, force ? 0 : block);
    const paired = d.partner && s.entities[s.index[d.partner]];
    if (paired) {
      if (!paired[kind] || paired[kind] === addr) {
        paired[kind] = addr; s.index[addr] = paired.id;
        paired.founders = [...new Set([...paired.founders, ...d.founders])];
        return paired;
      }
    }
    // Token ve NFT ayrı kontratlarsa (Siphons gibi): aynı cüzdan, aynı isim => tek proje.
    const twin = !force && d.deployer && d.name && Object.values(s.entities).find(x => !x[kind] && x.deployer === d.deployer && sameName(x.name, d.name));
    if (twin) {
      twin[kind] = addr; s.index[addr] = twin.id;
      this.log(`eşleşti: ${twin.name} token + NFT`);
      if (kind === 'nft' && !await this.checkSequel(twin, d) && twin.bigDev) await this.checkBigDev(twin, d, true); // tokenı önce, NFT'si sonra çıkmış
      if (kind === 'nft') await this.missedBuy(twin, block);
      if (twin.seadrop) await this.announce(twin, d); // NFT'si SeaDrop diye susulmuştu, tokenı çıkınca proje oldu
      return twin;
    }
    const e = {
      deployer: d.deployer, bornBlock: d.bornBlock, id: addr, nft: null, token: null, name: d.name, symbol: d.symbol, founders: d.founders, creationTx: d.creationTx,
      firstBlock: block, buyers: [], buys: 0, lastTx: null, fired: [], done: !force && d.holders > this.cfg.maxHolders,
    };
    e[kind] = addr;
    s.entities[addr] = e; s.index[addr] = addr;
    // Karşılıklı doğrulanmayan eşleşme sahte olabilir: bir kontrat başkasının tokenını "eşim" diye gösterebilir.
    const other = kind === 'nft' ? 'token' : 'nft';
    if (d.partner && !s.index[d.partner]) {
      const back = decodeAddr(await this.chain.call(d.partner, kind === 'nft' ? SEL.mirrorERC721 : SEL.baseERC20));
      if (back === addr) { e[other] = d.partner; s.index[d.partner] = addr; }
    }
    if (!force && kind === 'token' && !e.nft) {
      const nft = await this.siblingNft(d).catch(x => { if (!(x instanceof RpcError)) throw x; return null; });
      if (nft && !s.index[nft]) { e.nft = nft; s.index[nft] = addr; this.log(`eşleşti: ${e.name} token + NFT (mint başlamadan)`); }
    }
    if (!force) await (await this.muted(e) ? this.checkBigDev(e, d, true) : this.announce(e, d));
    this.log(`yeni proje: ${e.name || addr} (${kind})${e.done ? ' - zaten kalabalık' : ''}`);
    return e;
  }

  // Token çıkınca: aynı cüzdanın daha önce kurduğu aynı isimli NFT var mı? NFT'nin ilk minti beklenmez (INKTERNS gibi).
  async siblingNft(d) {
    const tx = d.name && d.creationTx && await this.chain.tx(d.creationTx), last = Number(tx?.nonce ?? 0);
    const mine = Array.from({ length: Math.min(last, 30) }, (_, i) => createdAddress(d.deployer, last - 1 - i));
    const names = await Promise.all(mine.map(a => this.chain.call(a, SEL.name)));
    for (const [i, a] of mine.entries()) {
      if (!sameName(decodeString(names[i]), d.name)) continue;
      const yes = await Promise.all(['80ac58cd', 'd9b67a26'].map(x => this.chain.call(a, '0x01ffc9a7' + x.padEnd(64, '0')))); // ERC-721 / ERC-1155
      if (yes.some(r => r?.length === 66 && BigInt(r) === 1n)) return a;
    }
    return null;
  }

  // NFT'si sonradan ortaya çıkan tokenda dev'in o ana kadarki ilk alımı (en fazla son 1 saat).
  async missedBuy(e, block) {
    if (!e.token || !e.deployer || e.done || e.fired.includes('founder')) return;
    const groups = new Map();
    for (let f = Math.max(e.firstBlock, block - BLOCKS_PER_HOUR); f < block; f += 1000)
      for (const l of await this.chain.logs(f, Math.min(block - 1, f + 999), { address: [e.token], topics: [TRANSFER, null, '0x' + e.deployer.slice(2).padStart(64, '0')] })) {
        const p = parseLog(l);
        if (p) groups.set(p.tx, { tx: p.tx, block: p.block, logs: [...(groups.get(p.tx)?.logs ?? []), p] });
      }
    for (const g of [...groups.values()].slice(0, 5)) {
      const buy = await this.evaluate(e, g);
      if (buy?.buyer === e.deployer) return this.record(e, buy);
    }
  }

  // Yalnız kontratı gerçekten kuran cüzdana bakılır; owner() herkesin adresini gösterebilir.
  async announce(e, d) {
    if (this.isAlarm(d.deployer)) return this.checkBigDev(e, d);
    const dev = this.state.watch[d.deployer];
    if (dev) await this.onAlert({ entity: structuredClone(e), buy: null, reasons: ['dev'], who: dev, wallet: d.deployer });
    else if (e.done || !await this.checkSequel(e, d)) await this.checkBigDev(e, d, e.done);
  }

  // Tutmuş bir tokenı olan ekip yeni NFT/404 kontratı kurunca, mint açılmadan bildirilir (MNTA'nın ekibi => Mantas of the Deep).
  async checkSequel(e, d) {
    const s = this.state, a = d.deployer;
    if (!a || !e.nft || e.sequel || await this.muted(e)) return false;
    const mine = Object.values(s.entities).filter(x => x.deployer === a && x.token && x !== e).map(x => x.token);
    const tokens = [...new Set([...(this.cfg.makers?.[a] ?? []), ...(s.makers[a] ?? []), ...mine])].filter(t => t !== e.token);
    if (!tokens.length || tokens.length > 5) return false; // çok token basan cüzdan ekip değildir
    let prev = null;
    for (const t of tokens) {
      const m = await this.cfg.market?.(t);
      if (m?.mcap >= (this.cfg.teamMinMcap ?? 50000) && m.liq >= 10000 && !(prev?.mcap >= m.mcap)) prev = { address: t, mcap: m.mcap, site: m.site ?? null, x: m.x ?? null };
    }
    const past = (s.launches[a] ?? []).filter(b => b > e.firstBlock - 7 * 24 * BLOCKS_PER_HOUR);
    if (!prev || past.length >= 3) return false;
    s.launches[a] = [...past, e.firstBlock];
    e.sequel = true;
    prev.symbol = decodeString(await this.chain.call(prev.address, SEL.symbol));
    await this.onAlert({ entity: structuredClone(e), buy: null, reasons: ['sequel'], wallet: a, prev });
    return true;
  }

  // Projeyi çıkaran cüzdan hazır listedeyse bildirilir. Listede değilse bütün ağlardaki (wealth.js) toplam varlığı DEV_MIN_USD doları geçmeli.
  listed(a) { return a && !this.state.unwatch[a] ? this.cfg.bigWallets?.[a] : undefined; }
  // Token çıkarması beklenen ekipler (teams.json). Alımları büyük cüzdan alımı sayılmaz, yalnız çıkardıkları bildirilir.
  team(a) { return a && !this.state.unwatch[a] ? this.cfg.teams?.[a] : undefined; }
  // Beklenen ekip ya da listedeki, varlığı 5.000 doların üstündeki cüzdan (values.json) proje çıkarırsa kırmızı alarm verilir.
  isAlarm(a) { return !!this.team(a) || !!this.listed(a) && (this.cfg.walletUsd?.[a] ?? Infinity) >= (this.cfg.alarmMinUsd ?? 5000); }
  // onlyRich: başka kurala takılan proje (OpenSea minti gibi) yalnız çıkaran zenginse (DEV_MIN_USD) ya da OpenSea'de çok takipçiliyse (DEV_MIN_FOLLOWERS) bildirilir.
  async checkBigDev(e, d, onlyRich = false) {
    const s = this.state, a = d.deployer;
    const team = this.team(a), label = team ?? this.listed(a);
    let wealth = null, fans = null;
    if (!label || onlyRich) { // listede yok: ancak zenginse ya da tanınıyorsa
      if (!a) return;
      const { devMinUsd, devMinFollowers } = this.cfg;
      [wealth, fans] = await Promise.all([devMinUsd ? this.cfg.wealth(a, d.bornBlock).catch(() => null) : null, devMinFollowers ? this.cfg.followers(a) : null]); // okunamadıysa bildirme
      if (!(wealth?.usd >= devMinUsd)) wealth = null;
      if (!(fans?.n >= devMinFollowers)) fans = null;
      if (!wealth && !fans) return;
    }
    const bal = await this.chain.balance(a, d.bornBlock);
    const past = (s.launches[a] ?? []).filter(b => b > e.firstBlock - 7 * 24 * BLOCKS_PER_HOUR);
    s.launches[a] = [...past, e.firstBlock];
    const alarm = this.isAlarm(a);
    if (past.length >= 3 && !alarm && !wealth) return; // haftada 3'ten fazla proje çıkaran seri üretici, zengin değilse
    e.bigDev = label ? 'list' : 'rich';
    await this.onAlert({ entity: structuredClone(e), buy: null, reasons: ['bigdev'], who: label, wallet: a, devBalance: bal.toString(), wealth: label ? null : wealth, fans: label ? null : fans, ...(team && { team: true }), ...(alarm && { alarm: true, worth: this.cfg.walletUsd?.[a] }) });
  }

  async process(from, to) {
    const range = [from, to];
    const [a, b] = await Promise.all([
      this.chain.logs(...range, { topics: [TRANSFER, ZERO] }),
      this.chain.logs(...range, { topics: [[SINGLE, BATCH], null, ZERO] }),
    ]);
    const fresh = new Map();
    for (const l of [...a, ...b].map(parseLog)) if (l && !fresh.has(l.address)) fresh.set(l.address, l);
    // Sırayla: aynı ikilinin iki yarısı aynı anda işlenirse iki ayrı proje açılırdı.
    for (const l of fresh.values()) await this.discover(l.address, l.kind, l.block);
    await this.prune(to);

    const watched = Object.keys(this.state.index).filter(x => {
      const e = this.state.entities[this.state.index[x]];
      return !e.done && (e.nft || e.bigDev || this.cfg.watchTokens); // kapalı olan sıradan tokenlara istek harcama
    });
    const logs = [];
    for (let i = 0; i < watched.length; i += 100)
      logs.push(...await this.chain.logs(...range, { address: watched.slice(i, i + 100), topics: [[TRANSFER, SINGLE, BATCH]] }));
    const groups = new Map();
    for (const l of logs) {
      const p = parseLog(l);
      if (!p) continue;
      const id = this.state.index[p.address], key = `${id}:${p.tx}`;
      if (!groups.has(key)) groups.set(key, { id, tx: p.tx, block: p.block, order: Number(l.transactionIndex ?? 0), logs: [] });
      groups.get(key).logs.push(p);
    }
    for (const id of this.collectGifts(groups)) await this.checkGifts(this.state.entities[id], to);
    // Ücretsiz mint yağmuru botu yavaşlatmasın: proje başına en fazla 8 işlem, kurucununkiler önce.
    const perProject = new Map();
    for (const g of groups.values()) perProject.set(g.id, [...(perProject.get(g.id) ?? []), g]);
    const picked = [...perProject.entries()].flatMap(([id, gs]) => {
      const mine = g => g.logs.some(l => this.state.entities[id].founders.includes(l.to)) ? 0 : 1;
      return gs.length <= 8 ? gs : gs.sort((x, y) => mine(x) - mine(y)).slice(0, 8);
    });
    for (const g of picked.sort((x, y) => x.block - y.block || x.order - y.order)) {
      const e = this.state.entities[g.id];
      if (e.done || await this.muted(e, g.logs.some(l => l.kind === 'token') ? 'token' : 'nft')) continue;
      const buy = await this.evaluate(e, g);
      if (buy) await this.record(e, buy);
    }
    await this.scanWallets(from, to);
    this.state.lastBlock = to;
    await this.scanGuests(from, to);
  }

  // Takip edilen kişi (state.watch) tek başına, büyük cüzdanlar (cfg.bigWallets) birkaçı birlikte alınca bildirilir.
  // Alımları başarısız çıkanlar (cfg.quiet) sayılmaz, onların yalnız çıkardığı projeler bildirilir. /takip edilen her durumda izlenir.
  // Erken girip katlayanlar (cfg.fast) FAST_MAX_MCAP altındaki projede tek başına alınca da bildirilir.
  // Hepsinde proje yeni ve piyasa değeri sınırın altında olmalı.
  async scanWallets(from, to) {
    const s = this.state, big = this.cfg.bigWallets ?? {};
    const wallets = [...new Set([...Object.keys(s.watch), ...Object.keys(big).filter(a => !s.unwatch[a] && !this.cfg.quiet?.includes(a))])];
    const logs = [];
    for (let i = 0; i < wallets.length; i += 100) {
      const w = wallets.slice(i, i + 100).map(a => '0x' + a.slice(2).padStart(64, '0'));
      logs.push(...await this.chain.logs(from, to, { topics: [TRANSFER, null, w] }),
        ...await this.chain.logs(from, to, { topics: [[SINGLE, BATCH], null, null, w] }));
    }
    const groups = new Map();
    for (const p of logs.map(parseLog)) {
      if (!p || this.cfg.payTokens[p.address] || s.skip[p.address]) continue;
      const key = `${p.to}:${p.address}`;
      if (!s.seen[key] && !groups.has(key + p.tx)) groups.set(key + p.tx, { ...p, key });
    }
    for (const g of [...groups.values()].sort((a, b) => a.block - b.block || a.kind.localeCompare(b.kind))) {
      if (s.seen[g.key] || s.skip[g.address]) continue;
      // Ucuz kontrol önce: cüzdanlara yağan eski/spam tokenlar tek istekle elenir.
      if (!this.young.has(g.address)) {
        const young = await this.isYoung(g.address, g.block, this.cfg.trackAgeHours);
        if (young === null) continue;
        if (!young) { s.skip[g.address] = g.block; continue; }
        this.young.add(g.address);
      }
      const buy = await this.walletBuy(g);
      if (!buy) continue;
      let hit = s.hits[s.alias[g.address] ?? g.address];
      if (!hit) {
        if (await this.isReceipt(g.address, g.kind)) { s.skip[g.address] = g.block; continue; }
        const tmp = new Detector({ chain: this.chain, cfg: this.cfg, state: newState() });
        const entity = structuredClone(await tmp.discover(g.address, g.kind, g.block, { force: true }));
        hit = { entity, block: g.block, wallets: [], sent: 0 };
        s.hits[g.address] = hit;
        for (const a of [entity.nft, entity.token]) if (a) s.alias[a] = g.address; // ikilinin iki yarısı tek kayıt
      }
      if (await this.muted(hit.entity, g.kind)) { s.skip[g.address] = g.block; continue; }
      for (const a of [hit.entity.nft, hit.entity.token]) if (a) s.seen[`${g.to}:${a}`] = g.block;
      if (buy.nftId !== null) Object.assign(hit.entity, { nftId: buy.nftId, erc1155: buy.erc1155 });
      if (!s.watch[g.to] && !hit.wallets.includes(g.to)) hit.wallets.push(g.to);
      const maker = s.entities[s.index[g.address]]?.deployer; // kendi projesini alan kurucu ayrıca bildiriliyor
      const person = s.watch[g.to], many = !hit.sent && (hit.wallets.some(a => isTop5(big[a]) && a !== maker) || hit.wallets.length >= this.cfg.bigMinWallets);
      const early = !s.unwatch[g.to] && !!this.cfg.fast?.includes(g.to);
      if (!person && !many && !early) continue;
      const market = await this.marketOf(hit.entity, buy);
      if (market.mcap > this.cfg.maxMcapUsd) { // uçmuş: bir daha bakma
        this.log(`piyasa değeri yüksek, bildirilmedi: ${hit.entity.name}`);
        for (const a of [g.address, hit.entity.nft, hit.entity.token]) if (a) s.skip[a] = g.block;
        continue;
      }
      const fast = early && !(market.mcap > (this.cfg.fastMaxMcap ?? 25000));
      if (!person && !many && !fast) continue;
      if (many) hit.sent = hit.wallets.length;
      await this.onAlert({
        entity: structuredClone(hit.entity), buy, market, reasons: [...(person ? ['tracked'] : []), ...(fast ? ['fast'] : []), ...(many ? ['big'] : [])],
        who: person, ...(fast && { hunter: big[g.to] ?? '' }), wallet: g.to, big: many ? hit.wallets.map(a => [a, big[a] ?? '']) : undefined,
      });
    }
    if (this.young.size > 5000) this.young.clear();
    const limit = to - this.cfg.trackAgeHours * BLOCKS_PER_HOUR;
    for (const [a, h] of Object.entries(s.hits)) if (h.block < limit) delete s.hits[a];
    for (const [k, b] of Object.entries(s.seen)) if (b < limit) delete s.seen[k];
    for (const [a, id] of Object.entries(s.alias)) if (!s.hits[id]) delete s.alias[a];
  }

  // SERCAN listesi (cfg.guests: adres => sıra no): token alımı, değeri ve yaşı ne olursa olsun, tek cüzdanla bile bildirilir.
  // Diğer kurallardan bağımsızdır: hafızası ve blok sayacı ayrı, hatası taramayı durdurmaz. Aynı cüzdan + token 24 saatte bir kez bildirilir.
  async scanGuests(from, to) {
    const s = this.state, list = this.cfg.guests ?? {}, wallets = Object.keys(list);
    if (!wallets.length) return;
    from = Math.max(s.guestBlock ? s.guestBlock + 1 : from, to - BLOCKS_PER_HOUR);
    try {
      const logs = await this.chain.logs(from, to, { topics: [TRANSFER, null, wallets.map(a => '0x' + a.slice(2).padStart(64, '0'))] });
      const groups = new Map();
      for (const p of logs.map(parseLog)) if (p?.kind === 'token' && p.amount > 0n && !this.cfg.payTokens[p.address]) groups.set(`${p.to}:${p.address}:${p.tx}`, p);
      for (const g of [...groups.values()].sort((a, b) => a.block - b.block)) {
        const key = `${g.to}:${g.address}`;
        if (g.block < s.guests[key] + 24 * BLOCKS_PER_HOUR) continue;
        const buy = await this.guestBuy(g);
        if (!buy || await this.isReceipt(g.address, 'token')) continue;
        const entity = await new Detector({ chain: this.chain, cfg: this.cfg, state: newState() }).discover(g.address, 'token', g.block, { force: true });
        const market = await this.marketOf(entity, buy);
        if (!buy.paid) { // aracıyla alım: ödenen tutar yerine gelen tokenın değeri
          const dec = await this.chain.call(g.address, SEL.decimals);
          if (market.price > 0 && dec?.length === 66) buy.worth = Number(buy.tokenAmount) / 10 ** Number(BigInt(dec)) * market.price;
          if (buy.worth < 5) continue; // yem olarak gönderilen kırıntı
        }
        s.guests[key] = g.block;
        await this.onAlert({ entity, buy, market, reasons: ['guest'], wallet: g.to, guest: list[g.to] });
      }
      s.guestBlock = to;
    } catch (e) { this.log('SERCAN taraması tekrar denenecek:', e.message); }
    for (const [k, b] of Object.entries(s.guests)) if (b < to - 24 * BLOCKS_PER_HOUR) delete s.guests[k];
  }

  // Parayı cüzdan ödediyse bilinen alım. Aracı ödediyse (akıllı cüzdan, uygulama) aynı işlemde havuz takası aranır; toplu dağıtım alım değildir.
  async guestBuy(g) {
    const own = await this.walletBuy(g);
    if (own) return own;
    const logs = (await this.chain.receipt(g.tx))?.logs ?? [], all = logs.map(parseLog).filter(Boolean), moves = all.filter(l => l.address === g.address);
    // Tokenını satıp karşılığında HKT gibi bir ara para alan, alım yapmış sayılmaz.
    if (this.cfg.quoteTokens?.includes(g.address) && all.some(l => l.kind === 'token' && l.from === g.to && !this.cfg.payTokens[l.address])) return null;
    if (moves.length > 40 || moves.some(l => l.from === g.to) || !logs.some(l => SWAPS.includes(l.topics[0]))) return null;
    return { tokenAmount: moves.filter(l => l.to === g.to).reduce((x, l) => x + l.amount, 0n).toString(), tx: g.tx, block: g.block, buyer: g.to, nftCount: 0, nftId: null, erc1155: false };
  }

  // Piyasa değeri: önce DexScreener, yoksa alımın kendi fiyatından hesap.
  async marketOf(e, buy) {
    const m = (e.token && await this.cfg.market?.(e.token)) || {};
    if (m.mcap || !e.token || !buy.tokenAmount) return m;
    const supply = await this.chain.call(e.token, SEL.totalSupply).catch(() => null);
    if (!buy.paid) return m;
    const usd = buy.paidUsd ? buy.paidUsd : buy.paidWith === 'ETH' || buy.paidWith === 'WETH' ? Number(buy.paid) / 1e18 * (await this.cfg.ethUsd?.() ?? 0) : Number(buy.paid) / 1e6;
    if (supply && supply.length === 66 && usd) m.mcap = usd * Number(BigInt(supply)) / Number(buy.tokenAmount);
    return m;
  }

  // Likidite, kasa ve borç protokolü makbuzları alım değildir.
  async isReceipt(addr, kind) {
    const sels = kind === 'nft' ? [SEL.factory, SEL.poolManager] : [SEL.token0, SEL.asset, SEL.underlying];
    return (await Promise.all(sels.map(x => this.chain.call(addr, x)))).some(decodeAddr);
  }

  async walletBuy(g) {
    const [tx, rc] = await Promise.all([this.chain.tx(g.tx), this.chain.receipt(g.tx)]);
    const moves = (rc?.logs ?? []).map(parseLog).filter(Boolean), out = moves.filter(l => l.from === g.to && l.amount > 0n);
    if (!tx?.to || out.some(l => l.address === g.address)) return null;
    const own = tx.from.toLowerCase() === g.to ? BigInt(tx.value) : 0n;
    let pay = out.find(l => l.kind === 'token' && this.cfg.payTokens[l.address]), payer = g.to;
    if (own < this.cfg.minPaymentWei && !pay && (this.cfg.fast?.includes(g.to) || this.cfg.relay?.includes(g.to))) {
      const r = this.relayed(g, moves);
      if (r) { pay = r; payer = r.from; }
    }
    const app = own < this.cfg.minPaymentWei && !pay && moves.some(l => l.kind === 'nft' && l.to === g.to)
      ? await this.altPayment(g.to, moves, [g.address]) : null;
    if (own < this.cfg.minPaymentWei && !pay && !app) return null; // hediye, airdrop veya spam
    const paidWith = app ? app.symbol : own >= this.cfg.minPaymentWei ? 'ETH' : this.cfg.payTokens[pay.address];
    const wei = app ? app.amount : paidWith === 'ETH' ? own : moves.filter(l => l.from === payer && l.address === pay.address).reduce((x, l) => x + l.amount, 0n);
    const nfts = moves.filter(l => l.kind === 'nft' && l.address === g.address && l.to === g.to);
    const tokens = moves.filter(l => l.kind === 'token' && l.address === g.address && l.to === g.to);
    return {
      tokenAmount: tokens.reduce((x, l) => x + l.amount, 0n).toString().replace(/^0$/, ''),
      ...(app?.usd && { paidDec: app.dec, paidUsd: app.usd, via: app.via }),
      tx: g.tx, block: g.block, buyer: g.to, paid: wei.toString(), paidWith,
      nftCount: Number(nfts.reduce((x, l) => x + l.amount, 0n)), nftId: nfts[0]?.id ?? null, erc1155: !!nfts[0]?.erc1155,
    };
  }

  // Bazı cüzdanlar aracı kontratla alır: parayı aracı öder, token cüzdana aracıdan gelir. Küçük tutarlar yem olabilir, sayılmaz.
  relayed(g, moves) {
    const via = moves.find(l => l.kind === 'token' && l.address === g.address && l.to === g.to && this.cfg.routers?.includes(l.from))?.from;
    const pay = via && moves.find(l => l.kind === 'token' && l.from === via && this.cfg.payTokens[l.address]);
    if (!pay) return null;
    const sum = moves.filter(l => l.from === via && l.address === pay.address).reduce((x, l) => x + l.amount, 0n);
    return sum >= (this.cfg.payTokens[pay.address] === 'WETH' ? 5n * 10n ** 15n : 20n * 10n ** 6n) ? pay : null;
  }

  // Bazı projeler kendi tokenıyla mintlenir (Mantas: 50.000 MNTA). Ödenen token gerçekten alınıp satılıyorsa ödeme sayılır.
  async altPayment(buyer, moves, own) {
    const sent = new Map();
    for (const l of moves) if (l?.kind === 'token' && l.from === buyer && l.amount > 0n && !own.includes(l.address)) sent.set(l.address, (sent.get(l.address) ?? 0n) + l.amount);
    let best = null;
    for (const [a, amount] of [...sent].slice(0, 4)) {
      const t = await this.payable(a), usd = t && Number(amount) / 10 ** t.dec * t.price;
      // Küçük tokenla yapılan mintler ilgi görmemiş sayılır.
      if (!(usd >= 1) || !(t.mcap >= (this.cfg.teamMinMcap ?? 50000)) || best?.usd >= usd) continue;
      const burned = moves.filter(l => l?.address === a && (l.to === ZERO_ADDR || l.to === DEAD)).reduce((x, l) => x + l.amount, 0n);
      best = { amount, symbol: t.symbol, dec: t.dec, usd, via: { address: a, mcap: t.mcap, site: t.site, x: t.x, burn: Math.min(100, Number(burned * 100n / amount)) } };
    }
    return best;
  }

  // Havuzunda en az 10.000 dolar olan token. Sonuç 10 dakika, olumsuzsa 1 dakika saklanır.
  async payable(a) {
    const c = this.prices.get(a);
    if (c && Date.now() - c.at < (c.v ? 6e5 : 6e4)) return c.v;
    const m = await this.cfg.market?.(a);
    let v = null;
    if (m?.liq >= 10000 && m.price > 0) {
      const [dec, symbol] = await Promise.all([this.chain.call(a, SEL.decimals), this.chain.call(a, SEL.symbol)]);
      if (dec?.length === 66 && BigInt(dec) <= 36n) v = { price: m.price, mcap: m.mcap ?? 0, site: m.site ?? null, x: m.x ?? null, dec: Number(BigInt(dec)), symbol: decodeString(symbol).slice(0, 12) || 'token' };
    }
    if (this.prices.size > 2000) this.prices.clear();
    this.prices.set(a, { at: Date.now(), v });
    return v;
  }

  // Token + NFT projede, token hareketi olmayan işlemle cüzdanlara basılan NFT'ler (Siphons gibi sonradan dağıtım).
  collectGifts(groups) {
    const ids = new Set();
    for (const g of groups.values()) {
      const e = this.state.entities[g.id];
      if (!e.nft || !e.token || e.fired.includes('gift') || e.fired.includes('buyers') || g.logs.some(l => l.kind === 'token')) continue;
      for (const l of g.logs) if (l.from === ZERO_ADDR && !e.founders.includes(l.to)) {
        e.gifts ??= {};
        if (!e.gifts[l.to] && Object.keys(e.gifts).length < 60) { e.gifts[l.to] = { tx: g.tx, block: g.block, id: l.id, erc1155: !!l.erc1155 }; ids.add(e.id); }
      }
    }
    return ids;
  }

  // NFT'si gelenlerden kaçı daha önce projenin tokenını parayla almış? 3 kişiyse bu airdrop değil, gerçek proje.
  async checkGifts(e, now) {
    const all = Object.entries(e.gifts), need = this.cfg.giftMinWallets ?? 3;
    if (all.length < Math.max(need, e.giftNext ?? 0)) return;
    e.giftNext = all.length + 3; // tutmazsa her yeni 3 kişide bir yeniden bak
    const wallets = all.slice(-20), firstBuy = {};
    const start = Math.max(e.bornBlock ?? e.firstBlock, now - 30000);
    for (let f = start; f <= now; f += 1000)
      for (const l of await this.chain.logs(f, Math.min(now, f + 999), { address: [e.token], topics: [TRANSFER, null, wallets.map(([a]) => '0x' + a.slice(2).padStart(64, '0'))] })) {
        const p = parseLog(l);
        if (p && p.block <= e.gifts[p.to]?.block) (firstBuy[p.to] ??= []).push(p.tx);
      }
    const ok = [];
    for (const [a, gift] of wallets) {
      if (!firstBuy[a] || (await this.chain.tx(gift.tx))?.from.toLowerCase() === a) continue;
      for (const h of firstBuy[a].slice(0, 3)) if (await this.paidFor(a, h, e.token)) { ok.push(a); break; }
    }
    if (ok.length < need) return;
    const last = e.gifts[ok.at(-1)], big = this.cfg.bigWallets ?? {}, s = this.state;
    e.fired.push('gift');
    Object.assign(e, { nftId: last.id, erc1155: last.erc1155, lastTx: last.tx });
    delete e.gifts;
    await this.onAlert({ entity: structuredClone(e), buy: null, reasons: ['gift'], gifted: ok.length,
      big: ok.filter(a => s.watch[a] || (big[a] && !s.unwatch[a])).map(a => [a, s.watch[a] ?? big[a]]) });
  }

  // Cüzdan bu işlemde ETH ya da başka bir token (ör. HKT) vererek mi almış?
  async paidFor(a, hash, token) {
    const tx = await this.chain.tx(hash);
    if (tx?.from.toLowerCase() === a && BigInt(tx.value) >= this.cfg.minPaymentWei) return true;
    const moves = ((await this.chain.receipt(hash))?.logs ?? []).map(parseLog);
    return moves.some(l => l?.kind === 'token' && l.from === a && l.address !== token && l.amount > 0n);
  }

  // Projeyi çıkaran işlemde dev'e giden token çoğu zaman bedava ilk arzdır. Aynı işlemde havuzdan ETH ile de aldıysa ödediği wei, almadıysa null.
  async launchBuy(e, g, tx) {
    const dev = tx.from.toLowerCase(), got = g.logs.filter(l => l.kind === 'token' && l.address === e.token && l.to === dev && l.from !== ZERO_ADDR).reduce((s, l) => s + l.amount, 0n);
    if (!e.nft || !got) return null; // düz tokenda çıkarma bildirimi yeterli
    for (const l of (await this.chain.receipt(g.tx))?.logs ?? []) {
      if (l.address.toLowerCase() !== V4_MANAGER || l.topics[0] !== V4_SWAP) continue;
      const [eth, amount] = [0, 1].map(i => BigInt.asIntN(128, BigInt('0x' + l.data.slice(2 + i * 64, 66 + i * 64)))); // ETH her zaman ilk sıradadır
      if (eth < 0n && -eth <= BigInt(tx.value) && amount * 100n >= got * 95n && amount * 100n <= got * 115n) return -eth;
    }
    return null;
  }

  async evaluate(e, g) {
    const tx = await this.chain.tx(g.tx);
    if (!tx?.to) return null;
    const launch = tx.hash === e.creationTx ? await this.launchBuy(e, g, tx) : null;
    if (tx.hash === e.creationTx && launch === null) return null;
    const buyer = tx.from.toLowerCase();
    if (g.logs.some(l => l.from === buyer)) return null; // satış, transfer veya likidite ekleme
    const got = g.logs.filter(l => l.to === buyer || (l.kind === 'nft' && l.from === ZERO_ADDR));
    if (!got.length) return null;
    let wei = launch ?? BigInt(tx.value), paidWith = 'ETH', alt = null;
    if (wei === 0n) {
      const rc = await this.chain.receipt(g.tx);
      for (const l of rc?.logs ?? []) {
        const p = parseLog(l), pay = p?.kind === 'token' && this.cfg.payTokens[p.address];
        if (pay && p.from === buyer && p.amount > 0n) { wei += p.amount; paidWith = pay; }
      }
      if (wei === 0n) {
        alt = await this.altPayment(buyer, (rc?.logs ?? []).map(parseLog), [e.nft, e.token]);
        if (!alt) return null;
        [wei, paidWith] = [alt.amount, alt.symbol];
      }
    }
    if (paidWith === 'ETH' && wei < this.cfg.minPaymentWei) return null;
    const nfts = got.filter(l => l.kind === 'nft');
    return {
      tokenAmount: got.filter(l => l.kind === 'token').reduce((s, l) => s + l.amount, 0n).toString().replace(/^0$/, ''),
      tx: g.tx, block: g.block, buyer, to: tx.to.toLowerCase(), selector: (tx.input ?? '0x').slice(0, 10),
      ...(alt && { paidDec: alt.dec, paidUsd: alt.usd, via: alt.via }),
      ...(launch !== null && { launch: true }), paid: wei.toString(), paidWith, nftCount: Number(nfts.reduce((s, l) => s + l.amount, 0n)),
      nftId: nfts[0]?.id ?? null, erc1155: !!nfts[0]?.erc1155,
    };
  }

  async record(e, buy) {
    e.buys++; e.lastTx = buy.tx;
    if (buy.nftId !== null) { e.nftId = buy.nftId; e.erc1155 = buy.erc1155; }
    if (!e.buyers.includes(buy.buyer)) e.buyers.push(buy.buyer);
    const plain = !e.nft && !this.cfg.watchTokens;
    if (plain && !(e.bigDev && buy.buyer === e.deployer && (e.bigDev === 'rich' || this.listed(e.deployer) || this.team(e.deployer)))) return; // balinanın düz tokenında yalnız kendi alımı önemli

    const reasons = [];
    if (e.founders.includes(buy.buyer)) reasons.push('founder');
    if (plain) {
      if (e.fired.includes('founder')) return;
      const market = await this.marketOf(e, buy);
      if (market.mcap > this.cfg.maxMcapUsd) return;
      e.fired.push('founder');
      await this.onAlert({ entity: structuredClone(e), buy, market, reasons });
      return;
    }
    if (e.buyers.length >= (e.nft ? this.cfg.nftMinBuyers : this.cfg.tokenMinBuyers)) reasons.push('buyers');
    const news = reasons.filter(r => !e.fired.includes(r));
    if (news.length) {
      e.fired.push(...news);
      await this.onAlert({ entity: structuredClone(e), buy, reasons: news });
    }
    if ((e.fired.includes('founder') && e.fired.includes('buyers')) || e.buyers.length >= this.cfg.maxEarlyBuyers) e.done = true;
  }

  async prune(block) {
    const s = this.state, limit = block - this.cfg.maxAgeHours * BLOCKS_PER_HOUR;
    let n = 0;
    for (const e of Object.values(s.entities)) if (e.firstBlock < limit) {
      if (e.token && e.deployer) { // tutmuşsa kimin çıkardığı hatırlanır
        if (++n > 20) break; // gerisi sonraki turda
        if (await this.payable(e.token)) s.makers[e.deployer] = [...new Set([...(s.makers[e.deployer] ?? []), e.token])];
      }
      delete s.entities[e.id];
      for (const a of [e.nft, e.token]) if (a) { delete s.index[a]; s.old[a] = block; }
    }
  }
}
