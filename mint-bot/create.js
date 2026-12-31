// Bir cüzdanın n'inci işleminde kurduğu kontratın adresi: keccak256(rlp([cüzdan, nonce])) son 20 bayt.
const MASK = (1n << 64n) - 1n, rot = (x, n) => n ? ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK : x;
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an,
  0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];

export function keccak(bytes) { // yalnız 136 bayttan kısa veri için
  const block = Buffer.alloc(136); block.set(bytes); block[bytes.length] ^= 1; block[135] ^= 0x80;
  let a = Array.from({ length: 25 }, (_, i) => i < 17 ? block.readBigUInt64LE(i * 8) : 0n);
  for (const rc of RC) {
    const c = [0, 1, 2, 3, 4].map(x => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
    a = a.map((v, i) => v ^ c[(i + 4) % 5] ^ rot(c[(i + 1) % 5], 1));
    const b = Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rot(a[x + 5 * y], ROT[x + 5 * y]);
    a = b.map((v, i) => { const y = i - i % 5; return v ^ (~b[y + (i + 1) % 5] & MASK & b[y + (i + 2) % 5]); });
    a[0] ^= rc;
  }
  const out = Buffer.alloc(32); for (let i = 0; i < 4; i++) out.writeBigUInt64LE(a[i], i * 8);
  return out.toString('hex');
}

export function createdAddress(from, nonce) {
  const h = nonce.toString(16), n = nonce === 0 ? Buffer.from([0x80]) : nonce < 0x80 ? Buffer.from([nonce]) : (b => Buffer.concat([Buffer.from([0x80 + b.length]), b]))(Buffer.from(h.padStart(h.length + h.length % 2, '0'), 'hex'));
  const body = Buffer.concat([Buffer.from([0x94]), Buffer.from(from.slice(2), 'hex'), n]);
  return '0x' + keccak(Buffer.concat([Buffer.from([0xc0 + body.length]), body])).slice(24);
}
