// Bir cüzdanın Ink'teki yaklaşık varlığı: ETH + bilinen, gerçekten alınıp satılan tokenlar. Rastgele tokenlar sayılmaz.
import { multiBalance } from './trust.js';

const ASSETS = { // adres: [ondalık, sabit dolar fiyatı]. Fiyatı olmayanlar DexScreener'dan okunur; 'eth' ETH fiyatıdır.
  '0x4200000000000000000000000000000000000006': [18, 'eth'], '0x2d270e6886d130d724215a266106e6832161eaed': [6, 1], '0x0200c29006150606b650577bbe7b6248f58470c1': [6, 1],
  '0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98': [8], '0xfe858a0dd13db45cc11e89902b44e139865e2012': [18], '0xc7d264d906b488ef6660005af5450c979f58006c': [18],
  '0xcf010ba185fd6ee6027b141e2c32614d673f8258': [18], '0x33fff28d963ecd1af7bfcffd271b688a137d46b8': [18], '0x1d6a5f9e7f00f89b764262a776fcf27159a6a0cc': [18],
  '0x0606fc632ee812ba970af72f8489baaa443c4b98': [18], '0xd95b9a5fa7c2708fd4fe0e07e59bde1ef35b194a': [18], '0xecfef29306bfc7b8d4ce714a289a54f251e06338': [18],
  '0xc22727c038dae1f8c65ee381a25450e14cba30c3': [18], '0x7c7cc003795b3149052f2ceb3d0ff61309b3efd7': [18],
};
export const ASSET_LIST = Object.entries(ASSETS);

export function wealthReader({ chain, market, ethUsd, now = Date.now }) {
  const price = new Map(), seen = new Map();
  const cached = async (map, key, ms, make) => {
    const c = map.get(key);
    if (c && now() - c.at < ms) return c.v;
    const v = await make();
    if (map.size > 2000) map.clear();
    map.set(key, { at: now(), v });
    return v;
  };
  // block verilirse o bloktan hemen önceki bakiye okunur: proje çıkarırken harcadığı da sayılır.
  return (a, block) => cached(seen, `${a}@${block ?? ''}`, 36e5, async () => {
    const at = block ? block - 1 : undefined;
    const [wei, bal, eth] = await Promise.all([chain.balance(a, at), multiBalance(chain, ASSET_LIST.map(([t]) => [t, a]), at), ethUsd()]);
    let usd = Number(wei) / 1e18 * (eth || 0);
    for (const [i, [t, [dec, fixed]]] of ASSET_LIST.entries()) {
      if (!bal[i]) continue;
      const p = fixed === 'eth' ? eth : fixed ?? await cached(price, t, 6e5, async () => (await market(t))?.price);
      usd += Number(bal[i]) / 10 ** dec * (p || 0);
    }
    return usd;
  });
}
