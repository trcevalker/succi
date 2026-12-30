// Bir cüzdanın yaklaşık varlığı: Ink'te ETH + bilinen, gerçekten alınıp satılan tokenlar; Ethereum, Base ve Robinhood'da ETH + dolar tokenları;
// BNB, Avalanche ve HyperEVM'de yalnız ağın kendi parası.
// Rastgele tokenlar sayılmaz: adı USDC olan sahteler var, o yüzden adresler tek tek yazılı.
import { multiBalance } from './trust.js';
import { Chain } from './chain.js';

const ASSETS = { // adres: [ondalık, sabit dolar fiyatı]. Fiyatı olmayanlar DexScreener'dan okunur; 'eth' ETH fiyatıdır.
  '0x4200000000000000000000000000000000000006': [18, 'eth'], '0x2d270e6886d130d724215a266106e6832161eaed': [6, 1], '0x0200c29006150606b650577bbe7b6248f58470c1': [6, 1],
  '0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98': [8], '0xfe858a0dd13db45cc11e89902b44e139865e2012': [18], '0xc7d264d906b488ef6660005af5450c979f58006c': [18],
  '0xcf010ba185fd6ee6027b141e2c32614d673f8258': [18], '0x33fff28d963ecd1af7bfcffd271b688a137d46b8': [18], '0x1d6a5f9e7f00f89b764262a776fcf27159a6a0cc': [18],
  '0x0606fc632ee812ba970af72f8489baaa443c4b98': [18], '0xd95b9a5fa7c2708fd4fe0e07e59bde1ef35b194a': [18], '0xecfef29306bfc7b8d4ce714a289a54f251e06338': [18],
  '0xc22727c038dae1f8c65ee381a25450e14cba30c3': [18], '0x7c7cc003795b3149052f2ceb3d0ff61309b3efd7': [18],
};
export const ASSET_LIST = Object.entries(ASSETS);

export const NETWORKS = {
  Ethereum: { id: 1, rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], assets: {
    '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': [18, 'eth'], '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': [6, 1], '0xdac17f958d2ee523a2206206994597c13d831ec7': [6, 1], // WETH USDC USDT
    '0x6b175474e89094c44da98b954eedeac495271d0f': [18, 1], '0xdc035d45d973e3ec169d2276ddab16f1e407384f': [18, 1], '0x4c9edd5852cd905f086c759e8383e09bff1e68b3': [18, 1], // DAI USDS USDe
    '0xe343167631d89b6ffc58b88d6b7fb0228795491d': [6, 1], '0x6c3ea9036406852006290770bedfcaba0e23a0e8': [6, 1] } }, // USDG PYUSD
  Base: { id: 8453, rpcUrls: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'], assets: {
    '0x4200000000000000000000000000000000000006': [18, 'eth'], '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': [6, 1], '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2': [6, 1], // WETH USDC USDT
    '0x50c5725949a6f0c72e6c4a641f24049a917db0cb': [18, 1], '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca': [6, 1] } }, // DAI USDbC
  Robinhood: { id: 4663, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], assets: {
    '0x0bd7d308f8e1639fab988df18a8011f41eacad73': [18, 'eth'], '0x5fc5360d0400a0fd4f2af552add042d716f1d168': [6, 1] } }, // WETH USDG
  // coin: ağın parası ETH değilse fiyatının okunacağı [DexScreener ağı, token]
  BNB: { id: 56, rpcUrls: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'], coin: ['bsc', '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'] },
  Avalanche: { id: 43114, rpcUrls: ['https://api.avax.network/ext/bc/C/rpc', 'https://avalanche-c-chain-rpc.publicnode.com'], coin: ['avalanche', '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7'] },
  HyperEVM: { id: 999, rpcUrls: ['https://rpc.hyperliquid.xyz/evm'], coin: ['hyperevm', '0x5555555555555555555555555555555555555555'] },
};
const networks = Object.entries(NETWORKS).map(([name, n]) => ({ name, chain: new Chain({ rpcUrls: n.rpcUrls, explorer: '' }), coin: n.coin, assets: Object.entries(n.assets ?? {}) }));
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('zaman aşımı')), ms); })]).finally(() => clearTimeout(t)); };

// Cevap: { usd: toplam, by: { Ink: 1200, Ethereum: 50000 }, missing: ['Base'] }
export function wealthReader({ chain, market, ethUsd, coinPrice, now = Date.now, others = networks, log = () => {}, waitMs = 12000 }) {
  const price = new Map(), seen = new Map();
  const cached = async (map, key, ms, make) => {
    const c = map.get(key);
    if (c && now() - c.at < ms) return c.v;
    const v = await make();
    if (map.size > 2000) map.clear();
    map.set(key, { at: now(), v });
    return v;
  };
  const coinUsd = async ([where, t]) => {
    const p = await cached(price, `${where}:${t}`, 6e5, async () => (await coinPrice(where, t)) || null);
    if (!p) { price.delete(`${where}:${t}`); throw new Error('fiyat yok'); }
    return p;
  };
  const read = async (net, assets, a, at, coin) => {
    const [wei, bal, eth, own] = await Promise.all([net.balance(a, at), multiBalance(net, assets.map(([t]) => [t, a]), at), ethUsd(), coin && coinUsd(coin)]);
    let usd = Number(wei) / 1e18 * (own ?? (eth || 0));
    for (const [i, [t, [dec, fixed]]] of assets.entries()) {
      if (!bal[i]) continue;
      const p = fixed === 'eth' ? eth : fixed ?? await cached(price, t, 6e5, async () => (await market(t))?.price);
      usd += Number(bal[i]) / 10 ** dec * (p || 0);
    }
    return usd;
  };
  // block verilirse Ink'te o bloktan hemen önceki bakiye okunur: proje çıkarırken harcadığı da sayılır. Diğer ağlarda güncel bakiye.
  return async (a, block) => {
    const key = `${a}@${block ?? ''}`, hit = seen.get(key);
    if (hit && now() - hit.at < 36e5) return hit.v;
    const by = {}, missing = [];
    await Promise.all([
      read(chain, ASSET_LIST, a, block ? block - 1 : undefined).then(v => { by.Ink = v; }),
      // Bir ağ cevap vermezse kalanlarla devam edilir.
      ...others.map(n => within(read(n.chain, n.assets, a, undefined, n.coin), waitMs).then(v => { by[n.name] = v; }, e => { missing.push(n.name); log(`${n.name} bakiyesi okunamadı:`, e.message); })),
    ]);
    const v = { usd: Object.values(by).reduce((x, y) => x + y, 0), by, missing };
    if (seen.size > 2000) seen.clear();
    if (!missing.length) seen.set(key, { at: now(), v });
    return v;
  };
}
