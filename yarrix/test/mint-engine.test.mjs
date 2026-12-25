// node --test test/mint-engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMintEngine, fitFees, nextBlockTime, pickCandidates } from '../public/js/mint-engine.mjs';
import {
  classifyFailure, cloneTarget, encodeCalldata, candidateById, knownRevertSelectors, seadropError,
} from '../public/js/mint.mjs';

const ETH = 10n ** 18n;
const NOT_ACTIVE = '0x13da22f2';
const revert = (data, message = 'execution reverted') => Object.assign(new Error(message), { code: 3, data });

/** One fake chain plus a hand-driven clock. */
function world({ chain = 'base', wallets = 2, task = {}, step = 0, latency = 40, ...rules } = {}) {
  let time = 1_000_000_000_000;
  const timers = [];
  const w = {
    logs: [], sent: [], receipts: new Map(), nonces: {}, balances: {}, calls: {}, rpcDown: false,
    stage: { configured: true, price: 0n, startTime: 0, endTime: 0, feeRecipient: `0x${'fe'.repeat(20)}` },
    price: null, open: () => true, onBroadcast: null, mine: true, ...rules,
  };
  const genesis = time / 1000;
  const head = () => genesis + Math.floor((time / 1000 - genesis) / (step || 1)) * (step || 1);
  // Chains with step 0 make five blocks a second.
  const number = () => (step ? head() : Math.floor(time / 200));
  const wait = (ms) => new Promise((resolve) => timers.push({ at: time + ms, resolve }));
  const list = Array.from({ length: wallets }, (_, i) => ({ id: `w${i}`, address: `0x${String(i + 1).padStart(40, '0')}` }));
  list.forEach((item) => { w.balances[item.address] = ETH; w.nonces[item.address] = 0; });

  function evaluate(method, params) {
    w.calls[method] = (w.calls[method] || 0) + 1;
    const [tx, , overrides, block] = params;
    switch (method) {
      case 'eth_getBlockByNumber': return { number: `0x${number().toString(16)}`, timestamp: `0x${head().toString(16)}` };
      case 'eth_getBalance': return `0x${w.balances[params[0]].toString(16)}`;
      case 'eth_getTransactionCount': return `0x${w.nonces[params[0]].toString(16)}`;
      case 'eth_getTransactionReceipt': return w.receipts.get(params[0]) || null;
      case 'eth_call':
      case 'eth_estimateGas': {
        const at = block ? Number(block.time) : head();
        const balance = overrides?.[tx.from] ? BigInt(overrides[tx.from].balance) : w.balances[tx.from];
        if (balance < BigInt(tx.value)) throw Object.assign(new Error('insufficient funds for gas * price + value'), { code: -32000 });
        const result = w.open({ at, from: tx.from, value: BigInt(tx.value), data: tx.data, w });
        if (result !== true) throw result;
        return method === 'eth_call' ? '0x' : `0x${(w.gas ?? 100000).toString(16)}`;
      }
      default: throw new Error(method);
    }
  }
  const io = async (run) => {
    await wait(latency);
    if (w.rpcDown) throw Object.assign(new Error('down'), { transport: true });
    return run();
  };
  const fees = { baseFee: 10n ** 7n, gasPrice: 10n ** 7n, tip: 10n ** 6n };
  const resolveFees = () => ({ type: 2, maxFeePerGas: 21n * 10n ** 6n, maxPriorityFeePerGas: 10n ** 6n });
  resolveFees.cap = () => 10n ** 9n;
  const t = {
    id: 't', chain, status: 'armed', contract: `0x${'aa'.repeat(20)}`, target: `0x${'bb'.repeat(20)}`, qty: 1,
    method: { kind: 'seadrop', nft: `0x${'aa'.repeat(20)}`, feeRecipient: w.stage.feeRecipient },
    priceWei: '0', valueWei: '0', maxPriceWei: '0', stage: null,
    wallets: list.map((item) => item.id),
    perWallet: Object.fromEntries(list.map((item) => [item.id, { status: 'waiting' }])),
    ...task,
  };
  w.task = t;
  w.engine = createMintEngine({
    now: () => time + (w.clockAhead || 0),
    chains: { [chain]: { id: 1, native: 'ETH' } },
    rpc: (_, method, params) => io(() => evaluate(method, params)),
    rpcBatch: (_, calls) => io(() => calls.map(([method, params]) => {
      try { return { result: evaluate(method, params) }; } catch (error) {
        return { error: { message: error.message, code: error.code, data: error.data } };
      }
    })),
    broadcast: async (_, raw) => {
      const at = time;
      await wait(latency);
      const tx = JSON.parse(raw);
      const problem = w.onBroadcast?.(tx, w);
      if (problem) throw problem;
      if (w.sent.some((item) => item.raw === raw)) return;
      w.sent.push({ ...tx, raw, at, block: step ? head() + step : Math.floor((time + 200) / 1000) });
      if (w.mine) {
        w.nonces[tx.from] = tx.nonce + 1;
        w.receipts.set(`h${raw}`, { status: w.receiptStatus?.(w) ?? '0x1' });
      }
    },
    getFees: async () => fees,
    resolveFees,
    sign: async (wallet, tx) => {
      const raw = JSON.stringify({ from: wallet.address, ...tx }, (_, value) => (typeof value === 'bigint' ? value.toString() : value));
      w.onSign?.(w);
      return { raw, hash: `h${raw}` };
    },
    getTasks: () => [t],
    getWallet: (id) => list.find((item) => item.id === id),
    save() {}, chime() {},
    log: (entry) => w.logs.push(entry.message),
    readStage: () => io(() => ({ ...w.stage })),
    readPrice: () => io(() => w.price),
    discoverPrice: () => io(() => null),
  });
  const flush = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
  w.run = async (ms) => {
    const end = time + ms;
    while (time < end) {
      time += 20;
      for (const timer of timers.splice(0)) (timer.at <= time ? timer.resolve() : timers.push(timer));
      await flush();
      if (time % 100 === 0) { w.engine.tick(); await flush(); }
    }
  };
  w.now = () => time;
  w.statuses = () => t.wallets.map((id) => t.perWallet[id].status);
  w.address = (i) => list[i].address;
  return w;
}

const opensIn = (seconds) => 1_000_000_000 + seconds;
const stageAt = (seconds) => ({ kind: 'public', startTime: opensIn(seconds), endTime: 0 });
const openAfter = (seconds) => ({ at }) => (at >= opensIn(seconds) ? true : revert(NOT_ACTIVE));

test('planlı açılış: işlemler açılış bloğuna yetişir ve erken gitmez', async () => {
  for (const [chain, step] of [['base', 0], ['ethereum', 12], ['ink', 1], ['robinhood', 0], ['bsc', 0]]) {
    const w = world({ chain, step, wallets: 5, task: { stage: stageAt(60) }, open: openAfter(60) });
    w.stage.startTime = opensIn(60);
    await w.run(56_000);
    if (chain !== 'ethereum') assert.equal(w.sent.length, 0, `${chain}: çok erken`);
    await w.run(14_000);
    assert.deepEqual(w.statuses(), Array(5).fill('confirmed'), chain);
    for (const tx of w.sent) assert.ok(tx.block >= opensIn(60), `${chain}: açılıştan önceki bloğa gönderildi`);
    const last = Math.max(...w.sent.map((tx) => tx.at));
    assert.ok(last <= opensIn(60) * 1000 + 600, `${chain}: ${last - opensIn(60) * 1000} ms geç`);
  }
});

test('ağ tablodan hızlanırsa ya da bilgisayar saati ileriyse erken göndermez', async () => {
  const w = world({ chain: 'ink', step: 0, task: { stage: stageAt(60) }, open: openAfter(60), clockAhead: 900 });
  w.stage.startTime = opensIn(60);
  await w.run(64_000);
  assert.deepEqual(w.statuses(), ['confirmed', 'confirmed']);
  for (const tx of w.sent) assert.ok(tx.block >= opensIn(60));
});

test('ilk cüzdan boşsa ya da limiti dolduysa diğerleri yine mint eder', async () => {
  const w = world({
    wallets: 4,
    task: { priceWei: '1000', valueWei: '1000', maxPriceWei: '1000' },
    open: ({ from }) => (from.endsWith('2') ? revert('0xedc01273') : true),
  });
  w.balances[w.address(0)] = 0n;
  await w.run(5000);
  assert.deepEqual(w.statuses(), ['waiting', 'skipped', 'confirmed', 'confirmed']);
  w.balances[w.address(0)] = ETH;
  await w.run(8000);
  assert.equal(w.statuses()[0], 'confirmed', 'sonradan para gelen cüzdan da göndermeli');
  assert.equal(w.task.status, 'done');
});

test('açılıştan önceki "closed" ve "not whitelisted" botu bitirmez', async () => {
  for (const message of ['Mint closed', 'Not whitelisted', 'Exceeds max per wallet']) {
    const w = world({
      task: { method: { kind: 'direct', candidateId: 'mint-uint' } },
      open: ({ at }) => (at >= opensIn(20) ? true : revert('0x', `execution reverted: ${message}`)),
    });
    await w.run(18_000);
    assert.equal(w.task.status, 'running', message);
    await w.run(8000);
    assert.deepEqual(w.statuses(), ['confirmed', 'confirmed'], message);
  }
});

test('açılınca hangi fonksiyon çalışıyorsa onu kullanır', async () => {
  const publicMint = candidateById('public-mint').selector;
  const w = world({
    task: { method: { kind: 'direct', candidateId: 'mint-uint', candidates: ['mint-uint', 'public-mint'] } },
    open: ({ at, data }) => (data.startsWith(publicMint) && at >= opensIn(5) ? true : revert('0x')),
  });
  await w.run(12_000);
  assert.deepEqual(w.statuses(), ['confirmed', 'confirmed']);
  assert.ok(w.sent.every((tx) => tx.data.startsWith(publicMint)));
});

test('aşama saati, fiyatı ve komisyon adresi değişirse uyum sağlar', async () => {
  const w = world({ task: { stage: stageAt(300), maxPriceWei: '500' }, open: ({ at, value }) => {
    if (at < opensIn(100)) return revert(NOT_ACTIVE);
    return value === 500n ? true : revert('0x0d35e921');
  } });
  w.stage = { configured: true, price: 500n, startTime: opensIn(100), endTime: 0, feeRecipient: `0x${'cc'.repeat(20)}` };
  await w.run(106_000);
  assert.deepEqual(w.statuses(), ['confirmed', 'confirmed']);
  assert.ok(w.sent.every((tx) => tx.data.includes('cc'.repeat(20))));
});

test('yayınlanmamış public aşamayı bekler', async () => {
  const w = world({ task: { stage: { kind: 'public', missing: true, startTime: 0 } }, open: openAfter(80) });
  w.stage.configured = false;
  await w.run(30_000);
  assert.equal(w.sent.length, 0);
  Object.assign(w.stage, { configured: true, startTime: opensIn(80) });
  await w.run(56_000);
  assert.deepEqual(w.statuses(), ['confirmed', 'confirmed']);
});

test('maks fiyatı asla aşmaz', async () => {
  const w = world({ task: { stage: stageAt(40), maxPriceWei: '100', priceWei: '100', valueWei: '100' },
    open: ({ at, value }) => (at >= opensIn(40) && value === 900n ? true : revert('0x0d35e921')) });
  Object.assign(w.stage, { price: 900n, startTime: opensIn(40) });
  await w.run(50_000);
  assert.equal(w.sent.length, 0);
  assert.ok(w.logs.some((line) => line.includes('maks fiyatını aşıyor')));
});

test('gönderim yanıtı kaybolursa ikinci bir işlem üretmez', async () => {
  let lost = 0;
  const w = world({ wallets: 1, mine: false, onBroadcast: (tx, self) => {
    self.sent.push(tx);
    lost += 1;
    return Object.assign(new Error('timeout'), { transport: true });
  } });
  await w.run(12_000);
  assert.ok(lost >= 2, 'aynı işlem yeniden yayınlanmalı');
  assert.equal(new Set(w.sent.map((tx) => tx.nonce)).size, 1);
  assert.equal(new Set(w.sent.map((tx) => tx.maxFeePerGas)).size, 1);
  assert.equal(w.statuses()[0], 'sent');
});

test('takılan işlemin gazını aynı nonce ile, sınırı aşmadan artırır', async () => {
  const w = world({ wallets: 1, mine: false });
  await w.run(80_000);
  assert.ok(w.sent.length > 1 && w.sent.length <= 4);
  assert.deepEqual([...new Set(w.sent.map((tx) => tx.nonce))], [0]);
  assert.ok(BigInt(w.sent[1].maxFeePerGas) * 1000n >= BigInt(w.sent[0].maxFeePerGas) * 1125n);
  // İlk hash onaylanırsa da tamam sayılmalı.
  w.receipts.set(`h${w.sent[0].raw}`, { status: '0x1' });
  await w.run(3000);
  assert.equal(w.statuses()[0], 'confirmed');
});

test('nonce reddinde yeni nonce ile bir kez dener', async () => {
  const w = world({ wallets: 1, onBroadcast: (tx, self) => {
    if (tx.nonce < 7) { self.nonces[tx.from] = 7; return new Error('nonce too low'); }
    return null;
  } });
  await w.run(4000);
  assert.deepEqual(w.sent.map((tx) => tx.nonce), [7]);
});

test('imza sırasında durdurulursa göndermez', async () => {
  const w = world({ wallets: 1, onSign: (self) => self.engine.stopTask(self.task, 'Kullanıcı durdurdu') });
  await w.run(4000);
  assert.equal(w.sent.length, 0);
  assert.equal(w.task.status, 'stopped');
});

test('zincirde geri dönen işlemi en fazla bir kez daha dener', async () => {
  const w = world({ wallets: 1, receiptStatus: () => '0x0' });
  await w.run(20_000);
  assert.equal(w.sent.length, 2);
  assert.equal(w.task.status, 'failed');
});

test('RPC kesintisini kapalı mint sanmaz, düzelince devam eder', async () => {
  const w = world({ rpcDown: true });
  await w.run(20_000);
  assert.equal(w.task.status, 'armed');
  w.rpcDown = false;
  await w.run(6000);
  assert.deepEqual(w.statuses(), ['confirmed', 'confirmed']);
});

test('hiçbir şey yapmayan yedek fonksiyona para harcamaz', async () => {
  const w = world({ gas: 21500, task: { method: { kind: 'direct', candidateId: 'mint-none' } } });
  await w.run(5000);
  assert.equal(w.sent.length, 0);
});

test('tükendiyse durur', async () => {
  const w = world({ open: () => revert('0xe12d2314') });
  await w.run(15_000);
  assert.equal(w.task.status, 'failed');
  assert.ok(w.logs.some((line) => line.includes('Tükendi')));
});

test('uzun bekleyiş RPC tüketmez', async () => {
  const w = world({ task: { stage: stageAt(3000) } });
  w.stage.startTime = opensIn(3000);
  await w.run(600_000);
  assert.deepEqual(w.calls, {});
});

test('yardımcılar', () => {
  assert.equal(seadropError(NOT_ACTIVE), 'Mint henüz açık değil');
  assert.equal(new Set(knownRevertSelectors()).size, knownRevertSelectors().length);
  assert.equal(classifyFailure(Object.assign(new Error('x'), { transport: true })).kind, 'network');
  assert.equal(classifyFailure(new Error('execution reverted: Insufficient payment')).kind, 'price');
  assert.equal(classifyFailure(new Error('execution reverted: Sold out')).kind, 'soldout');
  assert.equal(classifyFailure(new Error('execution reverted: Sale has not started')).kind, 'closed');
  assert.equal(classifyFailure(new Error('insufficient funds for gas * price + value')).kind, 'balance');
  assert.equal(nextBlockTime('ethereum', 100, 103_000), 112);
  assert.equal(nextBlockTime('robinhood', 100, 104_500), 103);
  assert.equal(cloneTarget(`0x363d3d373d3d3d363d73${'ab'.repeat(20)}5af43d82803e903d91602b57fd5bf3`), `0x${'ab'.repeat(20)}`);
  assert.deepEqual(pickCandidates('0x632db11544'), ['public-mint']);
  assert.equal(encodeCalldata(candidateById('mint-proof'), { qty: 2 }),
    `0xba41b0c6${'2'.padStart(64, '0')}${'40'.padStart(64, '0')}${'0'.repeat(64)}`);
  const fees = { type: 2, maxFeePerGas: 30n, maxPriorityFeePerGas: 5n };
  const wallet = { value: 0n, gasLimit: 100n, baseFee: 10n };
  assert.equal(fitFees(fees, { ...wallet, balance: 3000n }), fees);
  assert.equal(fitFees(fees, { ...wallet, balance: 1500n }).maxFeePerGas, 15n);
  assert.equal(fitFees(fees, { ...wallet, balance: 1000n }), null);
});
