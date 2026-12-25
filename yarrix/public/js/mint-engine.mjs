// The EVM mint engine: decides when a mint is open and gets one transaction per
// wallet out as fast as possible. It has no DOM and no fetch of its own;
// everything comes in through `deps`, so test/mint-engine.test.mjs can drive it
// against a fake chain with a fake clock.
//
// How a task runs:
//   1. Scheduled stage: re-read the stage now and then, because creators move
//      the time and the price.
//   2. Last 90 seconds: warm up balances, nonces and fees. Last 30 seconds:
//      estimate gas as if the opening time had already come.
//   3. As soon as the NEXT block is certain to be inside the stage, sign and
//      send. Nothing is read from the chain at that moment.
//   4. No schedule: simulate against the next block until one call succeeds,
//      rotating wallets so one empty or used wallet cannot block the others.

import {
  candidateById, encodeCalldata, encodeSeadropMint, classifyFailure, codeHasSelector, MINT_CANDIDATES,
} from './mint.mjs?v=1.8.0';

/**
 * `step`: seconds that always separate two block timestamps on that chain; 0
 * where several blocks share one second (measured on the live networks).
 * `lagMs`: how long to distrust the wall clock. The newest block's own time is
 * what normally decides, because sending into a block stamped before the
 * opening means a revert that still costs gas.
 */
export const CHAIN_TIMING = {
  ethereum: { step: 12, lagMs: 4000, pollMs: 500, tag: 'latest' },
  base: { step: 0, lagMs: 1500, pollMs: 300, tag: 'pending' },
  ink: { step: 1, lagMs: 1500, pollMs: 300, tag: 'latest' },
  robinhood: { step: 0, lagMs: 1500, pollMs: 300, tag: 'latest' },
  bsc: { step: 0, lagMs: 1500, pollMs: 300, tag: 'latest' },
};

const WARM_MS = 90_000;
const PREPARE_MS = 30_000;
const FINAL_MS = 15_000;
const REAL_MINT_GAS = 40_000n;
const MAX_BUMPS = 3;
const GIVE_UP_MS = 15 * 60_000;

/** The lowest timestamp the next block can carry, in seconds. */
export function nextBlockTime(chainKey, headTimestamp, nowMs, step = CHAIN_TIMING[chainKey]?.step || 0) {
  const timing = CHAIN_TIMING[chainKey] || CHAIN_TIMING.base;
  return Math.max(headTimestamp + step, Math.floor((nowMs - timing.lagMs) / 1000));
}

/**
 * Lowers the fee ceiling to what the wallet can pay. The ceiling is usually
 * well above the real cost, so a wallet should not sit out a mint because of
 * it. Returns null when even the current network price is out of reach.
 */
export function fitFees(fees, { balance, value, gasLimit, baseFee = 0n, gasPrice = 0n }) {
  if (balance >= value + gasLimit * fees.maxFeePerGas) return fees;
  if (balance <= value) return null;
  const affordable = (balance - value) / gasLimit;
  if (fees.type === 0) {
    return gasPrice > 0n && affordable >= gasPrice ? { ...fees, gasPrice: affordable, maxFeePerGas: affordable } : null;
  }
  if (affordable < (baseFee * 115n) / 100n + 1n) return null;
  const room = affordable - baseFee;
  const tip = fees.maxPriorityFeePerGas < room ? fees.maxPriorityFeePerGas : room;
  return { ...fees, maxFeePerGas: affordable, maxPriorityFeePerGas: tip };
}

const big = (value) => { try { return BigInt(value ?? 0); } catch { return 0n; } };
const hex = (value) => `0x${BigInt(value).toString(16)}`;
const isActive = (task) => task.status === 'armed' || task.status === 'running';

export function createMintEngine(deps) {
  const {
    now, chains, rpc, rpcBatch, broadcast, getFees, resolveFees, sign,
    getTasks, getWallet, save, log, chime, readStage, readPrice, discoverPrice,
    format = String, short = String, blocks = {}, onBalance = () => {},
  } = deps;

  const runtimes = new Map();
  const heads = new Map();
  const accounts = new Map();
  const locks = new Set();
  const noTimeOverride = new Set();
  const receiptState = new Map();

  function runtimeOf(task) {
    let runtime = runtimes.get(task.id);
    if (!runtime) {
      runtime = {
        busy: false, nextAt: 0, rotation: 0, failures: 0, prepared: new Map(), hold: new Map(), noop: new Set(),
      };
      runtimes.set(task.id, runtime);
    }
    return runtime;
  }

  function note(task, id, text, extra) {
    const progress = task.perWallet?.[id];
    if (progress) Object.assign(progress, { note: String(text).slice(0, 100) }, extra);
  }

  function say(task, kind, message, txHash = null) {
    log({ kind, chain: task.chain, taskId: task.id, message, txHash });
  }

  /* ------------------------------------------------------------ chain reads */

  /** Latest block, shared by every task on the chain. */
  async function readHead(chainKey, maxAge) {
    const head = heads.get(chainKey) || { at: -Infinity, promise: null };
    heads.set(chainKey, head);
    if (head.number && now() - head.at < maxAge) return head;
    head.promise ||= rpc(chainKey, 'eth_getBlockByNumber', ['latest', false]).then((block) => {
      const number = Number(BigInt(block.number));
      // Load-balanced nodes can answer with an older block; never go back.
      if (!head.number || number >= head.number) {
        const timestamp = Number(BigInt(block.timestamp));
        head.step ??= CHAIN_TIMING[chainKey]?.step || 0;
        // The chain got faster than our table says: stop counting on the gap.
        if (head.number && timestamp - head.timestamp < (number - head.number) * head.step) head.step = 0;
        head.number = number;
        head.timestamp = timestamp;
        blocks[chainKey] = { number, at: now() };
      }
      head.at = now();
    }).finally(() => { head.promise = null; });
    await head.promise;
    return head;
  }

  const accountKey = (chainKey, address) => `${chainKey}:${address.toLowerCase()}`;

  async function readAccount(chainKey, address, maxAge) {
    const key = accountKey(chainKey, address);
    const cached = accounts.get(key);
    if (cached && now() - cached.at < maxAge) return cached;
    const [balance, nonce] = await rpcBatch(chainKey, [
      ['eth_getBalance', [address, 'latest']],
      ['eth_getTransactionCount', [address, 'pending']],
    ]);
    if (!balance?.result || !nonce?.result) throw transportError('Bakiye okunamadı');
    const account = { balance: big(balance.result), nonce: Number(big(nonce.result)), at: now() };
    // A node may not have seen our own last transaction yet.
    if (cached?.usedAt && now() - cached.usedAt < 60_000) {
      account.nonce = Math.max(account.nonce, cached.nonce);
      account.usedAt = cached.usedAt;
    }
    accounts.set(key, account);
    onBalance(chainKey, address, account.balance);
    return account;
  }

  function transportError(message) {
    const error = new Error(message);
    error.transport = true;
    return error;
  }

  /** Runs a call as if it were in a block stamped `time`. */
  async function atTime(chainKey, method, tx, time, tag, overrides = {}) {
    if (noTimeOverride.has(chainKey)) return rpc(chainKey, method, [tx, tag, overrides]);
    try {
      return await rpc(chainKey, method, [tx, tag, overrides, { time: hex(time) }]);
    } catch (error) {
      if (!isOverrideError(error)) throw error;
      noTimeOverride.add(chainKey);
      return rpc(chainKey, method, [tx, tag, overrides]);
    }
  }

  function isOverrideError(error) {
    return !error?.data && !error?.transport
      && /too many arguments|unknown field|block ?override|invalid params|unsupported/i.test(String(error?.message || ''));
  }

  /* ------------------------------------------------------------ task shape */

  const unitPrice = (task) => big(task.priceWei);
  const totalValue = (task) => (task.customData ? big(task.valueWei) : unitPrice(task) * BigInt(task.qty || 1));

  function candidateIds(task) {
    const method = task.method || {};
    const list = method.candidates?.length ? method.candidates : [method.candidateId || task.candidateId || 'mint-uint'];
    const usable = list.filter((id) => (task.qty || 1) === 1 || !candidateById(id).single);
    return usable.length ? usable : list;
  }

  /** Every call worth trying for one wallet, cheapest first. */
  function plans(task, address, runtime) {
    const to = task.target || task.contract;
    const value = totalValue(task);
    if (task.customData) return [{ id: 'custom', to, data: task.customData, value }];
    if (task.method?.kind === 'seadrop') {
      return [{
        id: 'seadrop',
        to,
        value,
        data: encodeSeadropMint({
          nft: task.method.nft, feeRecipient: task.method.feeRecipient, minter: address, qty: task.qty,
        }),
      }];
    }
    const ids = candidateIds(task).filter((id) => !runtime.noop.has(id));
    const make = (id, amount) => ({
      id, to, value: amount, data: encodeCalldata(candidateById(id), { qty: task.qty, address }),
    });
    const free = ids.map((id) => make(id, 0n));
    return value > 0n ? [...free, ...ids.map((id) => make(id, value))] : free;
  }

  /** Throws away prepared calls after the price, time or recipient moved. */
  function unprepare(runtime) {
    runtime.prepared.clear();
    runtime.warmedAt = -Infinity;
  }

  function setPrice(task, price) {
    if (price === unitPrice(task)) return false;
    task.priceWei = price.toString();
    task.valueWei = (price * BigInt(task.qty || 1)).toString();
    unprepare(runtimeOf(task));
    say(task, 'info', `Fiyat güncellendi · ${price > 0n ? `${format(price)} ${chains[task.chain].native}` : 'ücretsiz'}`);
    save();
    return true;
  }

  /** Accepts a price only within the user's limit. */
  function offerPrice(task, price) {
    const runtime = runtimeOf(task);
    if (price > big(task.maxPriceWei)) {
      if (runtime.overPrice !== price) {
        runtime.overPrice = price;
        unprepare(runtime);
        say(task, 'warn', `Fiyat ${format(price)} ${chains[task.chain].native} · maks fiyatını aşıyor, gönderilmedi`);
      }
      return false;
    }
    runtime.overPrice = null;
    return setPrice(task, price);
  }

  /* ------------------------------------------------------------ stage sync */

  /** Re-reads time, price and fee recipient of an OpenSea public stage. */
  async function syncStage(task) {
    const runtime = runtimeOf(task);
    runtime.syncedAt = now();
    const fresh = await readStage(task.chain, task.method.nft);
    if (!fresh) return false;
    let changed = false;
    if (fresh.feeRecipient && fresh.feeRecipient !== task.method.feeRecipient) {
      task.method = { ...task.method, feeRecipient: fresh.feeRecipient };
      unprepare(runtime);
      changed = true;
    }
    if (!fresh.configured) return changed;
    const stage = task.stage || { kind: 'public' };
    if (stage.missing || stage.startTime !== fresh.startTime || stage.endTime !== fresh.endTime) {
      task.stage = {
        ...stage, kind: 'public', source: 'onchain', missing: false, startTime: fresh.startTime, endTime: fresh.endTime,
      };
      unprepare(runtime);
      runtime.announced = false;
      changed = true;
      say(task, 'info', stage.missing ? 'Public aşaması yayınlandı' : 'Public aşamasının saati değişti · yeni saat okundu');
      save();
    }
    if (offerPrice(task, fresh.price)) changed = true;
    return changed;
  }

  function syncInterval(remaining) {
    if (remaining > 3_600_000) return 300_000;
    if (remaining > 120_000) return 60_000;
    return 10_000;
  }

  /* ------------------------------------------------------------ main loop */

  function tick() {
    const tasks = getTasks();
    for (const task of tasks) {
      if (!isActive(task)) continue;
      const runtime = runtimeOf(task);
      if (runtime.busy || now() < runtime.nextAt) continue;
      runtime.busy = true;
      runtime.nextAt = now() + (CHAIN_TIMING[task.chain]?.pollMs || 300);
      step(task, runtime).then(() => { runtime.failures = 0; }).catch((error) => {
        runtime.failures += 1;
        runtime.nextAt = now() + Math.min(1500, 200 * 2 ** Math.min(runtime.failures, 4));
        if (runtime.failures === 4) say(task, 'warn', `Ağ yanıt vermiyor · ${error.message}`);
      }).finally(() => { runtime.busy = false; });
    }
    for (const id of runtimes.keys()) if (!tasks.some((task) => task.id === id)) runtimes.delete(id);
    pollReceipts(tasks);
  }

  const waitingIds = (task) => (task.wallets || []).filter((id) => task.perWallet?.[id]?.status === 'waiting');

  async function step(task, runtime) {
    const waiting = waitingIds(task);
    if (!waiting.length) return finishIfDone(task);
    const stage = task.method?.kind === 'seadrop' && !task.customData ? task.stage : null;

    if (stage?.missing) {
      runtime.nextAt = now() + 15_000;
      await syncStage(task);
      if (!task.stage.missing) runtime.nextAt = 0;
      return undefined;
    }

    const opensAt = Number(task.stage?.startTime || 0) * 1000;
    const remaining = opensAt - now();
    if (remaining > 0) {
      if (stage && remaining > 3000 && now() - (runtime.syncedAt ?? -Infinity) > syncInterval(remaining)) {
        // A failed re-read must not delay the opening; the last known time stands.
        await syncStage(task).catch(() => {});
        if (Number(task.stage.startTime) * 1000 !== opensAt) return undefined;
      }
      if (remaining < WARM_MS && now() - (runtime.warmedAt ?? -Infinity) > 8000) {
        runtime.warmedAt = now();
        warm(task, waiting, remaining < PREPARE_MS).catch(() => { runtime.warmedAt = now() - 6000; });
      }
      if (remaining > FINAL_MS) {
        runtime.nextAt = now() + Math.min(1000, remaining - FINAL_MS);
        return undefined;
      }
    }

    const head = await readHead(task.chain, opensAt && !runtime.announced ? 50 : 400);
    const time = nextBlockTime(task.chain, head.timestamp, now(), head.step);
    task.lastBlock = head.number;
    if (opensAt && time * 1000 < opensAt) {
      runtime.nextAt = now() + (remaining > 1000 ? 250 : 0);
      return undefined;
    }
    if (task.status === 'armed') {
      task.status = 'running';
      task.startedAt ||= new Date(now()).toISOString();
    }
    if (opensAt && !runtime.announced) {
      runtime.announced = true;
      say(task, 'good', 'Public aşaması açıldı · işlemler gönderiliyor');
    }
    task.attempts = (task.attempts || 0) + 1;

    // Prepared wallets go first and need no further reads.
    const ready = waiting.filter((id) => runtime.prepared.has(id));
    const rest = waiting.filter((id) => !runtime.prepared.has(id));
    const jobs = ready.map((id) => {
      const plan = runtime.prepared.get(id);
      runtime.prepared.delete(id);
      return withLock(task, id, (wallet) => send(task, id, wallet, plan));
    });
    if (rest.length) jobs.push(scoutAndSend(task, runtime, rest, time));
    await Promise.all(jobs);
    return finishIfDone(task);
  }

  async function warm(task, ids, prepare) {
    getFees(task.chain, true).catch(() => {});
    const runtime = runtimeOf(task);
    await Promise.all(ids.map(async (id) => {
      const wallet = getWallet(id);
      if (!wallet) return;
      const account = await readAccount(task.chain, wallet.address, 0);
      if (!prepare || !task.stage?.startTime) return;
      const [plan] = plans(task, wallet.address, runtime);
      if (account.balance <= plan.value) {
        note(task, id, 'Bakiye yok · açılıştan önce yükle', { lowBalance: true });
        return;
      }
      try {
        const gas = await atTime(task.chain, 'eth_estimateGas', {
          from: wallet.address, to: plan.to, data: plan.data, value: hex(plan.value),
        }, task.stage.startTime, 'latest');
        // Without a time override a success would only mean "open right now".
        if (noTimeOverride.has(task.chain)) return;
        runtime.prepared.set(id, { ...plan, gasLimit: padGas(gas) });
        note(task, id, 'Hazır · açılışı bekliyor', { lowBalance: false });
      } catch (error) {
        runtime.prepared.delete(id);
        const failure = classifyFailure(error);
        note(task, id, failure.kind === 'balance' ? 'Bakiye yetersiz · açılıştan önce yükle' : `Ön deneme: ${failure.reason}`, {
          lowBalance: failure.kind === 'balance',
        });
      }
    }));
  }

  const padGas = (gas) => (BigInt(gas) * 125n) / 100n + 10_000n;

  /* ------------------------------------------------------------ simulation */

  async function scoutAndSend(task, runtime, waiting, time) {
    const available = waiting.filter((id) => getWallet(id) && now() >= (runtime.hold.get(id) || 0));
    if (!available.length) return;
    const first = plans(task, getWallet(available[0]).address, runtime);
    if (!first.length) { runtime.noop.clear(); return; }
    const count = Math.min(available.length, first.length > 2 ? 1 : 3);
    const scouts = Array.from({ length: count }, (_, index) => available[(runtime.rotation + index) % available.length]);
    runtime.rotation = (runtime.rotation + count) % available.length;

    const jobs = scouts.flatMap((id) => {
      const { address } = getWallet(id);
      return plans(task, address, runtime).map((plan) => ({ id, address, plan }));
    });
    const tag = CHAIN_TIMING[task.chain]?.tag || 'latest';
    const simulate = () => rpcBatch(task.chain, jobs.map(({ address, plan }) => {
      const params = [
        { from: address, to: plan.to, data: plan.data, value: hex(plan.value) },
        tag,
        // Funded on paper: whether the mint is open must not depend on whether
        // this particular wallet has money.
        { [address]: { balance: '0x56bc75e2d63100000' } },
      ];
      if (!noTimeOverride.has(task.chain)) params.push({ time: hex(time) });
      return ['eth_call', params];
    }));
    let results = await simulate();
    if (!noTimeOverride.has(task.chain) && results.every((item) => item?.error && isOverrideError(item.error))) {
      noTimeOverride.add(task.chain);
      results = await simulate();
    }

    const hit = results.findIndex((item) => item && 'result' in item && !item.error);
    if (hit >= 0) {
      const { id: planId, value } = jobs[hit].plan;
      runtime.soldSince = 0;
      const outcomes = await Promise.all(available.map((id) => withLock(task, id, (wallet) => {
        const plan = plans(task, wallet.address, runtime).find((item) => item.id === planId && item.value === value);
        return plan ? attempt(task, runtime, id, wallet, plan, time) : null;
      })));
      if (outcomes.includes('noop')) runtime.noop.add(planId);
      return;
    }

    const failures = results.map((item) => classifyFailure(item?.error || { message: 'RPC yanıtı alınamadı' }));
    if (failures.every((failure) => failure.kind === 'network')) throw transportError(failures[0].reason);
    await handleClosed(task, runtime, jobs, failures, available);
  }

  async function handleClosed(task, runtime, jobs, failures, available) {
    const order = ['price', 'fee', 'closed', 'allowlist', 'limit', 'soldout', 'unknown', 'balance', 'network'];
    const rank = (failure) => order.indexOf(failure.kind);
    const main = failures.reduce((best, failure) => (rank(failure) < rank(best) ? failure : best));

    if (main.reason !== runtime.lastReason) {
      runtime.lastReason = main.reason;
      say(task, 'info', main.reason);
    }
    if (main.kind === 'soldout') {
      runtime.soldSince ||= now();
      // Phase caps are often raised for the public stage, so wait before giving up.
      if (now() - runtime.soldSince > (task.method?.kind === 'seadrop' ? 10_000 : 60_000)) {
        stopTask(task, 'Tükendi', 'failed');
        return;
      }
    } else runtime.soldSince = 0;

    if (main.kind === 'limit') {
      for (const id of new Set(jobs.map((job) => job.id))) hitLimit(task, runtime, id, main.reason);
      return;
    }
    for (const id of available) note(task, id, main.reason);
    if (task.customData) return;

    const sinceCheck = now() - (runtime.priceCheckedAt ?? -Infinity);
    if (sinceCheck < 2000) return;
    runtime.priceCheckedAt = now();
    if (task.method?.kind === 'seadrop') {
      if (await syncStage(task)) runtime.nextAt = 0;
      return;
    }
    const price = await readPrice(task.chain, task.contract);
    if (price !== null && offerPrice(task, price)) { runtime.nextAt = 0; return; }
    if (runtime.overPrice) {
      for (const id of available) note(task, id, `Fiyat ${format(runtime.overPrice)} · maks fiyatın düşük`);
      return;
    }
    if (!['price', 'unknown'].includes(main.kind) || big(task.maxPriceWei) <= 0n) return;
    if (now() - (runtime.discoveredAt ?? -Infinity) < 5000) return;
    runtime.discoveredAt = now();
    const { address } = getWallet(available[0]);
    const suspects = [...new Set(jobs.filter((_, index) => failures[index].kind === main.kind).map((job) => job.plan.id))].slice(0, 2);
    for (const id of suspects) {
      const found = await discoverPrice(task.chain, task.contract, candidateById(id), address, big(task.maxPriceWei));
      if (found && offerPrice(task, found.value)) { runtime.nextAt = 0; return; }
    }
  }

  /** A wallet limit is final on SeaDrop; elsewhere the public phase may lift it. */
  function hitLimit(task, runtime, id, reason) {
    const progress = task.perWallet[id];
    progress.limitSince ||= now();
    progress.note = reason;
    const final = task.method?.kind === 'seadrop' || now() - progress.limitSince > 60_000;
    if (!final) { runtime.hold.set(id, now() + 1500); return; }
    progress.status = 'skipped';
    say(task, 'warn', `${short(getWallet(id)?.address || '')} · ${reason}`);
    save();
  }

  /* ------------------------------------------------------------ sending */

  async function withLock(task, id, run) {
    const wallet = getWallet(id);
    const key = `${task.chain}:${id}`;
    if (!wallet || locks.has(key) || !isActive(task) || task.perWallet[id]?.status !== 'waiting') return null;
    locks.add(key);
    try {
      return await run(wallet);
    } catch (error) {
      const failure = classifyFailure(error);
      note(task, id, failure.reason, { lowBalance: failure.kind === 'balance' });
      runtimeOf(task).hold.set(id, now() + (failure.kind === 'balance' ? 4000 : 500));
      return failure.kind;
    } finally {
      locks.delete(key);
    }
  }

  async function attempt(task, runtime, id, wallet, plan, time) {
    let gas;
    try {
      [gas] = await Promise.all([
        atTime(task.chain, 'eth_estimateGas', {
          from: wallet.address, to: plan.to, data: plan.data, value: hex(plan.value),
        }, time, 'latest'),
        readAccount(task.chain, wallet.address, 5000),
      ]);
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.kind === 'limit') { hitLimit(task, runtime, id, failure.reason); return 'limit'; }
      throw error;
    }
    // A proxy or fallback can accept an unknown function and do nothing.
    if (!task.customData && BigInt(gas) < REAL_MINT_GAS) return 'noop';
    return send(task, id, wallet, { ...plan, gasLimit: padGas(gas) });
  }

  async function send(task, id, wallet, plan, isRetry = false) {
    const progress = task.perWallet[id];
    if (!task.customData && plan.value > big(task.maxPriceWei) * BigInt(task.qty || 1)) {
      note(task, id, 'Fiyat maks fiyatını aşıyor');
      return 'price';
    }
    const [account, inputs] = await Promise.all([
      readAccount(task.chain, wallet.address, isRetry ? 0 : 20_000),
      getFees(task.chain),
    ]);
    if (!inputs) throw transportError('Gas verisi alınamadı');
    const wanted = resolveFees(task, inputs);
    if (!wanted) {
      note(task, id, 'Ağ gas ücreti üst sınırını aştı · Maks gas’ı artır');
      runtimeOf(task).hold.set(id, now() + 1500);
      return 'gas';
    }
    const fees = fitFees(wanted, {
      balance: account.balance, value: plan.value, gasLimit: plan.gasLimit, baseFee: inputs.baseFee, gasPrice: inputs.gasPrice,
    });
    if (!fees) {
      const required = plan.value + plan.gasLimit * wanted.maxFeePerGas;
      note(task, id, `Bakiye yetersiz · ~${format(required)} ${chains[task.chain].native} gerekli`, { lowBalance: true });
      runtimeOf(task).hold.set(id, now() + 4000);
      return 'balance';
    }
    const tx = {
      to: plan.to, data: plan.data, value: plan.value, gasLimit: plan.gasLimit, nonce: account.nonce, chainId: chains[task.chain].id,
    };
    const signed = await sign(wallet, withFees(tx, fees));
    // The user may have pressed stop while we were reading or signing.
    if (!isActive(task)) return 'stopped';

    // Written down before it leaves: if the answer is lost we must follow this
    // transaction instead of sending a second one.
    Object.assign(progress, {
      status: 'sent', txHash: signed.hash, hashes: [signed.hash], raw: signed.raw, address: wallet.address,
      sentAt: now(), sentBlock: heads.get(task.chain)?.number || 0, broadcastAt: now(), bumps: 0, lowBalance: false,
      note: 'Gönderildi · onay bekleniyor', tx: packTx(tx, fees),
    });
    account.nonce += 1;
    account.usedAt = now();
    save();
    try {
      await broadcast(task.chain, signed.raw, Boolean(task.privateSend));
    } catch (error) {
      const text = String(error.message || '');
      const uncertain = error.transport || /already known|known transaction|already imported/i.test(text);
      if (!uncertain) {
        accounts.delete(accountKey(task.chain, wallet.address));
        Object.assign(progress, { status: 'waiting', txHash: null, raw: null, tx: null, hashes: null });
        if (/nonce/i.test(text) && !isRetry && isActive(task)) return send(task, id, wallet, plan, true);
        progress.failCount = (progress.failCount || 0) + 1;
        if (progress.failCount <= 3) say(task, 'bad', `${short(wallet.address)} · ${classifyFailure(error).reason}`);
        save();
        throw error;
      }
    }
    say(task, 'good', `${short(wallet.address)} · işlem gönderildi`, signed.hash);
    chime('good');
    return 'sent';
  }

  function withFees(tx, fees) {
    return fees.type === 2
      ? { ...tx, type: 2, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }
      : { ...tx, type: 0, gasPrice: fees.gasPrice };
  }

  function packTx(tx, fees) {
    return {
      to: tx.to, data: tx.data, nonce: tx.nonce, value: String(tx.value), gasLimit: String(tx.gasLimit),
      type: fees.type, maxFee: String(fees.maxFeePerGas), tip: String(fees.maxPriorityFeePerGas ?? 0n),
    };
  }

  /* ------------------------------------------------------------ receipts */

  function pollReceipts(tasks) {
    const byChain = new Map();
    for (const task of tasks) {
      for (const id of task.wallets || []) {
        const progress = task.perWallet?.[id];
        if (progress?.status !== 'sent' || !progress.txHash) continue;
        if (!byChain.has(task.chain)) byChain.set(task.chain, []);
        byChain.get(task.chain).push({ task, id, progress });
      }
    }
    for (const [chainKey, items] of byChain) {
      const current = receiptState.get(chainKey) || { busy: false, at: -Infinity };
      receiptState.set(chainKey, current);
      if (current.busy || now() - current.at < (chainKey === 'ethereum' ? 2000 : 1000)) continue;
      current.busy = true;
      current.at = now();
      checkReceipts(chainKey, items).catch(() => {}).finally(() => { current.busy = false; });
    }
  }

  async function checkReceipts(chainKey, items) {
    const lookups = items.flatMap((item) => (item.progress.hashes || [item.progress.txHash]).map((hash) => ({ item, hash })));
    const results = await rpcBatch(chainKey, lookups.map(({ hash }) => ['eth_getTransactionReceipt', [hash]]));
    await Promise.all(items.map((item) => {
      const index = lookups.findIndex((lookup, position) => lookup.item === item && results[position]?.result);
      return index >= 0
        ? settle(item, results[index].result, lookups[index].hash)
        : followUp(chainKey, item).catch(() => {});
    }));
    for (const task of new Set(items.map((item) => item.task))) finishIfDone(task);
  }

  function clearTx(progress) {
    delete progress.raw;
    delete progress.tx;
  }

  function settle({ task, id, progress }, receipt, hash) {
    const address = short(progress.address || getWallet(id)?.address || '');
    progress.txHash = hash;
    clearTx(progress);
    if (progress.address) accounts.delete(accountKey(task.chain, progress.address));
    if (big(receipt.status) === 1n) {
      progress.status = 'confirmed';
      progress.note = 'Mint tamam';
      say(task, 'good', `${address} · işlem onaylandı`, hash);
      chime('good');
    } else {
      progress.reverts = (progress.reverts || 0) + 1;
      // One more try: the usual cause is losing a race inside the opening
      // block. The engine simulates again first, so a dead mint costs no gas.
      const again = isActive(task) && progress.reverts < 2;
      progress.status = again ? 'waiting' : 'failed';
      progress.note = again ? 'İşlem geri döndü · bir kez daha denenecek' : 'İşlem geri döndü (revert)';
      say(task, 'bad', `${address} · ${progress.note}`, hash);
    }
    save();
  }

  function giveUp({ task, progress }, reason) {
    progress.status = 'failed';
    progress.note = reason;
    clearTx(progress);
    say(task, 'bad', `${short(progress.address || '')} · ${reason}`, progress.txHash);
    save();
  }

  /** No receipt yet: re-broadcast, raise the fee, or find out it was replaced. */
  async function followUp(chainKey, item) {
    const { task, progress } = item;
    const age = now() - (progress.sentAt || 0);
    if (age > GIVE_UP_MS) { giveUp(item, 'Zaman aşımı · işlem onaylanmadı'); return; }
    if (now() - (progress.broadcastAt || 0) < 5000) return;
    progress.broadcastAt = now();
    if (age > 60_000 && progress.tx && progress.address) {
      const used = Number(big(await rpc(chainKey, 'eth_getTransactionCount', [progress.address, 'latest'])));
      progress.replacedChecks = used > progress.tx.nonce ? (progress.replacedChecks || 0) + 1 : 0;
      if (progress.replacedChecks >= 3) { giveUp(item, 'Bu cüzdandan başka bir işlem öne geçti'); return; }
      if (progress.replacedChecks) return;
    }
    const patience = Math.max(15_000, (CHAIN_TIMING[chainKey]?.step || 1) * 2000);
    if (progress.tx && isActive(task) && age > patience * ((progress.bumps || 0) + 1) && (progress.bumps || 0) < MAX_BUMPS) {
      if (await bump(item)) return;
    }
    if (progress.raw) await broadcast(chainKey, progress.raw, Boolean(task.privateSend)).catch(() => {});
  }

  /** Same nonce, higher fee: at most one of the two can ever be mined. */
  async function bump({ task, id, progress }) {
    const wallet = getWallet(id);
    const inputs = await getFees(task.chain, true);
    if (!wallet || !inputs) return false;
    const old = progress.tx;
    const cap = resolveFees.cap(task);
    const raise = (value) => (big(value) * 1125n) / 1000n + 1n;
    const fresh = resolveFees(task, inputs);
    const top = (a, b) => (a > b ? a : b);
    const maxFeePerGas = top(raise(old.maxFee), fresh?.maxFeePerGas || 0n);
    if (cap > 0n && maxFeePerGas > cap) return false;
    const fees = old.type === 2
      ? { type: 2, maxFeePerGas, maxPriorityFeePerGas: top(raise(old.tip), fresh?.maxPriorityFeePerGas || 0n) }
      : { type: 0, gasPrice: maxFeePerGas, maxFeePerGas };
    if (fees.type === 2 && fees.maxPriorityFeePerGas > maxFeePerGas) return false;
    const tx = {
      to: old.to, data: old.data, nonce: old.nonce, value: big(old.value), gasLimit: big(old.gasLimit), chainId: chains[task.chain].id,
    };
    const { balance } = await readAccount(task.chain, wallet.address, 5000);
    if (balance < tx.value + tx.gasLimit * maxFeePerGas) return false;
    const signed = await sign(wallet, withFees(tx, fees));
    if (!isActive(task) || progress.status !== 'sent') return false;
    // Remember the hash even if the answer is lost.
    progress.hashes = [...(progress.hashes || [progress.txHash]), signed.hash];
    progress.bumps = (progress.bumps || 0) + 1;
    try {
      await broadcast(task.chain, signed.raw, Boolean(task.privateSend));
    } catch (error) {
      if (!error.transport) return false;
    }
    Object.assign(progress, {
      raw: signed.raw, txHash: signed.hash, tx: packTx(tx, fees), note: `Gas artırıldı (${progress.bumps}) · onay bekleniyor`,
    });
    say(task, 'info', `${short(wallet.address)} · işlem bekliyor, gas artırıldı`, signed.hash);
    save();
    return true;
  }

  /* ------------------------------------------------------------ lifecycle */

  function finishIfDone(task) {
    if (!isActive(task)) return;
    const statuses = (task.wallets || []).map((id) => task.perWallet?.[id]?.status || 'skipped');
    if (!statuses.length || !statuses.every((status) => ['confirmed', 'failed', 'skipped'].includes(status))) return;
    const confirmed = statuses.filter((status) => status === 'confirmed').length;
    task.status = confirmed ? 'done' : 'failed';
    task.finishedAt = new Date(now()).toISOString();
    say(task, confirmed ? 'good' : 'warn', confirmed
      ? `Bot tamamlandı · ${confirmed}/${statuses.length} cüzdan başarılı`
      : 'Bot tamamlandı · başarılı işlem yok');
    save();
  }

  function stopTask(task, reason, status = 'stopped') {
    if (!isActive(task)) return;
    task.status = status;
    task.finishedAt = new Date(now()).toISOString();
    for (const id of task.wallets || []) {
      const progress = task.perWallet?.[id];
      if (progress?.status === 'waiting') Object.assign(progress, { status: 'skipped', note: reason });
    }
    say(task, status === 'failed' ? 'bad' : 'warn', `Bot durdu · ${reason}`);
    save();
  }

  /** How many wallets are fully prepared, for the task card. */
  const preparedCount = (task) => runtimes.get(task.id)?.prepared.size || 0;

  return { tick, stopTask, preparedCount };
}

/** Mint functions to race for a contract, from its (implementation) bytecode. */
export function pickCandidates(code) {
  const present = MINT_CANDIDATES.filter((candidate) => codeHasSelector(code || '', candidate.selector));
  const list = present.length ? present : MINT_CANDIDATES.filter((candidate) => candidate.popular || candidate.id === 'mint-to');
  return list.map((candidate) => candidate.id);
}
