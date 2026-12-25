// Pure mint helpers: candidate functions, ABI-encoding for the argument types
// we support, revert decoding and fee math. No network calls live here, so the
// whole module is testable under Node.

export const MINT_CANDIDATES = [
  {
    id: 'mint-uint',
    sig: 'mint(uint256)',
    label: 'mint(adet)',
    selector: '0xa0712d68',
    types: ['uint256'],
    build: (qty) => [qty],
    popular: true,
  },
  {
    id: 'mint-none',
    sig: 'mint()',
    label: 'mint()',
    selector: '0x1249c58b',
    types: [],
    build: () => [],
    single: true,
    popular: true,
  },
  {
    id: 'mint-to',
    sig: 'mint(address,uint256)',
    label: 'mint(adres, adet)',
    selector: '0x40c10f19',
    types: ['address', 'uint256'],
    build: (qty, address) => [address, qty],
  },
  {
    id: 'public-mint',
    sig: 'publicMint(uint256)',
    label: 'publicMint(adet)',
    selector: '0x2db11544',
    types: ['uint256'],
    build: (qty) => [qty],
  },
  {
    id: 'mint-public',
    sig: 'mintPublic(uint256)',
    label: 'mintPublic(adet)',
    selector: '0xefd0cbf9',
    types: ['uint256'],
    build: (qty) => [qty],
  },
  {
    id: 'free-mint-uint',
    sig: 'freeMint(uint256)',
    label: 'freeMint(adet)',
    selector: '0x7c928fe9',
    types: ['uint256'],
    build: (qty) => [qty],
  },
  {
    id: 'free-mint-none',
    sig: 'freeMint()',
    label: 'freeMint()',
    selector: '0x5b70ea9f',
    types: [],
    build: () => [],
    single: true,
  },
  {
    id: 'claim-uint',
    sig: 'claim(uint256)',
    label: 'claim(adet)',
    selector: '0x379607f5',
    types: ['uint256'],
    build: (qty) => [qty],
  },
  {
    id: 'claim-none',
    sig: 'claim()',
    label: 'claim()',
    selector: '0x4e71d92d',
    types: [],
    build: () => [],
    single: true,
  },
  {
    id: 'mint-free-bool',
    sig: 'mintFree(uint256,bool)',
    label: 'mintFree(adet, false)',
    selector: '0x36618eff',
    types: ['uint256', 'bool'],
    build: (qty) => [qty, false],
  },
  {
    id: 'mint-free-two',
    sig: 'mintFree(uint256,uint256)',
    label: 'mintFree(adet, 0)',
    selector: '0xa6c5b6bc',
    types: ['uint256', 'uint256'],
    build: (qty) => [qty, 0],
  },
  {
    id: 'mint-bool',
    sig: 'mint(uint256,bool)',
    label: 'mint(adet, false)',
    selector: '0x67f68fac',
    types: ['uint256', 'bool'],
    build: (qty) => [qty, false],
  },
  {
    id: 'mint-address',
    sig: 'mint(address)',
    label: 'mint(adres)',
    selector: '0x6a627842',
    types: ['address'],
    build: (qty, address) => [address],
    single: true,
  },
  {
    id: 'public-mint-none',
    sig: 'publicMint()',
    label: 'publicMint()',
    selector: '0x26092b83',
    types: [],
    build: () => [],
    single: true,
  },
  {
    id: 'purchase-uint',
    sig: 'purchase(uint256)',
    label: 'purchase(adet)',
    selector: '0xefef39a1',
    types: ['uint256'],
    build: (qty) => [qty],
  },
  {
    id: 'mint-proof',
    sig: 'mint(uint256,bytes32[])',
    label: 'mint(adet, [])',
    selector: '0xba41b0c6',
    types: ['uint256', 'bytes32[]'],
    build: (qty) => [qty, []],
  },
];

export const PRICE_GETTERS = [
  { id: 'cost', sig: 'cost()', selector: '0x13faede6' },
  { id: 'price', sig: 'price()', selector: '0xa035b1fe' },
  { id: 'mintPrice', sig: 'mintPrice()', selector: '0x6817c76c' },
  { id: 'MINT_PRICE', sig: 'MINT_PRICE()', selector: '0xc002d23d' },
  { id: 'PRICE', sig: 'PRICE()', selector: '0x8d859f3e' },
  { id: 'fee', sig: 'fee()', selector: '0xddca3f43' },
];

export const SUPPLY_GETTERS = [
  { id: 'totalSupply', sig: 'totalSupply()', selector: '0x18160ddd' },
  { id: 'maxSupply', sig: 'maxSupply()', selector: '0xd5abeb01' },
  { id: 'MAX_SUPPLY', sig: 'MAX_SUPPLY()', selector: '0x32cb6b0c' },
];

export const NAME_SELECTOR = '0x06fdde03';
export const SYMBOL_SELECTOR = '0x95d89b41';

/**
 * OpenSea drops do not expose a normal mint() on the NFT contract. The token
 * only has mintSeaDrop(), which the shared SeaDrop contract is allowed to call.
 * SeaDrop lives at the same address on every chain supported here.
 */
export const SEADROP_ADDRESS = '0x00005EA00Ac477B1030CE78506496e8C2dE24bf5';
export const SEADROP_MINT_SELECTOR = '0x64869dad'; // mintSeaDrop(address,uint256)
export const SEADROP_MINT_PUBLIC_SELECTOR = '0x161ac21f'; // mintPublic(address,address,address,uint256)
export const OPENSEA_FEE_RECIPIENT = '0x0000a26b00c1f0df003000390027140000faa719';
export const SEADROP_PUBLIC_DROP_SELECTOR = '0xbc6a629c'; // getPublicDrop(address)
export const SEADROP_PAYOUT_SELECTOR = '0x5cb3c4d3'; // getCreatorPayoutAddress(address)
export const SEADROP_ALLOWED_FEES_SELECTOR = '0x68632274'; // getAllowedFeeRecipients(address)
export const SEADROP_ALLOWLIST_ROOT_SELECTOR = '0x32bf11f5'; // getAllowListMerkleRoot(address)

/**
 * The bot wakes up this long before the public stage so the first mint call
 * leaves at the opening timestamp instead of after it. Nothing is sent before
 * the stage is live; the calls in this window simply revert with NotActive.
 */
export const PUBLIC_STAGE_LEAD_MS = 3000;

/** Common public mint prices, smallest first, used to discover a paid mint. */
export const PRICE_LADDER = [
  0n,
  10000000000000n, // 0.00001
  100000000000000n, // 0.0001
  250000000000000n,
  500000000000000n,
  1000000000000000n, // 0.001
  2000000000000000n,
  3000000000000000n,
  5000000000000000n,
  8000000000000000n,
  10000000000000000n, // 0.01
  15000000000000000n,
  20000000000000000n,
  30000000000000000n,
  40000000000000000n,
  50000000000000000n,
  80000000000000000n,
  100000000000000000n, // 0.1
  150000000000000000n,
  200000000000000000n,
  300000000000000000n,
  500000000000000000n,
  800000000000000000n,
  1000000000000000000n, // 1
];

// Error selectors are keccak256(signature)[0:4]. The signature is kept next to
// each one so a wrong value can be caught by test/mint-engine.test.mjs.
const REVERT_SELECTORS = {
  '0x13da22f2': ['closed', 'Mint henüz açık değil'], // NotActive(uint256,uint256,uint256)
  '0x80cb55e2': ['closed', 'Mint henüz açık değil'], // NotActive()
  '0x589ed34b': ['closed', 'Mint henüz açık değil'], // MintClosed()
  '0x914edb0f': ['closed', 'Mint henüz açık değil'], // MintNotActive()
  '0x951b974f': ['closed', 'Mint henüz açık değil'], // MintNotOpen()
  '0x06290e4e': ['closed', 'Mint henüz açık değil'], // MintNotStarted()
  '0x6f312cbd': ['closed', 'Mint henüz açık değil'], // NotStarted()
  '0xb7b24097': ['closed', 'Mint henüz açık değil'], // SaleNotActive()
  '0x2d0a346e': ['closed', 'Mint henüz açık değil'], // SaleNotStarted()
  '0x3f886774': ['closed', 'Mint henüz açık değil'], // SaleInactive()
  '0x4c013bd7': ['closed', 'Mint henüz açık değil'], // SaleClosed()
  '0xc7d08f04': ['closed', 'Mint henüz açık değil'], // PublicSaleNotActive()
  '0xcd967e35': ['closed', 'Mint henüz açık değil'], // PublicMintNotActive()
  '0xac4d09c7': ['closed', 'Mint henüz açık değil'], // PublicSaleNotStarted()
  '0x73020e4b': ['closed', 'Mint henüz açık değil'], // MintingNotActive()
  '0x343295c4': ['closed', 'Mint henüz açık değil'], // MintInactive()
  '0x0aea1c5d': ['closed', 'Mint henüz açık değil'], // MintNotLive()
  '0xbaf13b3f': ['closed', 'Mint henüz açık değil'], // NotLive()
  '0xddafad98': ['closed', 'Mint henüz açık değil'], // NotOpen()
  '0xd93c0665': ['closed', 'Mint henüz açık değil'], // EnforcedPause()
  '0x9e87fac8': ['closed', 'Mint henüz açık değil'], // Paused()
  '0xab35696f': ['closed', 'Mint henüz açık değil'], // ContractPaused()
  '0xd7d248ba': ['closed', 'Mint henüz açık değil'], // MintPaused()
  '0x8a98cbd0': ['closed', 'Mint henüz açık değil'], // SalePaused()
  '0xedc01273': ['limit', 'Cüzdan başına limit doldu'], // MintQuantityExceedsMaxMintedPerWallet(uint256,uint256)
  '0xddefae28': ['limit', 'Cüzdan başına limit doldu'], // AlreadyMinted()
  '0x646cf558': ['limit', 'Cüzdan başına limit doldu'], // AlreadyClaimed()
  '0x8bec1c6d': ['limit', 'Cüzdan başına limit doldu'], // MaxPerWallet()
  '0xd330f985': ['limit', 'Cüzdan başına limit doldu'], // MaxPerWalletReached()
  '0xf560625a': ['limit', 'Cüzdan başına limit doldu'], // MaxPerWalletExceeded()
  '0xc0e54d73': ['limit', 'Cüzdan başına limit doldu'], // ExceedsMaxPerWallet()
  '0x5107dbe7': ['limit', 'Cüzdan başına limit doldu'], // ExceedsWalletLimit()
  '0x746f4607': ['limit', 'Cüzdan başına limit doldu'], // WalletLimitExceeded()
  '0x84dab646': ['limit', 'Cüzdan başına limit doldu'], // WalletLimitReached()
  '0xb643bfa6': ['limit', 'Cüzdan başına limit doldu'], // MintLimitExceeded()
  '0x303b682f': ['limit', 'Cüzdan başına limit doldu'], // MintLimitReached()
  '0x2c5a460a': ['limit', 'Cüzdan başına limit doldu'], // ExceedsMaxPerTransaction()
  '0xd65ac61e': ['limit', 'Cüzdan başına limit doldu'], // TooMany()
  '0xe12d2314': ['soldout', 'Toplam arz doldu'], // MintQuantityExceedsMaxSupply(uint256,uint256)
  '0xb98dabea': ['soldout', 'Aşama arzı doldu'], // MintQuantityExceedsMaxTokenSupplyForStage(uint256,uint256)
  '0x52df9fe5': ['soldout', 'Toplam arz doldu'], // SoldOut()
  '0xd05cb609': ['soldout', 'Toplam arz doldu'], // MaxSupplyReached()
  '0x8a164f63': ['soldout', 'Toplam arz doldu'], // MaxSupplyExceeded()
  '0xc30436e9': ['soldout', 'Toplam arz doldu'], // ExceedsMaxSupply()
  '0x7d3d8249': ['soldout', 'Toplam arz doldu'], // SupplyExceeded()
  '0x2d573a55': ['soldout', 'Toplam arz doldu'], // ExceedsSupply()
  '0xb36c1284': ['soldout', 'Toplam arz doldu'], // MaxSupply()
  '0x0d35e921': ['price', 'Fiyat uyuşmuyor'], // IncorrectPayment(uint256,uint256)
  '0x569e8c11': ['price', 'Fiyat uyuşmuyor'], // IncorrectPayment()
  '0xcd1c8867': ['price', 'Fiyat uyuşmuyor'], // InsufficientPayment()
  '0x11011294': ['price', 'Fiyat uyuşmuyor'], // InsufficientValue()
  '0x356680b7': ['price', 'Fiyat uyuşmuyor'], // InsufficientFunds()
  '0xf7760f25': ['price', 'Fiyat uyuşmuyor'], // WrongPrice()
  '0x00bfc921': ['price', 'Fiyat uyuşmuyor'], // InvalidPrice()
  '0x99b5cb1d': ['price', 'Fiyat uyuşmuyor'], // IncorrectPrice()
  '0xd2ade556': ['price', 'Fiyat uyuşmuyor'], // IncorrectValue()
  '0xaa7feadc': ['price', 'Fiyat uyuşmuyor'], // InvalidValue()
  '0x98d4901c': ['price', 'Fiyat uyuşmuyor'], // WrongValue()
  '0x3c6b4b28': ['price', 'Fiyat uyuşmuyor'], // InvalidPayment()
  '0x0772327b': ['price', 'Fiyat uyuşmuyor'], // InvalidEthAmount()
  '0x6a12f104': ['price', 'Fiyat uyuşmuyor'], // InsufficientETH()
  '0x583aa026': ['price', 'Fiyat uyuşmuyor'], // NotEnoughETH()
  '0x1841b4e1': ['price', 'Fiyat uyuşmuyor'], // InvalidMsgValue()
  '0xf477d26f': ['fee', 'Komisyon adresi bu mint için kapalı'], // FeeRecipientNotAllowed()
  '0x5136e8d5': ['fee', 'Komisyon adresi sıfır olamaz'], // FeeRecipientCannotBeZeroAddress()
  '0x09bde339': ['allowlist', 'Allowlist kanıtı geçersiz'], // InvalidProof()
  '0xd855c4f4': ['allowlist', 'İmza bu cüzdana ait değil'], // InvalidSignature(address)
  '0x8baa579f': ['allowlist', 'İmza gerekli'], // InvalidSignature()
  '0xda8c7bc7': ['allowlist', 'Bu mint için token sahibi değilsin'], // TokenGatedNotTokenOwner(address,address,uint256)
  '0x1fe7da08': ['allowlist', 'Ödeyen cüzdana izin yok'], // PayerNotAllowed()
  '0x06fb10a9': ['allowlist', 'Bu aşama allowlist istiyor'], // NotAllowlisted()
  '0x584a7938': ['allowlist', 'Bu aşama allowlist istiyor'], // NotWhitelisted()
  '0xf8eb54de': ['allowlist', 'Bu aşama allowlist istiyor'], // NotEligible()
  '0x198441cb': ['unknown', 'Adet sıfır olamaz'], // MintQuantityCannotBeZero()
};

// Values from the first version. Most of them do not match any SeaDrop error;
// they stay only so older callers and tests keep resolving.
const SEADROP_ERRORS = {
  '0x80cb55e2': 'Mint henüz açık değil',
  '0x198441cb': 'Adet sıfır olamaz',
  '0x28ab0176': 'Cüzdan başına limit doldu',
  '0x4ef4aa66': 'Toplam arz doldu',
  '0x0d35e921': 'Fiyat uyuşmuyor',
  '0xf477d26f': 'Komisyon adresi bu mint için kapalı',
  '0x5136e8d5': 'Komisyon adresi sıfır olamaz',
  '0x8baa579f': 'İmza bu cüzdana ait değil',
  '0x09bde339': 'Allowlist kanıtı geçersiz',
  '0xdb8656fd': 'Bu mint için token sahibi değilsin',
};

export function candidateById(id) {
  return MINT_CANDIDATES.find((candidate) => candidate.id === id) || MINT_CANDIDATES[0];
}

/** Selectors appear as PUSH4 operands in the dispatcher of the runtime code. */
export function codeHasSelector(code, selector) {
  if (typeof code !== 'string' || typeof selector !== 'string') return false;
  if (!/^0x[0-9a-fA-F]{8}$/.test(selector)) return false;
  return code.toLowerCase().includes(selector.slice(2).toLowerCase());
}

export function encodeSeadropMint({ nft, feeRecipient, minter, qty = 1 }) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(nft || ''))) throw new Error('Geçersiz NFT kontratı');
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(feeRecipient || ''))) throw new Error('Geçersiz komisyon adresi');
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(minter || ''))) throw new Error('Geçersiz cüzdan adresi');
  return SEADROP_MINT_PUBLIC_SELECTOR
    + encodeArg('address', nft)
    + encodeArg('address', feeRecipient)
    + encodeArg('address', minter)
    + encodeArg('uint256', qty);
}

function readWord(hex, index) {
  const start = 2 + index * 64;
  const slice = hex.slice(start, start + 64);
  if (slice.length !== 64) return null;
  try { return BigInt(`0x${slice}`); } catch { return null; }
}

/** PublicDrop struct: price, startTime, endTime, maxPerWallet, feeBps, restricted. */
export function parsePublicDrop(hex) {
  if (typeof hex !== 'string' || !hex.startsWith('0x') || hex.length < 2 + 64 * 6) return null;
  const words = [];
  for (let index = 0; index < 6; index += 1) {
    const word = readWord(hex, index);
    if (word === null) return null;
    words.push(word);
  }
  return {
    price: words[0],
    startTime: Number(words[1]),
    endTime: Number(words[2]),
    maxPerWallet: Number(words[3]),
    feeBps: Number(words[4]),
    restrictFeeRecipients: words[5] !== 0n,
  };
}

/** Decodes a dynamic address[] return value. */
export function parseAddressArray(hex) {
  if (typeof hex !== 'string' || !hex.startsWith('0x')) return [];
  const body = hex.slice(2);
  try {
    const offset = Number(BigInt(`0x${body.slice(0, 64)}`)) * 2;
    const length = Number(BigInt(`0x${body.slice(offset, offset + 64)}`));
    if (!Number.isFinite(length) || length < 0 || length > 64) return [];
    const out = [];
    for (let index = 0; index < length; index += 1) {
      const word = body.slice(offset + 64 + index * 64, offset + 64 + (index + 1) * 64);
      if (word.length !== 64) return [];
      out.push(`0x${word.slice(24)}`);
    }
    return out;
  } catch {
    return [];
  }
}

export function publicDropState(drop, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!drop) return 'unknown';
  const started = !drop.startTime || nowSeconds >= drop.startTime;
  const ended = drop.endTime > 0 && nowSeconds > drop.endTime;
  if (!started) return 'soon';
  if (ended) return 'ended';
  return 'active';
}

/** A zeroed PublicDrop means the creator never configured a public stage. */
export function isPublicDropConfigured(drop) {
  if (!drop) return false;
  return Boolean(drop.startTime)
    || Boolean(drop.endTime)
    || Boolean(drop.maxPerWallet)
    || (drop.price !== undefined && drop.price !== null && BigInt(drop.price) > 0n);
}

/**
 * Normalizes one public stage without looking at allowlist stages at all.
 * Returns the exact moment the bot should wake up (`armAt`) and how long it
 * still has to wait in milliseconds (`waitMs`).
 */
export function publicStagePlan(drop, nowMs = Date.now()) {
  if (!drop) return { state: 'missing', openAt: 0, closeAt: 0, armAt: 0, waitMs: 0 };
  const openAt = drop.startTime ? Number(drop.startTime) * 1000 : 0;
  const closeAt = drop.endTime ? Number(drop.endTime) * 1000 : 0;
  const now = Number(nowMs);
  const armAt = openAt ? openAt - PUBLIC_STAGE_LEAD_MS : 0;
  if (closeAt && now > closeAt) {
    return { state: 'ended', openAt, closeAt, armAt, waitMs: 0 };
  }
  if (armAt && now < armAt) {
    return { state: 'waiting', openAt, closeAt, armAt, waitMs: armAt - now };
  }
  return { state: 'live', openAt, closeAt, armAt: armAt || now, waitMs: 0 };
}

/** Turns a custom-error selector or revert string into one short Turkish line. */
export function seadropError(data, fallback = '') {
  if (typeof data === 'string' && data.startsWith('0x') && data.length >= 10) {
    const key = data.slice(0, 10).toLowerCase();
    if (REVERT_SELECTORS[key]) return REVERT_SELECTORS[key][1];
    if (SEADROP_ERRORS[key]) return SEADROP_ERRORS[key];
  }
  return fallback;
}

function word(value) {
  return BigInt(value).toString(16).padStart(64, '0');
}

export function encodeArg(type, value) {
  if (type === 'uint256') {
    const number = BigInt(value);
    if (number < 0n) throw new Error('Negatif değer kodlanamaz');
    return word(number);
  }
  if (type === 'bool') return value ? word(1) : word(0);
  if (type === 'address') {
    const address = String(value || '');
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error('Geçersiz adres');
    return address.slice(2).toLowerCase().padStart(64, '0');
  }
  throw new Error(`Desteklenmeyen ABI tipi: ${type}`);
}

/** Every known revert selector, for the test that recomputes the hashes. */
export function knownRevertSelectors() {
  return Object.keys(REVERT_SELECTORS);
}

export function encodeCalldata(candidate, { qty = 1, address } = {}) {
  if (!candidate || !candidate.selector || !Array.isArray(candidate.types)) {
    throw new Error('Geçersiz mint fonksiyonu');
  }
  const values = candidate.build(qty, address);
  if (!Array.isArray(values) || values.length !== candidate.types.length) {
    throw new Error('Mint argümanları uyuşmuyor');
  }
  // The only dynamic type is an empty bytes32[] (a public mint that still asks
  // for a proof): its head is an offset and its tail a zero length.
  const headBytes = candidate.types.length * 32;
  let tail = '';
  const head = candidate.types.map((type, index) => {
    if (type !== 'bytes32[]') return encodeArg(type, values[index]);
    const offset = word(headBytes + tail.length / 2);
    tail += word(0);
    return offset;
  }).join('');
  return candidate.selector + head + tail;
}

export function decodeUint(hex) {
  if (typeof hex !== 'string' || !hex.startsWith('0x') || hex.length < 66) return null;
  try {
    return BigInt(`0x${hex.slice(2, 66)}`);
  } catch {
    return null;
  }
}

const textDecoder = new TextDecoder();

/** Handles both `string` and `bytes32` return values (some older NFTs use bytes32). */
export function decodeAbiString(hex) {
  if (typeof hex !== 'string' || !hex.startsWith('0x') || hex.length < 66) return '';
  const body = hex.slice(2);
  try {
    const offset = Number(BigInt(`0x${body.slice(0, 64)}`));
    if (offset >= 0 && offset * 2 + 64 <= body.length) {
      const length = Number(BigInt(`0x${body.slice(offset * 2, offset * 2 + 64)}`));
      if (length > 0 && length <= 4096) {
        const dataHex = body.slice(offset * 2 + 64, offset * 2 + 64 + length * 2);
        if (dataHex.length === length * 2) {
          const bytes = new Uint8Array(length);
          for (let i = 0; i < length; i += 1) {
            bytes[i] = parseInt(dataHex.slice(i * 2, i * 2 + 2), 16);
          }
          const text = textDecoder.decode(bytes).replace(/\0+$/g, '').trim();
          if (text) return text;
        }
      }
    }
  } catch {
    // fall through to bytes32
  }
  try {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) bytes[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
    const text = textDecoder.decode(bytes).replace(/\0+$/g, '').trim();
    if (text && !/[\u0000-\u001f]/.test(text)) return text;
  } catch {
    // ignore
  }
  return '';
}

function cleanMessage(message) {
  return String(message || '')
    .replace(/^Error:\s*/i, '')
    .replace(/^execution reverted:?\s*/i, '')
    .replace(/^reverted:?\s*/i, '')
    .replace(/^call exception:?\s*/i, '')
    .replace(/^could not coalesce error:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pulls the most useful sentence out of an ethers/JSON-RPC error. */
export function revertReason(error) {
  if (!error) return '';
  const data = typeof error.data === 'string' ? error.data
    : typeof error.error?.data === 'string' ? error.error.data
      : typeof error.info?.error?.data === 'string' ? error.info.error.data
        : '';
  if (data.startsWith('0x08c379a0') && data.length > 10) {
    const decoded = decodeAbiString(`0x${data.slice(10)}`);
    if (decoded) return decoded.slice(0, 160);
  }
  if (data.length >= 10) {
    const known = seadropError(data);
    if (known) return known;
  }
  const message = cleanMessage(error.shortMessage || error.reason || error.message || (typeof error === 'string' ? error : ''));
  const match = message.match(/execution reverted:?\s*(.+)/i)
    || message.match(/reason="([^"]+)"/i)
    || message.match(/reverted with reason string ['"]([^'"]+)['"]/i);
  let reason = match ? match[1] : message;
  if (/insufficient funds for gas/i.test(reason)) reason = 'Yetersiz bakiye (gas için)';
  if (/out\s*of\s*funds|insufficient funds/i.test(reason)) reason = 'Bakiye yok · cüzdana gas gönder';
  if (/nonce too low/i.test(reason)) reason = 'Nonce kullanılmış';
  if (/already known|known transaction/i.test(reason)) reason = 'İşlem zaten ağda';
  reason = cleanMessage(reason).replace(/["{}[\]]/g, '').trim();
  if (/missing revert data|call exception|unknown error|internal error/i.test(reason)) return '';
  return reason.slice(0, 160);
}

export function classifyRevert(reason) {
  const text = String(reason || '').toLowerCase();
  if (!text) return 'unknown';
  if (/sold\s*out|soldout|supply (is )?(exhausted|reached)|exceeds? (the )?(max|total) supply|max(imum)? supply|mint (is )?(closed|over)/.test(text)) {
    return 'soldout';
  }
  if (/already|claimed|free ?taken|exceeds? (the )?(max|mint|wallet)|max(imum)? per wallet|limit (reached|exceeded)|not eligible|allowlist|whitelist|per wallet/.test(text)) {
    return 'wallet-done';
  }
  if (/insufficient funds/.test(text)) return 'balance';
  if (/not (open|active|started|live)|paused|has not started|coming soon|sale (is )?not|mint (is )?not|too early/.test(text)) {
    return 'closed';
  }
  if (/insufficient (payment|value)|wrong (price|value)|incorrect (price|payment)|not enough (eth|funds|payment)|exact.*(price|payment)|invalid.*(payment|value)|msg\.value/.test(text)) {
    return 'price';
  }
  return 'unknown';
}

function errorData(error) {
  for (const value of [error?.data, error?.error?.data, error?.info?.error?.data]) {
    if (typeof value === 'string' && value.startsWith('0x')) return value;
  }
  return '';
}

/**
 * Decides what a failed mint call means. Unlike classifyRevert() it reads the
 * error selector first, never mistakes a network problem for a closed mint,
 * and treats "closed" and "not whitelisted" as temporary: both are what a
 * contract answers in the seconds before its public sale opens.
 */
export function classifyFailure(error) {
  if (!error) return { kind: 'unknown', reason: '' };
  if (error.transport) return { kind: 'network', reason: 'Ağa ulaşılamıyor · tekrar deneniyor' };
  const known = REVERT_SELECTORS[errorData(error).slice(0, 10).toLowerCase()];
  if (known) return { kind: known[0], reason: known[1] };
  const reason = revertReason(error);
  const text = `${error.message || ''} ${reason}`.toLowerCase();
  let kind = 'unknown';
  if (/rate limit|too many requests|timed? ?out|service unavailable|yanıtı alınamadı/.test(text)) kind = 'network';
  else if (/insufficient funds|out ?of ?funds|insufficient balance for transfer/.test(text)) kind = 'balance';
  else if (/insufficient (payment|value|eth|ether|amount)|(wrong|incorrect|invalid) (price|value|payment|amount|eth|ether)|not enough (eth|ether|funds|payment|value)|(price|payment|value|ether|eth) (is )?(not correct|incorrect|mismatch|too low)|msg\.value|need to send more/.test(text)) kind = 'price';
  else if (/allow ?list|white ?list|not eligible|merkle|invalid proof|not on (the )?list|invalid signature/.test(text)) kind = 'allowlist';
  else if (/sold ?out|(max|total|maximum) supply|exceeds? .*supply|supply (is )?(exceeded|reached|exhausted)|all minted|no more (tokens|nfts)|mint(ing)? (is )?over/.test(text)) kind = 'soldout';
  else if (/not (yet )?(open|active|started|live|enabled|begun)|paused|closed|inactive|n[o']?t started|too early|not yet|coming soon|(sale|mint(ing)?) (is )?(not|off|disabled)/.test(text)) kind = 'closed';
  else if (/already (minted|claimed)|per (wallet|address|account)|max(imum)? (mint|per)|(wallet|mint|address) limit|limit (reached|exceeded)|exceeds? .*(limit|max|wallet|allowance)|too many/.test(text)) kind = 'limit';
  return { kind, reason: reason || 'Mint henüz açık değil' };
}

/** Implementation address of an EIP-1167 clone, or '' for normal code. */
export function cloneTarget(code) {
  const match = String(code || '').toLowerCase().match(/^0x(?:3d602d80600a3d3981f3)?363d3d373d3d3d363d73([0-9a-f]{40})5af4/);
  return match ? `0x${match[1]}` : '';
}

/** Storage slot where an EIP-1967 proxy keeps its implementation address. */
export const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/**
 * EIP-1559 or legacy fees with a boost multiplier and a hard cap.
 * `maxFeeWei` pins an exact per-gas price (the user's own gwei value); the cap
 * still applies, and a pin at or below the base fee is rejected.
 * Returns null when the pin or the cap cannot cover the current base fee.
 */
export function computeFees({
  legacy = false, baseFee = 0n, gasPrice = 0n, tip = 0n, boost = 1, capWei = 0n, maxFeeWei = 0n,
}) {
  const percent = BigInt(Math.max(1, Math.round(Number(boost) * 100)));
  const pinned = BigInt(maxFeeWei);
  const cap = BigInt(capWei);
  if (legacy) {
    let price = pinned > 0n ? pinned : (BigInt(gasPrice) * percent) / 100n;
    if (cap > 0n && price > cap) price = cap;
    if (price <= 0n) return null;
    return { type: 0, gasPrice: price, maxFeePerGas: price };
  }
  const base = BigInt(baseFee);
  if (pinned > 0n) {
    let maxFee = pinned;
    if (cap > 0n && maxFee > cap) maxFee = cap;
    if (maxFee <= base) return null;
    let priority = BigInt(tip);
    if (priority > maxFee - base) priority = maxFee - base;
    return { type: 2, maxFeePerGas: maxFee, maxPriorityFeePerGas: priority };
  }
  let priority = (BigInt(tip) * percent) / 100n;
  let maxFee = base * 2n + priority;
  // A tier also lifts the whole current price, so "3x" means 3x the live fee
  // even when the tip is small compared with the base fee.
  const boostedTotal = ((base + BigInt(tip)) * percent) / 100n;
  if (boostedTotal > maxFee) maxFee = boostedTotal;
  if (cap > 0n && maxFee > cap) maxFee = cap;
  if (maxFee <= base) return null;
  if (priority > maxFee - base) priority = maxFee - base;
  if (priority < 0n) priority = 0n;
  return { type: 2, maxFeePerGas: maxFee, maxPriorityFeePerGas: priority };
}

export function gasCost(gasLimit, maxFeePerGas) {
  return BigInt(gasLimit) * BigInt(maxFeePerGas);
}
