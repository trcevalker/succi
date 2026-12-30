// Ink ağına (JSON-RPC) ve Blockscout explorer'a erişim.
export const ZERO = '0x' + '0'.repeat(64);
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const SINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
export const BATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
export const SEL = {
  decimals: '0x313ce567',
  name: '0x06fdde03', symbol: '0x95d89b41', owner: '0x8da5cb5b', token0: '0x0dfe1681', asset: '0x38d52e0f',
  underlying: '0xb16a19de', factory: '0xc45a0155', poolManager: '0xdc4c90d3', totalSupply: '0x18160ddd',
  baseERC20: '0x97e5311c', mirrorERC721: '0x4ef41efc', tokenURI: '0xc87b56dd', uri: '0x0e89341c', contractURI: '0xe8a3d485',
  isSeaDrop: '0x01ffc9a71890fe8e' + '0'.repeat(56), // supportsInterface(INonFungibleSeaDropToken)
};
export const hex = n => '0x' + n.toString(16);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const topicAddr = t => '0x' + t.slice(26).toLowerCase();

export function decodeAddr(r) {
  if (!r || r.length !== 66 || !r.startsWith('0x' + '0'.repeat(24))) return null;
  const a = '0x' + r.slice(26).toLowerCase();
  return /^0x0{40}$/.test(a) ? null : a;
}

export function decodeString(r) {
  if (!r || r === '0x') return '';
  const b = Buffer.from(r.slice(2), 'hex');
  if (b.length === 32) return b.toString('utf8').replace(/\0+$/, '');
  if (b.length < 64) return '';
  const off = Number(BigInt('0x' + b.subarray(0, 32).toString('hex')));
  if (off + 32 > b.length) return '';
  const len = Number(BigInt('0x' + b.subarray(off, off + 32).toString('hex')));
  return b.subarray(off + 32, Math.min(off + 32 + len, b.length)).toString('utf8');
}

export class RpcError extends Error {}

export class Chain {
  constructor({ rpcUrls, explorer, fetchFn = fetch }) {
    Object.assign(this, { rpcUrls, explorer, fetchFn, idx: 0, id: 0, next: 0, cache: new Map() });
  }

  // Ücretsiz RPC sınırına takılmamak için istekler aralıklı gider.
  async slot() {
    const at = Math.max(Date.now(), this.next);
    this.next = at + 70;
    if (at > Date.now()) await sleep(at - Date.now());
  }

  // RpcError = düğüm cevap verdi ama reddetti. Ağ hataları sıradaki RPC ile tekrar denenir.
  async rpc(method, params) {
    let last;
    for (let i = 0; i < 6; i++) {
      await this.slot();
      try {
        const res = await this.fetchFn(this.rpcUrls[this.idx % this.rpcUrls.length], {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
          signal: AbortSignal.timeout(20000),
        });
        const j = await res.json().catch(() => null);
        if (j?.error && res.status !== 429 && j.error.code !== -32005) throw new RpcError(`${method}: ${j.error.message}`);
        if (res.status === 429) this.next = Math.max(this.next, Date.now() + 1500 * 2 ** i);
        if (!res.ok || !j || j.error) throw new Error(`${method}: HTTP ${res.status}`);
        return j.result;
      } catch (e) {
        if (e instanceof RpcError) throw e;
        last = e;
        this.idx++;
        await sleep(400 * 2 ** i);
      }
    }
    throw last;
  }

  async head() { return Number(await this.rpc('eth_blockNumber', [])); }
  tx(hash) { return this.once('eth_getTransactionByHash', hash); }
  receipt(hash) { return this.once('eth_getTransactionReceipt', hash); }

  // Aynı işlem (ör. yüzlerce cüzdana tek seferde dağıtım) tekrar tekrar sorulmasın.
  once(method, hash) {
    const key = method + hash;
    if (!this.cache.has(key)) {
      if (this.cache.size > 500) this.cache.clear();
      const p = this.rpc(method, [hash]);
      this.cache.set(key, p);
      p.then(r => { if (!r) this.cache.delete(key); }, () => this.cache.delete(key));
    }
    return this.cache.get(key);
  }
  async balance(a, block) {
    if (block) try { return BigInt(await this.rpc('eth_getBalance', [a, hex(block)])); }
    catch (e) { if (!(e instanceof RpcError)) throw e; } // eski blok yoksa güncel bakiye
    return BigInt(await this.rpc('eth_getBalance', [a, 'latest']));
  }

  // Kontratın kurulduğu blok ve onu kuran işlem. lo bloğunda kontrat henüz yok, hi bloğunda var olmalı.
  async creation(addr, lo, hi) {
    // Çoğu kontrat az önce kurulmuştur: önce yakın geçmişe bak, sonra aralığı daralt.
    for (let step = 1; hi - step > lo; step *= 8) {
      const code = await this.rpc('eth_getCode', [addr, hex(hi - step)]);
      if (!code || code === '0x') { lo = hi - step; break; }
      hi -= step;
    }
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2), code = await this.rpc('eth_getCode', [addr, hex(mid)]);
      if (code && code !== '0x') hi = mid; else lo = mid;
    }
    const rs = await this.rpc('eth_getBlockReceipts', [hex(hi)]) ?? [];
    const r = rs.find(r => r.contractAddress?.toLowerCase() === addr) ?? rs.find(r => r.logs.some(l => l.address.toLowerCase() === addr));
    return { block: hi, tx: r?.transactionHash ?? null, from: r?.from.toLowerCase() ?? null };
  }

  // Kontratta bu fonksiyon yoksa null döner.
  async call(to, data, block) {
    try { return await this.rpc('eth_call', [{ to, data }, block ? hex(block) : 'latest']); }
    catch (e) { if (e instanceof RpcError) return null; throw e; }
  }

  // Düğüm aralığı çok büyük bulursa ikiye böler.
  async logs(from, to, filter) {
    try { return await this.rpc('eth_getLogs', [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }]); }
    catch (e) {
      if (!(e instanceof RpcError) || from >= to) throw e;
      const mid = Math.floor((from + to) / 2);
      return [...await this.logs(from, mid, filter), ...await this.logs(mid + 1, to, filter)];
    }
  }

  async explore(path) {
    try {
      const r = await this.fetchFn(`${this.explorer}/api/v2/${path}`, { signal: AbortSignal.timeout(12000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
}
