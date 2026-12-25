import {
  CHAINS, CHAIN_ORDER, SOLANA, shortAddress, explorerTx, explorerAddress, formatNative, formatUnits, parseUnits, gweiToWei,
} from './chains.mjs?v=1.7.0';
import {
  SOL_WALLET_STORE_KEY, serializeSolWalletStore, parseSolWalletStore,
  solWalletBackupText, parseSolWalletBackup, formatSol, parseSol,
} from './sol-wallets.mjs?v=1.7.0';
import {
  unlockVault, validateVaultBlob, normalizePrivateKey,
  WALLET_STORE_KEY, serializeWalletStore, parseWalletStore,
  walletBackupText, parseBackupText,
} from './vault.mjs?v=1.7.0';
import {
  orderedWallets, ensureMainWallet, nextLayerNumber, layerGroups, runCounts,
  suggestedFundingWei, quoteFunding, buildFundingTx, MINT_GAS_UNITS,
} from './funding.mjs?v=1.7.0';
import {
  MINT_CANDIDATES, PRICE_GETTERS, SUPPLY_GETTERS, NAME_SELECTOR, SYMBOL_SELECTOR,
  SEADROP_ADDRESS, SEADROP_MINT_SELECTOR, SEADROP_PUBLIC_DROP_SELECTOR, SEADROP_PAYOUT_SELECTOR,
  SEADROP_ALLOWED_FEES_SELECTOR, SEADROP_ALLOWLIST_ROOT_SELECTOR, OPENSEA_FEE_RECIPIENT, PRICE_LADDER,
  candidateById, encodeCalldata, decodeUint, decodeAbiString,
  revertReason, computeFees,
  codeHasSelector, encodeSeadropMint, parsePublicDrop, parseAddressArray, seadropError,
  isPublicDropConfigured, publicStagePlan, cloneTarget, EIP1967_IMPLEMENTATION_SLOT,
} from './mint.mjs?v=1.8.0';
import { createMintEngine, pickCandidates } from './mint-engine.mjs?v=1.8.0';
import { initBtcSection, btcOnShow } from './btc.mjs?v=1.0.0';
import { initWinter } from './winter.mjs?v=1.0.0';
import { initSignals } from './signals.mjs?v=1.6.0';
import { readSoundPrefs, writeSoundPrefs, soundSettingsHtml, bindSoundSettings, playSound, DEFAULT_SOUND } from './sound.mjs?v=1.0.0';

const ethers = globalThis.ethers;
if (!ethers) {
  document.body.innerHTML = '<p style="padding:40px;font-family:sans-serif;color:#fff">ethers.js yüklenemedi. Sayfayı yenile.</p>';
  throw new Error('ethers missing');
}

const STORE = {
  wallets: WALLET_STORE_KEY,
  legacyVault: 'mintforge.vault.v1',
  tasks: 'mintforge.tasks.v1',
  logs: 'mintforge.logs.v1',
  prefs: 'mintforge.prefs.v1',
  solWallets: SOL_WALLET_STORE_KEY,
  solTasks: 'mintforge.sol.tasks.v1',
  solLogs: 'mintforge.sol.logs.v1',
};
const VIEWS = ['wallets', 'signals', 'bot', 'history', 'solana', 'bitcoin'];
const MAX_TASKS = 20;
const MAX_LOGS = 300;
const MAX_SOL_TASKS = 20;
const MAX_SOL_LOGS = 300;
const MAX_QTY = 10;
const BULK_PRESETS = [10, 20, 30, 40, 50];
const SOL_WALLETS_PER_SLOT = 3;
const SOL_SPEEDS = { normal: 10000, fast: 100000, aggressive: 500000 };
const GAS_BOOSTS = { normal: 1, fast: 1.5, guaranteed: 3 };
const GAS_LABELS = { normal: 'standart gas', fast: 'hızlı gas', guaranteed: 'garantili gas' };
const GAS_TIER_NAMES = { normal: 'Standart', fast: 'Hızlı', guaranteed: 'Garantili' };
const GAS_TIER_COPY = {
  normal: 'Ağın şu anki ücreti; sakin mintlerde yeterli.',
  fast: 'Ağ ücretinin 1,5 katı; mint açılışında öne geçmek için dengeli seçim.',
  guaranteed: 'Ağ ücretinin 3 katı; rekabetçi mintlerde işlemin ilk bloklarda alınma şansını en yükseltir.',
};
// Older saved tasks and prefs used "aggressive" for the highest tier.
const GAS_BOOST_ALIASES = { aggressive: 3 };
// eth_call simulation address: funded through a state override so a wallet with
// no balance still gets an honest answer from the contract.
const PROBE_ADDRESS = '0x1111111111111111111111111111111111111111';
const PROBE_BALANCE = '0x56bc75e2d63100000'; // 100 native
const CALL_TAG = 'latest';

const $ = (id) => document.getElementById(id);
const state = {
  vaultBlob: null,
  wallets: [],
  unlocked: false,
  chain: 'ethereum',
  view: 'wallets',
  qty: 1,
  tasks: [],
  logs: [],
  prefs: { gasBoost: 'normal', gasCustomGwei: '', sound: true },
  sound: { ...DEFAULT_SOUND },
  rpcMode: 'proxy',
  balances: {},
  probe: null,
  checking: false,
  resolving: false,
  sourceMode: 'contract',
  selectedWallets: new Set(),
  fund: {
    chain: 'ethereum',
    selected: new Set(),
    amountTouched: false,
    suggestion: null,
    running: false,
    run: null,
    filter: 'all',
    quoting: false,
  },
  modalLocked: false,
  historyFilter: 'all',
  lockFailures: 0,
  lockBlockedUntil: 0,
  selectionInitialized: false,
  solWallets: [],
  solBalances: {},
  solTasks: [],
  solLogs: [],
  solProbe: null,
  solChecking: false,
  solSelected: new Set(),
  solGroup: '',
  solSpeed: 'normal',
  solReady: false,
};

const engine = {
  timer: null,
  busy: false,
  blocks: {},
  balances: {},
  fees: {},
  lastRenderSig: '',
  solSlot: null,
  solLocks: new Set(),
  solLastRenderSig: '',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function rid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function safeParse(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

function loadLocal() {
  try {
    const rawStore = localStorage.getItem(STORE.wallets);
    const stored = rawStore ? parseWalletStore(rawStore) : null;
    if (stored) {
      state.wallets = hydrateWallets(stored);
      ensureMainWallet(state.wallets);
      state.selectedWallets = new Set(state.wallets.map((wallet) => wallet.id));
      state.fund.selected = new Set(state.wallets.filter((wallet) => !wallet.main).map((wallet) => wallet.id));
      state.selectionInitialized = true;
      state.unlocked = true;
    } else {
      const rawVault = localStorage.getItem(STORE.legacyVault);
      const blob = rawVault ? safeParse(rawVault, null) : null;
      if (validateVaultBlob(blob)) {
        state.vaultBlob = blob;
        state.unlocked = false;
      } else {
        state.wallets = [];
        state.unlocked = true;
      }
    }
    const tasks = safeParse(localStorage.getItem(STORE.tasks) || '[]', []);
    if (Array.isArray(tasks)) {
      state.tasks = tasks.filter((task) => task && typeof task.id === 'string').slice(0, MAX_TASKS);
    }
    const logs = safeParse(localStorage.getItem(STORE.logs) || '[]', []);
    if (Array.isArray(logs)) state.logs = logs.slice(-MAX_LOGS);
    const prefs = safeParse(localStorage.getItem(STORE.prefs) || '{}', {});
    if (prefs && typeof prefs === 'object') {
      const savedBoost = prefs.gasBoost === 'aggressive' ? 'guaranteed' : prefs.gasBoost;
      state.prefs.gasBoost = GAS_BOOSTS[savedBoost] ? savedBoost : 'normal';
      state.prefs.gasCustomGwei = typeof prefs.gasCustomGwei === 'string' ? prefs.gasCustomGwei : '';
      state.prefs.sound = prefs.sound !== false;
      state.sound = readSoundPrefs();
      if (!state.sound.stored && prefs.sound === false) state.sound.id = 'off';
      state.solSpeed = SOL_SPEEDS[prefs.solSpeed] ? prefs.solSpeed : 'normal';
    }
    const solRaw = localStorage.getItem(STORE.solWallets);
    const solStored = solRaw ? parseSolWalletStore(solRaw) : null;
    if (solStored) {
      state.solWallets = solStored;
      state.solSelected = new Set(solStored.map((wallet) => wallet.id));
    }
    const solTasks = safeParse(localStorage.getItem(STORE.solTasks) || '[]', []);
    if (Array.isArray(solTasks)) {
      state.solTasks = solTasks.filter((task) => task && typeof task.id === 'string').slice(0, MAX_SOL_TASKS);
    }
    const solLogs = safeParse(localStorage.getItem(STORE.solLogs) || '[]', []);
    if (Array.isArray(solLogs)) state.solLogs = solLogs.slice(-MAX_SOL_LOGS);
  } catch {
    // Private mode / disabled storage: the app still works for this session.
  }
}

function savePrefs() {
  state.prefs.sound = state.sound.id !== 'off';
  writeSoundPrefs(state.sound);
  try { localStorage.setItem(STORE.prefs, JSON.stringify(state.prefs)); } catch { /* ignore */ }
}

/* ---------------------------------------------------------------- live gas */

function gasBoostValue(name) {
  if (GAS_BOOST_ALIASES[name]) return GAS_BOOST_ALIASES[name];
  return GAS_BOOSTS[name] || 1;
}

/** "0,63" -> 0.63; anything that is not a positive number -> 0. */
function parseGweiValue(text) {
  const raw = String(text ?? '').trim().replace(',', '.');
  if (!raw) return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function customGasGwei() {
  return parseGweiValue(state.prefs.gasCustomGwei);
}

function formatGweiValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '0';
  let digits;
  if (number >= 100) digits = 0;
  else if (number >= 10) digits = 1;
  else if (number >= 1) digits = 2;
  else if (number >= 0.01) digits = 3;
  else digits = 4;
  return number.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** The network's current per-gas price: base fee + tip, or the legacy gas price. */
function networkGwei(chainKey, feeInputs) {
  const cfg = CHAINS[chainKey];
  if (!cfg || !feeInputs) return 0;
  return Number(formatUnits(cfg.gas.legacy ? feeInputs.gasPrice : feeInputs.baseFee + feeInputs.tip, 9));
}

/**
 * Fees for one chain from the shared gas control: the selected preset or the
 * user's own gwei value, never below the chain's cap when that value is set.
 */
function resolveFees(chainKey, feeInputs, { boost, gasGwei, capGwei } = {}) {
  const cfg = CHAINS[chainKey];
  if (!cfg || !feeInputs) return null;
  const custom = gasGwei !== undefined ? parseGweiValue(gasGwei) : customGasGwei();
  const tier = boost !== undefined ? gasBoostValue(boost) : gasBoostValue(state.prefs.gasBoost);
  const baseCap = capGwei !== undefined ? Number(capGwei) : Number(cfg.gas.capGwei);
  const cap = Math.max(Number.isFinite(baseCap) ? baseCap : 0, custom);
  return computeFees({
    legacy: cfg.gas.legacy,
    baseFee: feeInputs.baseFee,
    gasPrice: feeInputs.gasPrice,
    tip: feeInputs.tip,
    boost: tier,
    capWei: gweiToWei(cap),
    maxFeeWei: gweiToWei(custom),
  });
}

function effectiveGwei(fees) {
  return fees ? Number(formatUnits(fees.maxFeePerGas, 9)) : 0;
}

/** Keep the advanced cap above the price the user just picked. */
function syncGasCap(gwei) {
  const input = $('gasCapInput');
  if (!input || !(gwei > 0)) return;
  const current = Number(String(input.value || '').replace(',', '.'));
  if (!Number.isFinite(current) || current < gwei) {
    input.value = String(Math.ceil(gwei * 100) / 100);
  }
}

function syncGasCapForSelection() {
  const inputs = engine.fees[state.chain];
  if (!inputs) return;
  const fees = resolveFees(state.chain, inputs);
  if (fees) syncGasCap(effectiveGwei(fees));
}

function gasCostLine(chainKey, fees, gasUnits, walletCount, label = 'işlem') {
  if (!fees) return '';
  const cfg = CHAINS[chainKey];
  const per = formatNative(BigInt(gasUnits) * fees.maxFeePerGas, 6);
  const Label = label.charAt(0).toUpperCase() + label.slice(1);
  if (!walletCount) return `${Label} başına ≈ <b>${per} ${cfg.native}</b>`;
  const total = formatNative(BigInt(gasUnits) * fees.maxFeePerGas * BigInt(walletCount), 6);
  return `${Label} başına ≈ <b>${per} ${cfg.native}</b> · ${walletCount} cüzdan ≈ ${total} ${cfg.native}`;
}

function renderGasPanels() {
  if (!state.unlocked) return;
  document.querySelectorAll('[data-gas-panel]').forEach((panel) => {
    const scope = panel.dataset.gasPanel === 'fund' ? 'fund' : 'bot';
    const chainKey = scope === 'fund' ? state.fund.chain : state.chain;
    const cfg = CHAINS[chainKey];
    if (!cfg || cfg.type === 'solana') return;
    const inputs = engine.fees[chainKey];
    const custom = customGasGwei();
    const selectedTier = state.prefs.gasBoost;
    const fees = resolveFees(chainKey, inputs);
    const gweiNode = panel.querySelector('[data-gas-gwei]');
    const caption = panel.querySelector('[data-gas-caption]');
    const hint = panel.querySelector('[data-gas-hint]');
    const input = panel.querySelector('[data-gas-input]');

    if (gweiNode) gweiNode.textContent = inputs ? formatGweiValue(effectiveGwei(fees)) : '—';
    if (caption) {
      if (!inputs) {
        caption.textContent = 'ağ ücreti okunamadı';
      } else if (custom > 0) {
        caption.textContent = `kendi değerin · ağ ${formatGweiValue(networkGwei(chainKey, inputs))} gwei`;
      } else {
        caption.textContent = `canlı ağ ${formatGweiValue(networkGwei(chainKey, inputs))} gwei`;
      }
    }
    panel.querySelectorAll('[data-gas-tier]').forEach((button) => {
      button.classList.toggle('on', !custom && button.dataset.gasTier === selectedTier);
    });
    if (input && document.activeElement !== input) input.value = state.prefs.gasCustomGwei;
    panel.querySelector('.gas-custom')?.classList.toggle('on', custom > 0);

    if (!hint) return;
    const invalid = Boolean(String(state.prefs.gasCustomGwei || '').trim()) && custom === 0;
    if (invalid) {
      hint.innerHTML = 'Geçerli bir gwei değeri gir. Boş bırakırsan seçtiğin basamak kullanılır.';
      return;
    }
    if (!inputs || !fees) {
      hint.innerHTML = !inputs
        ? 'Ağ ücreti okunamadı. Yenile düğmesine bas; sürerse ağı değiştir.'
        : 'Girdiğin gwei ağın taban ücretinin altında. Değeri artır veya alanı boş bırak.';
      return;
    }
    const copy = custom > 0
      ? `Kendi değerin kullanılıyor; ağ ücreti ${formatGweiValue(networkGwei(chainKey, inputs))} gwei.`
      : GAS_TIER_COPY[selectedTier] || GAS_TIER_COPY.normal;
    const walletCount = scope === 'fund' ? fundTargets().length : state.selectedWallets.size;
    const units = scope === 'fund' ? 21000n : MINT_GAS_UNITS;
    hint.innerHTML = `${copy} ${gasCostLine(chainKey, fees, units, walletCount, scope === 'fund' ? 'transfer' : 'mint')}.`;
  });
  renderHeaderGas();
}

function renderHeaderGas() {
  const value = $('headerGasValue');
  const chip = $('headerGas');
  if (!value || !chip) return;
  const cfg = CHAINS[state.chain];
  const inputs = engine.fees[state.chain];
  if (!cfg || cfg.type === 'solana' || !inputs) {
    value.textContent = '— gwei';
    return;
  }
  value.textContent = `${formatGweiValue(networkGwei(state.chain, inputs))} gwei`;
  chip.title = `${cfg.name} canlı ağ ücreti · yenilemek için tıkla`;
}

async function refreshGasLive({ force = false } = {}) {
  if (!state.unlocked) return;
  const keys = [...new Set([
    state.chain,
    CHAINS[state.fund.chain]?.type === 'solana' ? null : state.fund.chain,
  ])].filter((key) => key && CHAINS[key] && CHAINS[key].type !== 'solana');
  await Promise.all(keys.map(async (key) => {
    try { await getFeeInputs(key, force); } catch { /* keep the last reading */ }
  }));
  renderGasPanels();
  await refreshFundSuggestion({ force: true, fill: !state.fund.amountTouched, quiet: true });
}

function setGasTier(tier) {
  if (!GAS_BOOSTS[tier]) return;
  state.prefs.gasBoost = tier;
  state.prefs.gasCustomGwei = '';
  savePrefs();
  document.querySelectorAll('[data-gas-input]').forEach((input) => { input.value = ''; });
  syncGasCapForSelection();
  renderGasPanels();
  updateArmSummary();
  refreshFundSuggestion({ force: true, fill: !state.fund.amountTouched, quiet: true });
}

function setCustomGas(text) {
  state.prefs.gasCustomGwei = String(text ?? '').trim();
  savePrefs();
  const gwei = customGasGwei();
  if (gwei > 0) syncGasCap(gwei);
  renderGasPanels();
  updateArmSummary();
  refreshFundSuggestion({ force: true, fill: !state.fund.amountTouched, quiet: true });
}

function gasSummaryLabel() {
  const inputs = engine.fees[state.chain];
  const fees = inputs ? resolveFees(state.chain, inputs) : null;
  const gwei = fees ? ` · ${formatGweiValue(effectiveGwei(fees))} gwei` : '';
  if (customGasGwei() > 0) return `özel gas${gwei}`;
  return `${GAS_LABELS[state.prefs.gasBoost] || 'standart gas'}${gwei}`;
}

function saveTasks() {
  try {
    localStorage.setItem(STORE.tasks, JSON.stringify(state.tasks.slice(0, MAX_TASKS)));
  } catch { /* ignore */ }
}

let logTimer = null;
function saveLogsSoon() {
  clearTimeout(logTimer);
  logTimer = setTimeout(() => {
    try { localStorage.setItem(STORE.logs, JSON.stringify(state.logs.slice(-MAX_LOGS))); } catch { /* ignore */ }
  }, 400);
}

let solLogTimer = null;
function saveSolWallets() {
  try { localStorage.setItem(STORE.solWallets, serializeSolWalletStore(state.solWallets)); }
  catch { toast('Solana cüzdanları bu tarayıcıya yazılamadı. Gizli mod olabilir; yedek metnini kopyala.', 'bad'); }
}

function saveSolTasks() {
  try { localStorage.setItem(STORE.solTasks, JSON.stringify(state.solTasks.slice(0, MAX_SOL_TASKS))); }
  catch { /* ignore */ }
}

function saveSolLogsSoon() {
  clearTimeout(solLogTimer);
  solLogTimer = setTimeout(() => {
    try { localStorage.setItem(STORE.solLogs, JSON.stringify(state.solLogs.slice(-MAX_SOL_LOGS))); } catch { /* ignore */ }
  }, 400);
}

let solKitPromise = null;
function getSolKit() {
  if (!solKitPromise) {
    solKitPromise = import('/vendor/solana-kit.mjs').then((mod) => mod.createSolanaKit(
      new URL('/rpc/solana', location.origin).toString(),
    ));
  }
  return solKitPromise;
}

/* Wallet persistence lives in saveWalletList() below. */

/* ---------------------------------------------------------------- UI bits */

function toast(message, kind = '') {
  const node = document.createElement('div');
  node.className = `toast ${kind}`.trim();
  node.textContent = message;
  $('toasts').append(node);
  const remove = () => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 220);
  };
  node.addEventListener('click', remove);
  setTimeout(remove, kind === 'bad' ? 6200 : 4200);
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message, 'good');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    try { document.execCommand('copy'); toast(message, 'good'); }
    catch { toast('Kopyalanamadı. Metni elle seçebilirsin.', 'bad'); }
    area.remove();
  }
}

function openModal(html) {
  $('modalContent').innerHTML = html;
  $('modalClose').hidden = state.modalLocked;
  if (!$('modal').open) $('modal').showModal();
  setTimeout(() => {
    const focusable = $('modalContent').querySelector('input:not([type="hidden"]), textarea, select, button.btn-primary');
    focusable?.focus();
  }, 40);
}

function closeModal() {
  if (state.modalLocked) return;
  if ($('modal').open) $('modal').close();
}

function setModalLocked(locked) {
  state.modalLocked = locked;
  $('modalClose').hidden = locked;
}

/* ---------------------------------------------------------------- RPC */

let rpcCounter = 1;

/** Marks "we could not ask" so it is never read as "the contract said no". */
function transportError(message) {
  const error = new Error(message);
  error.transport = true;
  return error;
}

// The computer's clock can be off by seconds, which is enough to miss a mint.
// Every same-origin answer carries the server time, so keep a running median.
const clock = { samples: [], skew: 0, latency: 0 };

function sampleClock(response, startedAt) {
  const endedAt = Date.now();
  clock.latency = clock.latency ? clock.latency * 0.8 + (endedAt - startedAt) * 0.2 : endedAt - startedAt;
  const serverTime = Date.parse(response.headers.get('date') || '');
  if (!serverTime) return;
  // The header has whole seconds, so the real time is half a second later on average.
  clock.samples.push(serverTime + 500 - (startedAt + endedAt) / 2);
  if (clock.samples.length > 15) clock.samples.shift();
  const sorted = [...clock.samples].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  clock.skew = clock.samples.length >= 3 && Math.abs(median) > 1000 ? median : 0;
}

/** Wall-clock time corrected by the server. */
function trueNow() {
  return Date.now() + clock.skew;
}

async function rpcPost(path, body, timeout) {
  let response;
  const startedAt = Date.now();
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw transportError('RPC’ye ulaşılamadı. Bağlantını kontrol et.');
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* handled below */ }
  if (path.startsWith('/')) sampleClock(response, startedAt);
  if (!response.ok || payload === null) {
    throw transportError(payload?.error === 'rpc_unavailable'
      ? 'RPC’ye ulaşılamadı. Birkaç saniye sonra tekrar dene.' : `RPC hatası (${response.status})`);
  }
  return payload;
}

/** Tries the bridge first and the chain's public endpoints when it is down. */
async function rpcPostAny(chainKey, body, timeout) {
  const paths = [...new Set([rpcTarget(chainKey), ...(CHAINS[chainKey].rpcUrls || [])])];
  let failure;
  for (const path of paths) {
    try { return await rpcPost(path, body, timeout); } catch (error) { failure ||= error; }
  }
  throw failure;
}

function unwrapRpc(payload) {
  if (payload?.error) {
    const error = new Error(payload.error.message || 'RPC hatası');
    error.code = payload.error.code;
    error.data = payload.error.data;
    throw error;
  }
  return payload?.result;
}

const rpcBody = (method, params) => ({ jsonrpc: '2.0', id: rpcCounter++, method, params });

function rpcTarget(chainKey, privateMode = false) {
  const chain = CHAINS[chainKey];
  if (state.rpcMode === 'proxy') {
    return privateMode && chain.privatePath ? chain.privatePath : chain.rpcPath;
  }
  const urls = privateMode && chain.privateUrls ? chain.privateUrls : chain.rpcUrls;
  return urls[0];
}

async function rpc(chainKey, method, params = [], timeout = 15000) {
  return unwrapRpc(await rpcPostAny(chainKey, rpcBody(method, params), timeout));
}

async function rpcVia(chainKey, method, params = [], privateMode = false) {
  if (!privateMode) return rpc(chainKey, method, params);
  return unwrapRpc(await rpcPost(rpcTarget(chainKey, true), rpcBody(method, params), 15000));
}

/**
 * Sends one signed transaction. A public one goes to every endpoint at once and
 * the first acceptance wins; a private one only ever goes to the private relay.
 */
async function broadcastRaw(chainKey, raw, privateMode) {
  const paths = privateMode && CHAINS[chainKey].privatePath
    ? [rpcTarget(chainKey, true)]
    : [...new Set([rpcTarget(chainKey), ...CHAINS[chainKey].rpcUrls])];
  try {
    return await Promise.any(paths.map(async (path) => unwrapRpc(
      await rpcPost(path, rpcBody('eth_sendRawTransaction', [raw]), 8000),
    )));
  } catch (failure) {
    const errors = failure.errors || [failure];
    // "Already known" from any endpoint means the transaction is out there.
    throw errors.find((error) => /already known|known transaction|already imported/i.test(error.message))
      || errors.find((error) => !error.transport) || errors[0];
  }
}

async function detectRpcMode() {
  try {
    const response = await fetch('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.app === 'yarrix' || data?.app === 'mintforge') return 'proxy';
    }
  } catch {
    // A static host has no /api/health: go straight to the public RPCs.
  }
  return 'direct';
}

async function rpcBatch(chainKey, calls, timeout = 20000) {
  const chunks = [];
  for (let start = 0; start < calls.length; start += 10) chunks.push(calls.slice(start, start + 10));
  return (await Promise.all(chunks.map((chunk) => rpcBatchChunk(chainKey, chunk, timeout)))).flat();
}

async function rpcBatchChunk(chainKey, calls, timeout) {
  const data = await rpcPostAny(chainKey, calls.map(([method, params], index) => ({
    jsonrpc: '2.0', id: index, method, params,
  })), timeout);
  const out = new Array(calls.length).fill(null);
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item && Number.isInteger(item.id) && item.id >= 0 && item.id < calls.length) out[item.id] = item;
    }
  } else if (calls.length === 1 && data) {
    out[0] = data;
  }
  return out.map((item) => item || { error: { message: 'RPC yanıtı alınamadı' } });
}

function rpcErrorReason(item) {
  if (!item || !item.error) return '';
  return revertReason({ message: item.error.message, data: item.error.data });
}

function hexValue(value) {
  return `0x${BigInt(value).toString(16)}`;
}

function overrideFor(address) {
  return { [address]: { balance: PROBE_BALANCE } };
}

/** eth_call params with a funded sender, so a zero-balance wallet can probe. */
function probeCall(to, data, value = 0n, from = PROBE_ADDRESS) {
  return [{ from, to, data, value: hexValue(value) }, CALL_TAG, overrideFor(from)];
}

function isUrl(text) {
  return /^(https?:\/\/|www\.)\S+$/i.test(String(text || '').trim());
}

function normalizeUrl(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
}

/** Finds which supported chain actually holds code at this address. */
async function detectChainForContract(address, preferred) {
  const order = [preferred, ...CHAIN_ORDER.filter((key) => key !== preferred)];
  const checks = await Promise.all(order.map(async (key) => {
    try {
      const code = await rpc(key, 'eth_getCode', [address, 'latest']);
      return { key, code: code && code !== '0x' ? code : '' };
    } catch {
      return { key, code: '' };
    }
  }));
  const found = checks.filter((item) => item.code);
  if (!found.length) return { chain: preferred, code: '' };
  const withMint = found.find((item) => codeHasSelector(item.code, SEADROP_MINT_SELECTOR)
    || MINT_CANDIDATES.some((candidate) => codeHasSelector(item.code, candidate.selector)));
  const best = withMint || found[0];
  return { chain: best.key, code: best.code };
}

/** Server-side link resolver: page -> contract address + chain. */
async function resolveMintLink(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) throw new Error('Bir mint sayfası linki gir.');
  const response = await fetch('/api/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(25000),
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* ignore */ }
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || 'Bu linkte mint kontratı bulunamadı.');
  }
  return payload;
}

/* ---------------------------------------------------------------- logs */

function addLog({ kind = 'info', scope = 'bot', chain = null, message, txHash = null, taskId = null }) {
  const entry = {
    id: rid(),
    ts: Date.now(),
    kind,
    scope,
    chain,
    message: String(message || '').slice(0, 320),
    txHash: txHash || null,
    taskId,
  };
  state.logs.push(entry);
  if (state.logs.length > MAX_LOGS) state.logs = state.logs.slice(-MAX_LOGS);
  saveLogsSoon();
  if (scope === 'bot' || scope === 'system') addConsoleLine(entry);
  if (state.view === 'history') renderHistory();
  return entry;
}

function addConsoleLine(entry) {
  const consoleEl = $('console');
  if (!consoleEl) return;
  const nearBottom = consoleEl.scrollHeight - consoleEl.scrollTop - consoleEl.clientHeight < 50;
  const line = document.createElement('div');
  line.className = `console-line ${entry.kind}`;
  const time = new Date(entry.ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  line.innerHTML = `<span class="console-time">${time}</span><span class="msg">${escapeHtml(entry.message)}</span>`;
  if (entry.txHash && entry.chain) {
    const link = document.createElement('a');
    link.href = explorerTx(entry.chain, entry.txHash);
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'tx';
    line.querySelector('.msg').append(' ', link);
  }
  consoleEl.append(line);
  while (consoleEl.children.length > 80) consoleEl.firstElementChild.remove();
  if (nearBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
}

/* ---------------------------------------------------------------- vault */

function updateVaultUI() {
  const chip = $('vaultChip');
  const text = $('vaultChipText');
  chip.classList.toggle('open', state.unlocked);
  chip.querySelector('use').setAttribute('href', state.unlocked ? '#i-wallet' : '#i-lock');
  text.textContent = state.unlocked
    ? 'Yedek ve ses'
    : 'Eski kasayı aç';
}

function vaultMenu() {
  if (!state.unlocked) return showLegacyVaultModal();
  openModal(`
    <h2>Cüzdanlar</h2>
    <p class="modal-lede">${state.wallets.length} cüzdan · parola yok, bu tarayıcıda saklanır.</p>
    <div class="modal-list">
      <button type="button" data-vault="backup"><svg class="ico"><use href="#i-copy"></use></svg> Yedek metnini kopyala</button>
      <button type="button" data-vault="restoreText"><svg class="ico"><use href="#i-upload"></use></svg> Metinden geri yükle</button>
      <button type="button" data-vault="restoreFile"><svg class="ico"><use href="#i-upload"></use></svg> Eski yedek dosyasını yükle</button>
      <button type="button" data-vault="delete" class="danger"><svg class="ico"><use href="#i-trash"></use></svg> Tüm cüzdanları sil</button>
    </div>
    <div class="vault-sound">
      ${soundSettingsHtml(state.sound, { prefix: 'vault', compact: true })}
    </div>
    <p class="modal-note">Parola ve dosya yok. Cüzdanlar bu tarayıcının deposunda tutulur; tarayıcı verilerini temizlersen silinir. Ara sıra yedek metnini kopyalayıp bir yere kaydet.</p>
  `);
  const soundRoot = $('modalContent')?.querySelector('[data-sound-root]');
  if (soundRoot) {
    bindSoundSettings(soundRoot, {
      onChange(next) {
        state.sound = { ...next };
        state.prefs.sound = next.id !== 'off';
        savePrefs();
      },
    });
  }
}

function showLegacyVaultModal() {
  setModalLocked(true);
  openModal(`
    <p class="tiny-label" style="color:var(--accent);margin-bottom:10px">ESKİ KASA</p>
    <h2>Parolanı bir kez gir</h2>
    <p class="modal-lede">Cüzdanların önceki sürümde parolayla şifrelenmişti. Parolayı girince yeni parolasız sisteme taşınır; bir daha parola sorulmaz.</p>
    <form id="vaultForm" autocomplete="off">
      <label class="field"><span>Eski kasa parolası</span>
        <input id="lockPw" type="password" autocomplete="current-password" placeholder="Önceki parolan">
      </label>
      <div class="modal-error" id="pwError"></div>
      <div class="modal-actions">
        <button type="submit" class="btn btn-primary" id="lockSubmit">Kilidi aç ve taşı</button>
      </div>
    </form>
    <p class="modal-note">Parolamı hatırlamıyorum: <button type="button" class="link-btn" id="skipLegacy">sıfırdan başla</button>. Eski kasadaki cüzdanlar bu tarayıcıda kalır ama açılamaz.</p>
  `);
  $('vaultForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (Date.now() < state.lockBlockedUntil) {
      showModalError('Çok fazla deneme. Birkaç saniye bekle.');
      return;
    }
    const password = $('lockPw').value;
    if (!password) return showModalError('Parolanı gir');
    const submit = $('lockSubmit');
    submit.disabled = true;
    try {
      await unlockWithBlob(state.vaultBlob, password);
      state.lockFailures = 0;
      setModalLocked(false);
      closeModal();
    } catch (error) {
      state.lockFailures += 1;
      if (state.lockFailures >= 5) {
        state.lockBlockedUntil = Date.now() + 10000;
        state.lockFailures = 0;
      }
      showModalError(error.code === 'WRONG_PASSWORD' ? 'Parola yanlış' : error.message || 'Eski kasa açılamadı');
      submit.disabled = false;
    }
  });
  $('skipLegacy').addEventListener('click', startFresh);
}

function startFresh() {
  state.vaultBlob = null;
  state.wallets = [];
  state.unlocked = true;
  state.selectedWallets.clear();
  state.fund.selected.clear();
  state.fund.run = null;
  try { localStorage.setItem(STORE.wallets, serializeWalletStore([])); } catch { /* ignore */ }
  setModalLocked(false);
  closeModal();
  updateVaultUI();
  renderAll();
  toast('Sıfırdan başladın. Yeni cüzdan üretebilirsin.', 'neutral');
}

function showModalError(message) {
  const node = $('pwError') || $('modalError');
  if (node) node.textContent = message;
  else toast(message, 'bad');
}

function hydrateWallets(entries) {
  const clean = [];
  for (const raw of entries || []) {
    try {
      if (!raw || !raw.privateKey) continue;
      const privateKey = normalizePrivateKey(raw.privateKey);
      const wallet = new ethers.Wallet(privateKey);
      const address = ethers.getAddress(wallet.address);
      if (clean.some((item) => item.address.toLowerCase() === address.toLowerCase())) continue;
      clean.push({
        id: raw.id || rid(),
        name: raw.name || `Cüzdan ${clean.length + 1}`,
        address,
        privateKey,
        createdAt: raw.createdAt || new Date().toISOString(),
        main: raw.main === true,
        layer: Number.isInteger(raw.layer) && raw.layer > 0 ? raw.layer : 0,
      });
    } catch {
      // skip malformed entry
    }
  }
  return clean;
}

async function unlockWithBlob(blob, password) {
  const { wallets } = await unlockVault(blob, password);
  const clean = hydrateWallets(wallets);
  ensureMainWallet(clean);
  state.vaultBlob = null;
  state.wallets = clean;
  state.unlocked = true;
  state.selectedWallets = new Set(clean.map((wallet) => wallet.id));
  state.fund.selected = new Set(clean.filter((wallet) => !wallet.main).map((wallet) => wallet.id));
  state.selectionInitialized = true;
  await saveWalletList();
  try { localStorage.removeItem(STORE.legacyVault); } catch { /* ignore */ }
  resumeTasks();
  updateVaultUI();
  renderAll();
  refreshBalances(true);
  toast(`Eski kasa taşındı · ${clean.length} cüzdan. Bir daha parola sorulmayacak.`, 'good');
}

function resumeTasks() {
  let resumed = 0;
  for (const task of state.tasks) {
    if (!task.perWallet || typeof task.perWallet !== 'object') task.perWallet = {};
    for (const id of task.wallets || []) {
      if (!task.perWallet[id]) task.perWallet[id] = { status: 'waiting', note: 'Sırada' };
      if (!state.wallets.some((wallet) => wallet.id === id)) {
        if (task.perWallet[id].status === 'waiting') {
          task.perWallet[id].status = 'skipped';
          task.perWallet[id].note = 'Cüzdan bu tarayıcıda yok';
        }
      }
    }
    if (task.status === 'running') {
      task.status = 'armed';
      resumed += 1;
    }
  }
  if (resumed) {
    saveTasks();
    toast(`${resumed} bot görevi kaldığı yerden devam ediyor.`, 'good');
  }
}

function resumeSolTasks() {
  let resumed = 0;
  for (const task of state.solTasks) {
    if (!task.perWallet || typeof task.perWallet !== 'object') task.perWallet = {};
    for (const id of task.wallets || []) {
      if (!task.perWallet[id]) task.perWallet[id] = { status: 'waiting', note: 'Sırada' };
      if (!state.solWallets.some((wallet) => wallet.id === id)) {
        if (task.perWallet[id].status === 'waiting') {
          task.perWallet[id].status = 'skipped';
          task.perWallet[id].note = 'Cüzdan bu tarayıcıda yok';
        }
      }
    }
    if (task.status === 'running') {
      task.status = 'armed';
      resumed += 1;
    }
  }
  if (resumed) {
    saveSolTasks();
    toast(`${resumed} Solana botu kaldığı yerden devam ediyor.`, 'good');
  }
}

async function generateWallet() {
  if (!state.unlocked) return showLegacyVaultModal();
  try {
    const entry = makeWalletEntry(state.wallets.length + 1);
    state.wallets.push(entry);
    ensureMainWallet(state.wallets);
    state.selectedWallets.add(entry.id);
    if (!entry.main) state.fund.selected.add(entry.id);
    await saveWalletList();
    addLog({ kind: 'info', scope: 'wallet', message: `Yeni cüzdan üretildi · ${shortAddress(entry.address)}` });
    renderAll();
    refreshBalancesFor([entry]);
    refreshFundBalances();
    refreshFundSuggestion();
    toast(entry.main
      ? 'Ana cüzdanın hazır. Bakiye gönderdiğinde diğer cüzdanları buradan fonlayabilirsin.'
      : 'Sıfır cüzdan üretildi. Adresini kopyalayıp gas gönderebilirsin.', 'good');
  } catch (error) {
    toast(error.message || 'Cüzdan üretilemedi', 'bad');
  }
}

function makeWalletEntry(index) {
  const created = ethers.Wallet.createRandom();
  return {
    id: rid(),
    name: `Cüzdan ${index}`,
    address: ethers.getAddress(created.address),
    privateKey: created.privateKey,
    createdAt: new Date().toISOString(),
    main: false,
    layer: 0,
  };
}

function setBulkMenu(open) {
  const menu = $('bulkCreateRow');
  const trigger = $('bulkTrigger');
  if (!menu || !trigger) return;
  menu.hidden = !open;
  trigger.setAttribute('aria-expanded', String(Boolean(open)));
}

async function generateBulkWallets(count) {
  if (!state.unlocked) return showLegacyVaultModal();
  const total = Number(count);
  if (!BULK_PRESETS.includes(total)) return;
  setBulkMenu(false);
  const start = state.wallets.length + 1;
  const layer = nextLayerNumber(state.wallets);
  const added = [];
  try {
    for (let i = 0; i < total; i += 1) {
      const entry = makeWalletEntry(start + i);
      entry.layer = layer;
      state.wallets.push(entry);
      added.push(entry);
    }
    ensureMainWallet(state.wallets);
    state.fund.selected = new Set(added.map((entry) => entry.id));
    added.forEach((entry) => state.selectedWallets.add(entry.id));
    state.fund.filter = String(layer);
    await saveWalletList();
    addLog({
      kind: 'good', scope: 'wallet',
      message: `Toplu cüzdan açıldı · ${total} adet · Katman ${layer}`,
    });
    renderAll();
    refreshBalances();
    refreshFundBalances();
    refreshFundSuggestion();
    const main = state.wallets.find((wallet) => wallet.main);
    toast(main
      ? `${total} cüzdan açıldı (Katman ${layer}). Ana cüzdan ${shortAddress(main.address)} ile toplu fonlayabilirsin.`
      : `${total} cüzdan açıldı (Katman ${layer}).`, 'good');
  } catch (error) {
    toast(error.message || 'Toplu cüzdan açılamadı', 'bad');
  }
}

async function setMainWallet(walletId) {
  const wallet = state.wallets.find((item) => item.id === walletId);
  if (!wallet || wallet.main) return;
  state.wallets.forEach((item) => { item.main = false; });
  wallet.main = true;
  await saveWalletList();
  renderAll();
  renderFundPanel();
  refreshFundBalances();
  toast(`${wallet.name} ana cüzdan oldu. Bundan sonra fonlama buradan yapılır.`, 'good');
}

async function saveWalletList() {
  if (!state.unlocked) return;
  try {
    localStorage.setItem(STORE.wallets, serializeWalletStore(state.wallets));
  } catch {
    toast('Cüzdanlar bu tarayıcıya yazılamadı. Gizli mod olabilir; sekmeyi kapatmadan yedek metnini kopyala.', 'bad');
  }
}

function showImportModal() {
  if (!state.unlocked) return showLegacyVaultModal();
  openModal(`
    <h2>Anahtar içe aktar</h2>
    <p class="modal-lede">Elindeki bir cüzdanın özel anahtarını veya 12/24 kelimelik seed phrase'ini gir. Anahtar yalnızca bu tarayıcıda saklanır, hiçbir yere gönderilmez.</p>
    <form id="importForm" autocomplete="off">
      <label class="field"><span>Özel anahtar veya seed phrase</span>
        <textarea id="importSecret" rows="3" placeholder="0x… veya 12 kelime" spellcheck="false"></textarea>
      </label>
      <label class="field"><span>İsim <small>opsiyonel</small></span>
        <input id="importName" type="text" placeholder="Örn. ana cüzdan">
      </label>
      <div class="modal-error" id="importError"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
        <button type="submit" class="btn btn-primary">İçe aktar</button>
      </div>
    </form>
    <div class="modal-note">Anahtarını bu ekranın dışında kimseyle paylaşma. Site anahtarı hiçbir isteğe eklemez.</div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', closeModal);
  });
  $('importForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = $('importSecret').value.trim();
    const name = $('importName').value.trim();
    const errorNode = $('importError');
    if (!raw) { errorNode.textContent = 'Anahtar veya seed phrase gir'; return; }
    try {
      let wallet;
      if (/\s/.test(raw)) wallet = ethers.Wallet.fromPhrase(raw);
      else wallet = new ethers.Wallet(normalizePrivateKey(raw));
      const address = ethers.getAddress(wallet.address);
      if (state.wallets.some((item) => item.address.toLowerCase() === address.toLowerCase())) {
        errorNode.textContent = 'Bu cüzdan zaten kasada';
        return;
      }
      const entry = {
        id: rid(),
        name: name || `Cüzdan ${state.wallets.length + 1}`,
        address,
        privateKey: wallet.privateKey,
        createdAt: new Date().toISOString(),
        main: false,
        layer: 0,
      };
      state.wallets.push(entry);
      ensureMainWallet(state.wallets);
      state.selectedWallets.add(entry.id);
      if (!entry.main) state.fund.selected.add(entry.id);
      await saveWalletList();
      addLog({ kind: 'info', scope: 'wallet', message: `Cüzdan içe aktarıldı · ${shortAddress(address)}` });
      closeModal();
      renderAll();
      refreshBalancesFor([entry]);
      toast(entry.main ? 'Cüzdan içe aktarıldı ve ana cüzdan oldu.' : 'Cüzdan içe aktarıldı.', 'good');
    } catch {
      errorNode.textContent = 'Anahtar okunamadı. 64 karakterlik hex veya geçerli bir seed phrase gir.';
    }
  });
}

function showKeyModal(wallet) {
  openModal(`
    <h2>${escapeHtml(wallet.name)}</h2>
    <p class="modal-lede">Özel anahtar. Bu anahtara sahip olan kişi cüzdandaki her şeye sahip olur.</p>
    <div class="key-warning">Bu ekranı başkalarının göremeyeceği bir yerde aç. Anahtarı hiçbir mesajda paylaşma.</div>
    <div class="key-box">
      <code id="keyValue">${escapeHtml(wallet.privateKey)}</code>
      <button type="button" class="icon-btn" id="keyCopy" aria-label="Anahtarı kopyala"><svg class="ico"><use href="#i-copy"></use></svg></button>
    </div>
    <p class="modal-lede" style="margin:12px 0 0">Adres: <span class="mono">${escapeHtml(wallet.address)}</span></p>
    <div class="modal-note">MetaMask: Hesaplar → Hesap içe aktar → bu özel anahtarı yapıştır.</div>
    <div class="modal-actions"><button type="button" class="btn btn-soft" data-close>Kapat</button></div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('keyCopy').addEventListener('click', () => copyText(wallet.privateKey, 'Özel anahtar kopyalandı'));
}

function confirmDeleteWallet(wallet) {
  const active = state.tasks.some((task) => (task.status === 'armed' || task.status === 'running') && (task.wallets || []).includes(wallet.id));
  if (active) {
    toast('Bu cüzdan çalışan bir botta kullanılıyor. Önce botu durdur.', 'bad');
    return;
  }
  const balance = state.balances[`${state.chain}:${wallet.address.toLowerCase()}`];
  const hasFunds = balance && balance.wei > 0n;
  openModal(`
    <h2>${escapeHtml(wallet.name)} silinsin mi?</h2>
    <p class="modal-lede">Özel anahtar bu tarayıcıdan silinir. Yedeklemediysen geri getirilemez.</p>
    ${hasFunds ? `<div class="key-warning">Bu cüzdanda ${formatNative(balance.wei, 5)} ${CHAINS[state.chain].native} görünüyor. Önce fonları taşımayı düşün.</div>` : ''}
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-danger" id="confirmDeleteWallet">Sil</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('confirmDeleteWallet').addEventListener('click', async () => {
    state.wallets = state.wallets.filter((item) => item.id !== wallet.id);
    state.selectedWallets.delete(wallet.id);
    state.fund.selected.delete(wallet.id);
    const hadMain = wallet.main;
    ensureMainWallet(state.wallets);
    await saveWalletList();
    addLog({ kind: 'warn', scope: 'wallet', message: `Cüzdan silindi · ${shortAddress(wallet.address)}` });
    closeModal();
    renderAll();
    refreshFundBalances();
    toast(hadMain && state.wallets.length ? 'Cüzdan silindi. Bir sonraki cüzdan ana cüzdan oldu.' : 'Cüzdan silindi.', 'neutral');
  });
}

/* ---------------------------------------------------------------- backup */

function backupVault() {
  if (!state.unlocked) return showLegacyVaultModal();
  if (!state.wallets.length) return toast('Yedeklenecek cüzdan yok.', 'bad');
  const text = walletBackupText(state.wallets);
  openModal(`
    <h2>Yedek metni</h2>
    <p class="modal-lede">Aşağıdaki metni kopyala, istediğin yere yapıştır. Dosya indirmene gerek yok.</p>
    <div class="key-warning">${state.wallets.length} cüzdanın özel anahtarı bu metinde. Kimseyle paylaşma.</div>
    <textarea class="backup-area" id="backupText" rows="7" readonly spellcheck="false">${escapeHtml(text)}</textarea>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Kapat</button>
      <button type="button" class="btn btn-primary" id="backupCopy">Kopyala</button>
    </div>
    <p class="modal-note">Metni not uygulamana ya da kendine bir mesaj olarak kaydedebilirsin. Başka bir tarayıcıda üstteki <b>Cüzdanlar</b> düğmesi → "Metinden geri yükle" ile cüzdanlar geri gelir.</p>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('backupCopy').addEventListener('click', async () => {
    await copyText(text, 'Yedek metni kopyalandı');
    addLog({ kind: 'info', scope: 'wallet', message: 'Yedek metni kopyalandı' });
  });
}

function restoreFromTextModal() {
  openModal(`
    <h2>Metinden geri yükle</h2>
    <p class="modal-lede">Daha önce kopyaladığın yedek metnini ya da bir özel anahtarını yapıştır. Cüzdanlar bu tarayıcıya eklenir.</p>
    <label class="field"><span>Yedek metni</span>
      <textarea class="backup-area" id="restoreText" rows="7" placeholder="0xAdres | 0xAnahtar | İsim" spellcheck="false"></textarea>
    </label>
    <div class="modal-error" id="restoreError"></div>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-primary" id="restoreTextBtn">Geri yükle</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('restoreTextBtn').addEventListener('click', async () => {
    const entries = parseBackupText($('restoreText').value);
    const parsed = hydrateWallets(entries);
    if (!parsed.length) {
      $('restoreError').textContent = 'Metinde geçerli bir özel anahtar bulunamadı.';
      return;
    }
    let added = 0;
    for (const wallet of parsed) {
      if (state.wallets.some((item) => item.address.toLowerCase() === wallet.address.toLowerCase())) continue;
      wallet.main = false;
      state.wallets.push(wallet);
      state.selectedWallets.add(wallet.id);
      state.fund.selected.add(wallet.id);
      added += 1;
    }
    ensureMainWallet(state.wallets);
    await saveWalletList();
    closeModal();
    renderAll();
    refreshBalances(true);
    refreshFundBalances();
    addLog({ kind: 'info', scope: 'wallet', message: `Metinden ${added} cüzdan geri yüklendi` });
    toast(added ? `${added} cüzdan geri yüklendi.` : 'Bu cüzdanlar zaten listede.', added ? 'good' : 'neutral');
  });
}

function deleteVaultModal() {
  openModal(`
    <h2>Tüm cüzdanlar silinsin mi?</h2>
    <p class="modal-lede">Bu tarayıcıdaki ${state.wallets.length} cüzdan, bot görevleri ve geçmiş silinir. Yedek metnini kopyalamadıysan anahtarlar geri getirilemez.</p>
    <label class="field"><span>Onaylamak için <b>SİL</b> yaz</span><input id="deleteConfirm" type="text" autocomplete="off"></label>
    <div class="modal-error" id="pwError"></div>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-danger" id="deleteVaultBtn">Hepsini sil</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('deleteVaultBtn').addEventListener('click', () => {
    if ($('deleteConfirm').value.trim().toLocaleUpperCase('tr-TR') !== 'SİL') {
      showModalError('Onay için SİL yaz');
      return;
    }
    try {
      localStorage.removeItem(STORE.wallets);
      localStorage.removeItem(STORE.legacyVault);
      localStorage.removeItem(STORE.tasks);
      localStorage.removeItem(STORE.logs);
    } catch { /* ignore */ }
    state.vaultBlob = null;
    state.wallets = [];
    state.unlocked = true;
    state.tasks = [];
    state.logs = [];
    state.selectedWallets.clear();
    state.fund.selected.clear();
    state.fund.run = null;
    state.fund.running = false;
    state.probe = null;
    closeModal();
    updateVaultUI();
    renderAll();
    $('console').innerHTML = '';
    toast('Tüm cüzdanlar silindi.', 'neutral');
  });
}

async function restoreFromFile(file) {
  let blob;
  try {
    const text = await file.text();
    blob = JSON.parse(text);
  } catch {
    toast('Dosya okunamadı. Geçerli bir Yarrix yedeği seç.', 'bad');
    return;
  }
  if (!validateVaultBlob(blob)) {
    toast('Bu dosya geçerli bir Yarrix yedeği değil.', 'bad');
    return;
  }
  const canMerge = state.unlocked;
  setModalLocked(false);
  openModal(`
    <h2>Yedeği aç</h2>
    <p class="modal-lede">${canMerge
      ? 'Yedekteki cüzdanlar mevcut listene eklenir. Aynı adres zaten varsa atlanır.'
      : 'Bu yedek bu tarayıcıdaki cüzdan listesini değiştirecek.'}</p>
    <div class="wallet-mini"><b>${escapeHtml(file.name)}</b><code>${(file.size / 1024).toFixed(1)} KB · şifreli eski yedek</code></div>
    <form id="restoreForm" autocomplete="off">
      <label class="field"><span>Yedek parolası</span><input id="restorePw" type="password" autocomplete="current-password"></label>
      <div class="modal-error" id="pwError"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
        <button type="submit" class="btn btn-primary">Yedeği aç</button>
      </div>
    </form>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('restoreForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const { wallets } = await unlockVault(blob, $('restorePw').value);
      const clean = hydrateWallets(wallets);
      if (canMerge) {
        let added = 0;
        for (const wallet of clean) {
          if (state.wallets.some((item) => item.address.toLowerCase() === wallet.address.toLowerCase())) continue;
          wallet.main = false;
          state.wallets.push(wallet);
          state.selectedWallets.add(wallet.id);
          state.fund.selected.add(wallet.id);
          added += 1;
        }
        ensureMainWallet(state.wallets);
        await saveWalletList();
        addLog({ kind: 'info', scope: 'wallet', message: `Yedekten ${added} cüzdan eklendi` });
        closeModal();
        renderAll();
        refreshBalances(true);
        refreshFundBalances();
        toast(`${added} cüzdan yedeğe eklendi.`, 'good');
      } else {
        ensureMainWallet(clean);
        state.vaultBlob = null;
        state.wallets = clean;
        state.unlocked = true;
        state.selectedWallets = new Set(clean.map((wallet) => wallet.id));
        state.fund.selected = new Set(clean.filter((wallet) => !wallet.main).map((wallet) => wallet.id));
        state.selectionInitialized = true;
        await saveWalletList();
        resumeTasks();
        setModalLocked(false);
        closeModal();
        updateVaultUI();
        renderAll();
        refreshBalances(true);
        toast(`Yedek açıldı · ${clean.length} cüzdan`, 'good');
      }
    } catch (error) {
      showModalError(error.code === 'WRONG_PASSWORD' ? 'Parola yanlış' : error.message || 'Yedek açılamadı');
    }
  });
}

/* ---------------------------------------------------------------- balances */

async function refreshBalances(force = false) {
  if (!state.unlocked || !state.wallets.length) return;
  const targets = state.wallets.filter((wallet) => {
    const cached = state.balances[`${state.chain}:${wallet.address.toLowerCase()}`];
    return force || !cached || Date.now() - cached.at > 12000;
  });
  await refreshBalancesFor(targets);
}

async function refreshBalancesFor(wallets, chainKey = state.chain) {
  if (!state.unlocked || !wallets.length) return;
  const chain = chainKey;
  const calls = wallets.map((wallet) => ['eth_getBalance', [wallet.address, 'latest']]);
  try {
    const results = await rpcBatch(chain, calls);
    results.forEach((item, index) => {
      if (item && 'result' in item && typeof item.result === 'string') {
        state.balances[`${chain}:${wallets[index].address.toLowerCase()}`] = {
          wei: BigInt(item.result),
          at: Date.now(),
        };
      }
    });
    updateBalanceEls();
  } catch {
    // A balance read failing is not worth interrupting the user.
  }
}

async function refreshFundBalances(force = false) {
  if (!state.unlocked || !state.wallets.length) return;
  const chainKey = state.fund.chain;
  const targets = state.wallets.filter((wallet) => {
    const cached = state.balances[`${chainKey}:${wallet.address.toLowerCase()}`];
    return force || !cached || Date.now() - cached.at > 12000;
  });
  await refreshBalancesFor(targets, chainKey);
  renderFundPanel();
}

function updateBalanceEls() {
  document.querySelectorAll('[data-balance]').forEach((node) => {
    const address = node.getAttribute('data-balance')?.toLowerCase();
    const chainKey = node.getAttribute('data-balance-chain') || state.chain;
    const cfg = CHAINS[chainKey] || CHAINS[state.chain];
    const record = address ? state.balances[`${chainKey}:${address}`] : null;
    node.textContent = record ? formatNative(record.wei, 5) : '—';
    node.classList.toggle('balance-low', Boolean(record && record.wei === 0n));
    node.classList.toggle('balance-good', Boolean(record && record.wei > 0n));
    node.setAttribute('title', record ? `${formatNative(record.wei, 8)} ${cfg.native}` : 'Bakiye henüz okunmadı');
  });
}

/* ---------------------------------------------------------------- rendering */

let signalsSection = null;

function setView(name, { push = true } = {}) {
  const view = VIEWS.includes(name) ? name : 'wallets';
  state.view = view;
  const altView = view === 'solana' || view === 'bitcoin';
  if ($('evmChainSelectWrap')) $('evmChainSelectWrap').hidden = altView;
  if ($('solChainChip')) $('solChainChip').hidden = view !== 'solana';
  if ($('btcChainChip')) $('btcChainChip').hidden = view !== 'bitcoin';
  if ($('headerGas')) $('headerGas').hidden = altView;
  document.querySelectorAll('.view').forEach((section) => {
    section.hidden = section.dataset.view !== view;
  });
  document.querySelectorAll('.mainnav [data-view-link]').forEach((button) => {
    button.classList.toggle('on', button.dataset.viewLink === view);
  });
  if (push && location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'history') renderHistory();
  if (view === 'signals') signalsSection?.onShow();
  if (view === 'bot') {
    renderBotChains();
    renderBotWallets();
    refreshBalances();
    refreshGasLive();
  }
  if (view === 'wallets') {
    renderFundPanel();
    refreshBalances();
    refreshFundBalances();
    refreshFundSuggestion({ fill: false });
    refreshGasLive();
  }
  if (view === 'solana') {
    renderSolWallets();
    renderSolBotWallets();
    renderSolProbe();
    renderSolTasks(true);
    refreshSolBalances();
    getSolKit().catch(() => {});
  }
  if (view === 'bitcoin') btcOnShow();
}

function renderAll() {
  renderWallets();
  renderFundPanel();
  renderBotChains();
  renderBotWallets();
  renderTasks(true);
  renderProbe();
  renderHistory();
  updateVaultUI();
  updateArmSummary();
  updateRunBar();
  updateBalanceEls();
  renderSolWallets();
  renderSolBotWallets();
  renderSolProbe();
  renderSolTasks(true);
  updateSolArmSummary();
  updateSolLiveHeader();
  updateSolBalanceEls();
  $('nativeSym').textContent = CHAINS[state.chain].native;
}

function renderWallets() {
  $('walletCount').textContent = String(state.wallets.length);
  const grid = $('walletGrid');
  const empty = $('walletEmpty');
  if (!state.unlocked) {
    grid.innerHTML = '';
    empty.hidden = false;
    empty.querySelector('h3').textContent = 'Eski kasa kilitli';
    empty.querySelector('p').textContent = 'Önceki sürümde kalan cüzdanlar için parolanı bir kez gir; yeni sisteme taşınsın.';
    $('genWalletEmptyBtn').textContent = 'Eski kasayı aç';
    return;
  }
  if (!state.wallets.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    empty.querySelector('h3').textContent = 'İlk cüzdanın seni bekliyor';
    empty.querySelector('p').textContent = 'Tek tıkla sıfır bir cüzdan üret. Anahtarı yalnızca sende kalır; istersen MetaMask’e aktarırsın.';
    $('genWalletEmptyBtn').textContent = 'Cüzdan üret';
    return;
  }
  empty.hidden = true;
  const chain = CHAINS[state.chain];
  const list = orderedWallets(state.wallets);
  grid.innerHTML = list.map((wallet, index) => {
    const record = state.balances[`${state.chain}:${wallet.address.toLowerCase()}`];
    const balance = record ? formatNative(record.wei, 5) : '—';
    const low = record && record.wei === 0n;
    const isMain = Boolean(wallet.main);
    const layerBadge = !isMain && wallet.layer ? `<span class="wallet-badge layer">K${wallet.layer}</span>` : '';
    return `
      <article class="wallet-card ${isMain ? 'is-main' : ''}" data-wallet-id="${escapeHtml(wallet.id)}">
        <div class="wallet-top">
          <span class="wallet-index">#${String(index + 1).padStart(2, '0')}</span>
          <span class="wallet-name" title="${escapeHtml(wallet.name)}">${escapeHtml(wallet.name)}</span>
          ${isMain ? '<span class="wallet-badge main">ANA</span>' : layerBadge}
          <button type="button" class="icon-btn" data-waction="copy" title="Adresi kopyala" aria-label="Adresi kopyala">
            <svg class="ico"><use href="#i-copy"></use></svg>
          </button>
        </div>
        <div class="wallet-addr">
          <code title="${escapeHtml(wallet.address)}">${shortAddress(wallet.address, 8, 6)}</code>
        </div>
        <div class="wallet-balance">
          <b class="${low ? 'balance-low' : ''}" data-balance="${escapeHtml(wallet.address)}">${balance}</b>
          <span>${chain.native}</span>
          <button type="button" class="icon-btn refresh-mini" data-waction="balance" title="Bakiyeyi yenile" aria-label="Bakiyeyi yenile">
            <svg class="ico"><use href="#i-refresh"></use></svg>
          </button>
        </div>
        <div class="wallet-actions">
          <button type="button" class="btn btn-soft btn-sm" data-waction="key">
            <svg class="ico"><use href="#i-key"></use></svg> Anahtar
          </button>
          ${isMain ? '' : `<button type="button" class="btn btn-soft btn-sm" data-waction="main">
            <svg class="ico"><use href="#i-star"></use></svg> Ana yap
          </button>`}
          <button type="button" class="btn btn-soft btn-sm" data-waction="delete">
            <svg class="ico"><use href="#i-trash"></use></svg> Sil
          </button>
        </div>
      </article>
    `;
  }).join('');
  updateBalanceEls();
}

function renderBotChains() {
  const container = $('botChains');
  if (!container) return;
  container.innerHTML = CHAIN_ORDER.map((key) => {
    const chain = CHAINS[key];
    const active = key === state.chain;
    return `
      <button type="button" class="chain-card ${active ? 'on' : ''}" data-chain="${key}" title="${escapeHtml(chain.name)}">
        <span class="dot" style="--chain-color:${chain.color}"></span>
        <b>${escapeHtml(chain.short)}</b>
        <small>${chain.native}</small>
        <svg class="ico"><use href="#i-check"></use></svg>
      </button>
    `;
  }).join('');
}

function renderBotWallets() {
  const list = $('botWalletList');
  const empty = $('botWalletEmpty');
  if (!state.unlocked) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.querySelector('p').textContent = 'Önce eski kasa parolanı bir kez gir.';
    $('botGenWalletBtn').textContent = 'Eski kasayı aç';
    return;
  }
  if (!state.wallets.length) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.querySelector('p').textContent = 'Henüz cüzdanın yok.';
    $('botGenWalletBtn').textContent = 'Hemen bir tane üret';
    updateSelectionCount();
    return;
  }
  empty.hidden = true;
  list.innerHTML = orderedWallets(state.wallets).map((wallet) => {
    const on = state.selectedWallets.has(wallet.id);
    const record = state.balances[`${state.chain}:${wallet.address.toLowerCase()}`];
    const balance = record ? formatNative(record.wei, 5) : '—';
    return `
      <label class="pick-row ${on ? 'on' : ''}">
        <input type="checkbox" data-pick="${escapeHtml(wallet.id)}" ${on ? 'checked' : ''}>
        <span class="pick-addr">${shortAddress(wallet.address, 8, 6)}</span>
        <span class="pick-name">${wallet.main ? '<span class="wallet-badge main">ANA</span> ' : ''}${escapeHtml(wallet.name)}</span>
        <span class="pick-bal" data-balance="${escapeHtml(wallet.address)}">${balance}</span>
      </label>
    `;
  }).join('');
  updateSelectionCount();
  updateBalanceEls();
}

function updateSelectionCount() {
  const valid = [...state.selectedWallets].filter((id) => state.wallets.some((wallet) => wallet.id === id));
  $('selCount').textContent = `${valid.length} cüzdan seçili`;
  renderGasPanels();
}

/* ---------------------------------------------------------------- funding */
// The first wallet is the main wallet; it pays the per-wallet gas top-ups.
// Funding quotes and sends one native transfer per selected wallet, with
// sequential nonces so a 50-wallet distribution lands in order.

function fundTargets() {
  return orderedWallets(state.wallets).filter((wallet) => !wallet.main && state.fund.selected.has(wallet.id));
}

function fundAmountWei() {
  try {
    return parseUnits($('fundAmount').value || '0');
  } catch {
    return null;
  }
}

function renderMainWalletBox() {
  const box = $('mainWalletBox');
  if (!box) return;
  const main = state.wallets.find((wallet) => wallet.main);
  if (!main) {
    box.innerHTML = '<span class="fund-label">Ana cüzdan</span><p class="fund-main-empty">Henüz cüzdan yok. Bir cüzdan üretince ana cüzdan olur ve fonlamayı o yapar.</p>';
    return;
  }
  const chain = CHAINS[state.fund.chain];
  const record = state.balances[`${state.fund.chain}:${main.address.toLowerCase()}`];
  const balance = record ? formatNative(record.wei, 5) : '—';
  box.innerHTML = `
    <div class="fund-main-top">
      <span class="wallet-badge main">ANA CÜZDAN</span>
      <button type="button" class="icon-btn" data-fund-action="copy-main" title="Adresi kopyala" aria-label="Ana cüzdan adresini kopyala">
        <svg class="ico"><use href="#i-copy"></use></svg>
      </button>
    </div>
    <code class="fund-main-addr" title="${escapeHtml(main.address)}">${shortAddress(main.address, 10, 8)}</code>
    <div class="fund-main-balance">
      <b>${balance}</b><span>${chain.native}</span>
      <small>${chain.short} bakiyesi</small>
    </div>
    <p class="fund-main-note">Fonlama bu cüzdandan yapılır. Başka bir cüzdanı ana yapmak için aşağıdaki listeden “Ana yap”a bas.</p>
  `;
}

function renderFundChains() {
  const container = $('fundChains');
  if (!container) return;
  container.innerHTML = CHAIN_ORDER.map((key) => {
    const chain = CHAINS[key];
    const active = key === state.fund.chain;
    return `
      <button type="button" class="fund-chain ${active ? 'on' : ''}" data-fund-chain="${key}" title="${escapeHtml(chain.name)}">
        <span class="dot" style="--chain-color:${chain.color}"></span>
        <b>${escapeHtml(chain.short)}</b>
        <small>${chain.native}</small>
      </button>
    `;
  }).join('');
}

function renderFundLayers() {
  const container = $('fundLayers');
  if (!container) return;
  const nonMain = state.wallets.filter((wallet) => !wallet.main);
  const groups = layerGroups(state.wallets);
  const singles = nonMain.filter((wallet) => !wallet.layer).length;
  if (!nonMain.length) {
    container.innerHTML = '';
    return;
  }
  const chips = [
    `<button type="button" class="layer-chip ${state.fund.filter === 'all' ? 'on' : ''}" data-fund-layer="all">Tümü <small>${nonMain.length}</small></button>`,
    ...groups.map((group) => `<button type="button" class="layer-chip ${state.fund.filter === String(group.layer) ? 'on' : ''}" data-fund-layer="${group.layer}">Katman ${group.layer} <small>${group.wallets.length}</small></button>`),
  ];
  if (singles) {
    chips.push(`<button type="button" class="layer-chip ${state.fund.filter === '0' ? 'on' : ''}" data-fund-layer="0">Tekliler <small>${singles}</small></button>`);
  }
  container.innerHTML = chips.join('');
}

function renderFundWalletList() {
  const container = $('fundWalletList');
  if (!container) return;
  const chain = CHAINS[state.fund.chain];
  const list = orderedWallets(state.wallets).filter((wallet) => !wallet.main);
  if (!list.length) {
    container.innerHTML = '<p class="fund-empty">Ana cüzdanın dışında cüzdan yok. “Toplu cüzdan aç”tan bir sayı seç.</p>';
    return;
  }
  container.innerHTML = list.map((wallet) => {
    const on = state.fund.selected.has(wallet.id);
    const record = state.balances[`${state.fund.chain}:${wallet.address.toLowerCase()}`];
    const balance = record ? formatNative(record.wei, 5) : '—';
    return `
      <label class="fund-wallet ${on ? 'on' : ''}">
        <input type="checkbox" data-fund-pick="${escapeHtml(wallet.id)}" ${on ? 'checked' : ''}>
        <span class="fund-wallet-name">${wallet.layer ? `<span class="wallet-badge layer">K${wallet.layer}</span>` : ''}${escapeHtml(wallet.name)}</span>
        <span class="fund-wallet-addr">${shortAddress(wallet.address, 6, 4)}</span>
        <span class="fund-wallet-bal" data-balance="${escapeHtml(wallet.address)}" data-balance-chain="${state.fund.chain}">${balance} ${chain.native}</span>
      </label>
    `;
  }).join('');
  updateBalanceEls();
}

function updateFundSummary() {
  const targets = fundTargets();
  const chain = CHAINS[state.fund.chain];
  const amountWei = fundAmountWei();
  const amountText = amountWei === null ? '—' : formatNative(amountWei, 6);
  const totalWei = amountWei === null ? null : amountWei * BigInt(targets.length);
  const totalText = totalWei === null ? '—' : formatNative(totalWei, 6);
  const summary = $('fundSummary');
  if (summary) {
    if (!state.wallets.some((wallet) => wallet.main)) {
      summary.innerHTML = '<b>Önce ana cüzdanı oluştur</b><small>Yeni cüzdan üret; ilk cüzdan ana cüzdan olur.</small>';
    } else if (!targets.length) {
      summary.innerHTML = '<b>Fonlanacak cüzdan seç</b><small>Bir katman seç veya listeden işaretle.</small>';
    } else if (amountWei === null || amountWei <= 0n) {
      summary.innerHTML = `<b>Geçerli bir miktar gir</b><small>${targets.length} cüzdan seçili · ${chain.native}</small>`;
    } else {
      summary.innerHTML = `<b>${targets.length} cüzdan</b> × ${amountText} ${chain.native} = <b>${totalText} ${chain.native}</b> <small>+ dağıtım gası</small>`;
    }
  }
  const count = $('fundSelCount');
  if (count) count.textContent = `${targets.length} seçili`;
  const button = $('fundBtn');
  if (button) {
    button.disabled = state.fund.running || state.fund.quoting || !targets.length || amountWei === null || amountWei <= 0n;
    button.textContent = state.fund.running ? 'Dağıtım sürüyor…' : state.fund.quoting ? 'Hesaplanıyor…' : 'Seçili cüzdanları fonla';
  }
  renderGasPanels();
}

function applyFundSuggestionLabel() {
  const node = $('fundSuggest');
  if (!node) return;
  const suggestion = state.fund.suggestion;
  if (!suggestion || suggestion.chain !== state.fund.chain) {
    node.textContent = 'Önerilen tutarı getir';
    return;
  }
  node.textContent = `Önerilen: ${formatNative(suggestion.wei, 6)} ${CHAINS[state.fund.chain].native} · canlı gas · kullan`;
}

async function refreshFundSuggestion({ force = false, fill = true, quiet = false } = {}) {
  if (!state.unlocked || !state.wallets.length) return;
  const chainKey = state.fund.chain;
  if (!force && state.fund.suggestion?.chain === chainKey) {
    applyFundSuggestionLabel();
    return;
  }
  const label = $('fundSuggest');
  if (label && !quiet) label.textContent = 'Önerilen hesaplanıyor…';
  try {
    const feeInputs = await getFeeInputs(chainKey);
    const fees = resolveFees(chainKey, feeInputs);
    state.fund.suggestion = {
      chain: chainKey,
      wei: suggestedFundingWei(chainKey, feeInputs, { maxFeeWei: fees?.maxFeePerGas || 0n }),
      at: Date.now(),
    };
  } catch {
    state.fund.suggestion = { chain: chainKey, wei: suggestedFundingWei(chainKey, {}) };
  }
  applyFundSuggestionLabel();
  if (fill && !state.fund.amountTouched) {
    $('fundAmount').value = formatUnits(state.fund.suggestion.wei, 18);
    updateFundSummary();
  }
  renderGasPanels();
}

function renderFundPanel() {
  if (!state.unlocked) {
    if ($('fundCard')) $('fundCard').hidden = true;
    return;
  }
  if ($('fundCard')) $('fundCard').hidden = false;
  state.fund.selected = new Set([...state.fund.selected].filter((id) => state.wallets.some((wallet) => wallet.id === id && !wallet.main)));
  renderMainWalletBox();
  renderFundChains();
  renderFundLayers();
  renderFundWalletList();
  renderGasPanels();
  updateFundSummary();
  renderFundRun();
}

function setFundChain(key) {
  if (!CHAINS[key] || key === 'solana') return;
  state.fund.chain = key;
  state.fund.suggestion = null;
  state.fund.amountTouched = false;
  $('fundAmount').value = '';
  renderFundPanel();
  refreshGasLive({ force: true });
  refreshFundBalances(true);
}

function setFundLayer(value) {
  const nonMain = state.wallets.filter((wallet) => !wallet.main);
  let chosen;
  if (value === 'all') chosen = nonMain;
  else if (value === '0') chosen = nonMain.filter((wallet) => !wallet.layer);
  else chosen = nonMain.filter((wallet) => wallet.layer === Number(value));
  state.fund.selected = new Set(chosen.map((wallet) => wallet.id));
  state.fund.filter = value;
  renderFundLayers();
  renderFundWalletList();
  updateFundSummary();
}

function fundStatusLabel(status) {
  if (status === 'confirmed') return 'Onaylandı';
  if (status === 'sent') return 'Gönderildi';
  if (status === 'failed') return 'Hata';
  return 'Sırada';
}

function renderFundRun() {
  const box = $('fundProgress');
  if (!box) return;
  const run = state.fund.run;
  if (!run) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const chain = CHAINS[run.chain];
  const counts = runCounts(run.entries);
  const finished = !state.fund.running;
  const headline = state.fund.running
    ? 'Dağıtım sürüyor…'
    : counts.confirmed === counts.total
      ? 'Tamamlandı'
      : counts.failed ? 'Bazıları başarısız' : 'Bitti';
  box.innerHTML = `
    <div class="fund-run-head">
      <div>
        <b>${counts.confirmed}/${counts.total} cüzdan fonlandı</b>
        <small>${chain.short} · ${formatNative(BigInt(run.amountWei), 6)} ${chain.native} / cüzdan</small>
      </div>
      <span class="fund-run-status ${state.fund.running ? 'live' : counts.failed ? 'warn' : 'good'}">${headline}</span>
    </div>
    <div class="fund-run-rows">
      ${run.entries.map((entry) => `
        <div class="fund-run-row">
          <span class="fund-run-dot ${entry.status}"></span>
          <span class="fund-run-addr">${shortAddress(entry.address, 8, 6)}</span>
          <span class="fund-run-note">${escapeHtml(entry.note || fundStatusLabel(entry.status))}</span>
          ${entry.txHash ? `<a class="fund-run-tx" href="${explorerTx(run.chain, entry.txHash)}" target="_blank" rel="noopener">tx <svg class="ico"><use href="#i-out"></use></svg></a>` : ''}
        </div>
      `).join('')}
    </div>
    ${finished && run.entries.some((entry) => entry.status === 'failed' || entry.status === 'queued')
      ? '<div class="fund-run-foot"><button type="button" class="btn btn-soft btn-sm" data-fund-action="retry">Gönderilmeyenleri tekrar dene</button></div>'
      : ''}
  `;
}

async function retryFunding() {
  const run = state.fund.run;
  if (!run || state.fund.running) return;
  const ids = [];
  for (const entry of run.entries) {
    if (entry.status === 'confirmed') continue;
    if (entry.status === 'queued') {
      ids.push(entry.walletId);
      continue;
    }
    if (entry.status === 'failed') {
      if (entry.txHash) {
        try {
          const receipt = await rpc(run.chain, 'eth_getTransactionReceipt', [entry.txHash]);
          if (receipt && BigInt(receipt.status) === 1n) {
            entry.status = 'confirmed';
            entry.note = 'Onaylandı';
            continue;
          }
        } catch {
          // If the receipt cannot be read, offer the retry.
        }
      }
      ids.push(entry.walletId);
    }
  }
  renderFundRun();
  const targets = ids.filter((id) => state.wallets.some((wallet) => wallet.id === id));
  if (!targets.length) return toast('Tekrar denenecek cüzdan yok.');
  state.fund.selected = new Set(targets);
  state.fund.filter = 'custom';
  renderFundPanel();
  openFundModal();
}

async function estimateFunding(chainKey, main, targets, amountWei) {
  const feeInputs = await getFeeInputs(chainKey);
  if (!feeInputs) throw new Error('Gas verisi alınamadı');
  const fees = resolveFees(chainKey, feeInputs);
  if (!fees) throw new Error('Gas ücreti çok düşük veya geçersiz');
  let gasLimit = 30000n;
  try {
    const gasHex = await rpc(chainKey, 'eth_estimateGas', [{
      from: main.address,
      to: targets[0].address,
      value: hexValue(amountWei),
    }]);
    gasLimit = (BigInt(gasHex) * 11n) / 10n + 2000n;
  } catch {
    // A plain native transfer is 21000 gas; keep a buffer when the node
    // refuses to estimate for an empty balance.
  }
  const maxFeePerGas = fees.type === 2 ? fees.maxFeePerGas : fees.gasPrice;
  const split = quoteFunding({ count: targets.length, amountWei, gasLimit, maxFeePerGas });
  const balanceHex = await rpc(chainKey, 'eth_getBalance', [main.address, 'latest']);
  const balance = BigInt(balanceHex);
  return {
    chain: chainKey,
    main,
    targets,
    amountWei,
    gasLimit,
    fees,
    maxFeePerGas,
    ...split,
    balance,
    ok: balance >= split.total,
  };
}

async function openFundModal() {
  if (!state.unlocked) return;
  if (state.fund.running || state.fund.quoting) return;
  const main = state.wallets.find((wallet) => wallet.main);
  if (!main) return toast('Önce bir cüzdan üret; ilk cüzdan ana cüzdan olur.', 'bad');
  const targets = fundTargets();
  if (!targets.length) return toast('Fonlanacak cüzdan seç.', 'bad');
  const amountWei = fundAmountWei();
  if (amountWei === null || amountWei <= 0n) return toast('Geçerli bir miktar gir.', 'bad');
  state.fund.quoting = true;
  updateFundSummary();
  let quote;
  try {
    quote = await estimateFunding(state.fund.chain, main, targets, amountWei);
  } catch (error) {
    state.fund.quoting = false;
    updateFundSummary();
    return toast(error.message || 'Fonlama hesaplanamadı', 'bad');
  }
  state.fund.quoting = false;
  updateFundSummary();
  const chain = CHAINS[quote.chain];
  const amountText = formatNative(quote.amountWei, 6);
  const amountTotalText = formatNative(quote.amountTotal, 6);
  const feeTotalText = formatNative(quote.feeTotal, 6);
  const totalText = formatNative(quote.total, 6);
  const balanceText = formatNative(quote.balance, 6);
  const shortfall = quote.total > quote.balance ? quote.total - quote.balance : 0n;
  openModal(`
    <h2>${quote.targets.length} cüzdanı fonla</h2>
    <p class="modal-lede">${escapeHtml(shortAddress(main.address, 8, 6))} ana cüzdanından ${quote.targets.length} cüzdana ${amountText} ${chain.native} gönderilecek.</p>
    <div class="fund-quote">
      <div><span>Cüzdan başına</span><b>${amountText} ${chain.native}</b></div>
      <div><span>Dağıtılacak toplam</span><b>${amountTotalText} ${chain.native}</b></div>
      <div><span>Ağ ücreti (${quote.targets.length} işlem)</span><b>~${feeTotalText} ${chain.native}</b></div>
      <div><span>Gas fiyatı</span><b>${formatGweiValue(effectiveGwei(quote.fees))} gwei · ${customGasGwei() > 0 ? 'kendi değerin' : GAS_TIER_NAMES[state.prefs.gasBoost] || 'Standart'}</b></div>
      <div class="total"><span>Ana cüzdandan çıkacak</span><b>~${totalText} ${chain.native}</b></div>
      <div><span>Ana cüzdan bakiyesi</span><b>${balanceText} ${chain.native}</b></div>
    </div>
    ${quote.ok ? '' : `<div class="key-warning">Bakiye yetersiz. Ana cüzdana en az ${formatNative(shortfall, 6)} ${chain.native} daha gönder.</div>`}
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-primary" id="fundConfirm" ${quote.ok ? '' : 'disabled'}>Dağıt</button>
    </div>
    <p class="modal-note">Bu tutar yalnızca gas içindir; ücretli mintte mint fiyatını da ekle. İşlemler ana cüzdanın sırasıyla gönderilir. Onaylamadan önce ağı ve tutarı kontrol et.</p>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  if (quote.ok) {
    $('fundConfirm').addEventListener('click', () => {
      closeModal();
      runFunding(quote);
    });
  }
}

async function sendRawWithRetry(chainKey, raw) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await rpcVia(chainKey, 'eth_sendRawTransaction', [raw], false);
      return;
    } catch (error) {
      const reason = String(error.message || '');
      if (/already known|known transaction|nonce too low/i.test(reason)) return;
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }
  throw lastError || new Error('İşlem gönderilemedi');
}

async function runFunding(quote) {
  if (state.fund.running) return;
  state.fund.running = true;
  updateFundSummary();
  const chain = CHAINS[quote.chain];
  let nonce;
  try {
    const nonceHex = await rpc(quote.chain, 'eth_getTransactionCount', [quote.main.address, 'pending']);
    nonce = Number(BigInt(nonceHex));
  } catch (error) {
    state.fund.running = false;
    renderFundPanel();
    return toast(error.message || 'Ana cüzdan nonce bilgisi alınamadı', 'bad');
  }
  const run = {
    id: rid(),
    chain: quote.chain,
    amountWei: quote.amountWei.toString(),
    startedAt: Date.now(),
    finished: false,
    entries: quote.targets.map((wallet) => ({
      walletId: wallet.id,
      address: wallet.address,
      status: 'queued',
      note: 'Sırada',
      txHash: null,
    })),
  };
  state.fund.run = run;
  state.fund.running = true;
  renderFundPanel();
  addLog({
    kind: 'info', scope: 'fund', chain: quote.chain,
    message: `Fonlama başladı · ${run.entries.length} cüzdan · ${formatNative(quote.amountWei, 6)} ${chain.native} / cüzdan`,
  });
  const signer = new ethers.Wallet(quote.main.privateKey);
  for (let index = 0; index < run.entries.length; index += 1) {
    if (run !== state.fund.run) return;
    const entry = run.entries[index];
    entry.note = 'İmzalanıyor';
    renderFundRun();
    try {
      const tx = buildFundingTx({
        to: entry.address,
        valueWei: quote.amountWei,
        gasLimit: quote.gasLimit,
        nonce: nonce + index,
        chainId: chain.id,
        fees: quote.fees,
      });
      const raw = await signer.signTransaction(tx);
      entry.txHash = ethers.keccak256(raw);
      entry.note = 'Gönderiliyor';
      renderFundRun();
      await sendRawWithRetry(quote.chain, raw);
      entry.status = 'sent';
      entry.note = 'Gönderildi';
      addLog({
        kind: 'good', scope: 'fund', chain: quote.chain,
        message: `${shortAddress(entry.address)} · ${formatNative(quote.amountWei, 6)} ${chain.native} fonlandı`,
        txHash: entry.txHash,
      });
    } catch (error) {
      entry.status = 'failed';
      entry.note = (revertReason(error) || error.message || 'İşlem gönderilemedi').slice(0, 100);
      addLog({
        kind: 'bad', scope: 'fund', chain: quote.chain,
        message: `${shortAddress(entry.address)} · fonlama başarısız · ${entry.note}`,
      });
      for (let rest = index + 1; rest < run.entries.length; rest += 1) {
        run.entries[rest].note = 'Gönderilmedi · tekrar dene';
      }
      break;
    }
    renderFundRun();
  }
  await trackFundingReceipts(run);
}

async function trackFundingReceipts(run) {
  const startedAt = Date.now();
  while (run === state.fund.run && Date.now() - startedAt < 240000) {
    const pending = run.entries.filter((entry) => entry.status === 'sent');
    if (!pending.length) break;
    try {
      const results = await rpcBatch(run.chain, pending.map((entry) => ['eth_getTransactionReceipt', [entry.txHash]]));
      results.forEach((item, index) => {
        const entry = pending[index];
        const receipt = item && item.result;
        if (!receipt) return;
        const ok = BigInt(receipt.status) === 1n;
        entry.status = ok ? 'confirmed' : 'failed';
        entry.note = ok ? 'Onaylandı' : 'İşlem geri döndü';
        if (ok) entry.confirmedAt = Date.now();
      });
    } catch {
      // Keep the entries pending; the next pass retries.
    }
    renderFundRun();
    if (run.entries.every((entry) => entry.status !== 'sent')) break;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  if (run !== state.fund.run) return;
  run.entries.forEach((entry) => {
    if (entry.status === 'sent') entry.note = 'Onay bekleniyor';
  });
  run.finished = true;
  state.fund.running = false;
  renderFundPanel();
  const counts = runCounts(run.entries);
  const chain = CHAINS[run.chain];
  addLog({
    kind: counts.confirmed > 0 ? 'good' : 'warn', scope: 'fund', chain: run.chain,
    message: `Fonlama bitti · ${counts.confirmed}/${counts.total} onaylandı · ${formatNative(BigInt(run.amountWei), 6)} ${chain.native} / cüzdan`,
  });
  toast(`Fonlama bitti · ${counts.confirmed}/${counts.total} cüzdan onaylandı.`, counts.confirmed === counts.total ? 'good' : 'neutral');
  refreshBalances(true);
  refreshFundBalances(true);
}

/* ---------------------------------------------------------------- Solana wallets */

function solWalletCountText() {
  return `${state.solWallets.length} cüzdan`;
}

function updateSolVaultCount() {
  const node = $('solWalletCount');
  if (node) node.textContent = String(state.solWallets.length);
}

function renderSolWallets() {
  updateSolVaultCount();
  const grid = $('solWalletGrid');
  const empty = $('solWalletEmpty');
  if (!grid) return;
  if (!state.solWallets.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  grid.innerHTML = state.solWallets.map((wallet, index) => {
    const record = state.solBalances[wallet.address];
    const balance = record ? formatSol(record.lamports, 5) : '—';
    const low = record && record.lamports === 0n;
    return `
      <article class="wallet-card" data-sol-wallet-id="${escapeHtml(wallet.id)}">
        <div class="wallet-top">
          <span class="wallet-index sol-index">SOL ${String(index + 1).padStart(2, '0')}</span>
          <span class="wallet-name" title="${escapeHtml(wallet.name)}">${escapeHtml(wallet.name)}</span>
          <button type="button" class="icon-btn" data-solaction="copy" title="Adresi kopyala" aria-label="Adresi kopyala">
            <svg class="ico"><use href="#i-copy"></use></svg>
          </button>
        </div>
        <div class="wallet-addr">
          <code title="${escapeHtml(wallet.address)}">${shortAddress(wallet.address, 4, 4)}</code>
        </div>
        <div class="wallet-balance">
          <b class="${low ? 'balance-low' : ''}" data-sol-balance="${escapeHtml(wallet.address)}">${balance}</b>
          <span>SOL</span>
          <button type="button" class="icon-btn refresh-mini" data-solaction="balance" title="Bakiyeyi yenile" aria-label="Bakiyeyi yenile">
            <svg class="ico"><use href="#i-refresh"></use></svg>
          </button>
        </div>
        <div class="wallet-actions">
          <button type="button" class="btn btn-soft btn-sm" data-solaction="key">
            <svg class="ico"><use href="#i-key"></use></svg> Anahtar
          </button>
          <button type="button" class="btn btn-soft btn-sm" data-solaction="delete">
            <svg class="ico"><use href="#i-trash"></use></svg> Sil
          </button>
        </div>
      </article>
    `;
  }).join('');
  updateSolBalanceEls();
}

function renderSolBotWallets() {
  const list = $('solBotWalletList');
  const empty = $('solBotWalletEmpty');
  if (!list) return;
  if (!state.solWallets.length) {
    list.innerHTML = '';
    empty.hidden = false;
    updateSolSelectionCount();
    return;
  }
  empty.hidden = true;
  list.innerHTML = state.solWallets.map((wallet) => {
    const on = state.solSelected.has(wallet.id);
    const record = state.solBalances[wallet.address];
    const balance = record ? formatSol(record.lamports, 4) : '—';
    return `
      <label class="pick-row ${on ? 'on' : ''}">
        <input type="checkbox" data-sol-pick="${escapeHtml(wallet.id)}" ${on ? 'checked' : ''}>
        <span class="pick-addr">${shortAddress(wallet.address, 4, 4)}</span>
        <span class="pick-name">${escapeHtml(wallet.name)}</span>
        <span class="pick-bal" data-sol-balance="${escapeHtml(wallet.address)}">${balance}</span>
      </label>
    `;
  }).join('');
  updateSolSelectionCount();
  updateSolBalanceEls();
}

function updateSolSelectionCount() {
  const valid = [...state.solSelected].filter((id) => state.solWallets.some((wallet) => wallet.id === id));
  const node = $('solSelCount');
  if (node) node.textContent = `${valid.length} cüzdan seçili`;
}

async function solGenerateWallet() {
  try {
    const kit = await getSolKit();
    const created = kit.generateWallet();
    const entry = {
      id: rid(),
      name: `Solana ${state.solWallets.length + 1}`,
      address: created.address,
      secretKey: created.secretKey,
      createdAt: new Date().toISOString(),
    };
    state.solWallets.push(entry);
    state.solSelected.add(entry.id);
    saveSolWallets();
    addSolLog({ kind: 'info', message: `Yeni Solana cüzdanı üretildi · ${shortAddress(entry.address, 4, 4)}` });
    renderSolWallets();
    renderSolBotWallets();
    updateSolArmSummary();
    refreshSolBalancesFor([entry]);
    toast('Sıfır Solana cüzdanı üretildi. Adresine SOL gönderebilirsin.', 'good');
  } catch (error) {
    toast(error.message || 'Solana cüzdanı üretilemedi', 'bad');
  }
}

function showSolImportModal() {
  openModal(`
    <h2>Solana anahtarı içe aktar</h2>
    <p class="modal-lede">Phantom, Backpack veya başka bir cüzdandan aldığın gizli anahtarı yapıştır. Base58 metin veya JSON dizi olabilir. Anahtar yalnızca bu tarayıcıda saklanır.</p>
    <form id="solImportForm" autocomplete="off">
      <label class="field"><span>Gizli anahtar</span>
        <textarea id="solImportSecret" rows="3" placeholder="Base58 gizli anahtar veya [1,2,3,…]" spellcheck="false"></textarea>
      </label>
      <label class="field"><span>İsim <small>opsiyonel</small></span>
        <input id="solImportName" type="text" placeholder="Örn. Solana 1">
      </label>
      <div class="modal-error" id="solImportError"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
        <button type="submit" class="btn btn-primary">İçe aktar</button>
      </div>
    </form>
    <div class="modal-note">Anahtarını bu ekranın dışında kimseyle paylaşma. Site anahtarı hiçbir isteğe eklemez.</div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solImportForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = $('solImportSecret').value.trim();
    const name = $('solImportName').value.trim();
    if (!raw) { $('solImportError').textContent = 'Anahtar gir'; return; }
    try {
      const kit = await getSolKit();
      const wallet = kit.importWallet(raw);
      if (state.solWallets.some((item) => item.address === wallet.address)) {
        $('solImportError').textContent = 'Bu cüzdan zaten listede';
        return;
      }
      const entry = {
        id: rid(),
        name: name || `Solana ${state.solWallets.length + 1}`,
        address: wallet.address,
        secretKey: wallet.secretKey,
        createdAt: new Date().toISOString(),
      };
      state.solWallets.push(entry);
      state.solSelected.add(entry.id);
      saveSolWallets();
      addSolLog({ kind: 'info', message: `Solana cüzdanı içe aktarıldı · ${shortAddress(entry.address, 4, 4)}` });
      closeModal();
      renderSolWallets();
      renderSolBotWallets();
      updateSolArmSummary();
      refreshSolBalancesFor([entry]);
      toast('Solana cüzdanı içe aktarıldı.', 'good');
    } catch {
      $('solImportError').textContent = 'Anahtar okunamadı. Base58 gizli anahtar veya JSON dizi gir.';
    }
  });
}

function showSolKeyModal(wallet) {
  openModal(`
    <h2>${escapeHtml(wallet.name)}</h2>
    <p class="modal-lede">Solana gizli anahtarı. Bu anahtara sahip olan kişi cüzdandaki her şeye sahip olur.</p>
    <div class="key-warning">Bu ekranı başkalarının göremeyeceği bir yerde aç. Anahtarı hiçbir mesajda paylaşma.</div>
    <div class="key-box">
      <code id="solKeyValue">${escapeHtml(wallet.secretKey)}</code>
      <button type="button" class="icon-btn" id="solKeyCopy" aria-label="Anahtarı kopyala"><svg class="ico"><use href="#i-copy"></use></svg></button>
    </div>
    <p class="modal-lede" style="margin:12px 0 0">Adres: <span class="mono">${escapeHtml(wallet.address)}</span></p>
    <div class="modal-note">Phantom: Ayarlar → Cüzdanları yönet → Cüzdan ekle → Gizli anahtarı içe aktar.</div>
    <div class="modal-actions"><button type="button" class="btn btn-soft" data-close>Kapat</button></div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solKeyCopy').addEventListener('click', () => copyText(wallet.secretKey, 'Solana gizli anahtarı kopyalandı'));
}

function confirmDeleteSolWallet(wallet) {
  const active = state.solTasks.some((task) => (task.status === 'armed' || task.status === 'running') && (task.wallets || []).includes(wallet.id));
  if (active) {
    toast('Bu cüzdan çalışan bir Solana botunda kullanılıyor. Önce botu durdur.', 'bad');
    return;
  }
  const record = state.solBalances[wallet.address];
  const hasFunds = record && record.lamports > 0n;
  openModal(`
    <h2>${escapeHtml(wallet.name)} silinsin mi?</h2>
    <p class="modal-lede">Gizli anahtar bu tarayıcıdan silinir. Yedeklemediysen geri getirilemez.</p>
    ${hasFunds ? `<div class="key-warning">Bu cüzdanda ${formatSol(record.lamports, 5)} SOL görünüyor. Önce fonları taşımayı düşün.</div>` : ''}
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-danger" id="solConfirmDelete">Sil</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solConfirmDelete').addEventListener('click', () => {
    state.solWallets = state.solWallets.filter((item) => item.id !== wallet.id);
    state.solSelected.delete(wallet.id);
    saveSolWallets();
    addSolLog({ kind: 'warn', message: `Solana cüzdanı silindi · ${shortAddress(wallet.address, 4, 4)}` });
    closeModal();
    renderSolWallets();
    renderSolBotWallets();
    updateSolArmSummary();
    toast('Solana cüzdanı silindi.', 'neutral');
  });
}

function backupSolVault() {
  if (!state.solWallets.length) return toast('Yedeklenecek Solana cüzdanı yok.', 'bad');
  const text = solWalletBackupText(state.solWallets);
  openModal(`
    <h2>Solana yedek metni</h2>
    <p class="modal-lede">Aşağıdaki metni kopyala, istediğin yere yapıştır. Dosya indirmene gerek yok.</p>
    <div class="key-warning">${state.solWallets.length} Solana cüzdanının gizli anahtarı bu metinde. Kimseyle paylaşma.</div>
    <textarea class="backup-area" id="solBackupText" rows="7" readonly spellcheck="false">${escapeHtml(text)}</textarea>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Kapat</button>
      <button type="button" class="btn btn-primary" id="solBackupCopy">Kopyala</button>
    </div>
    <p class="modal-note">Başka bir tarayıcıda <b>Solana</b> bölümündeki "Yedek metnini geri yükle" ile cüzdanlar geri gelir.</p>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solBackupCopy').addEventListener('click', async () => {
    await copyText(text, 'Solana yedek metni kopyalandı');
    addSolLog({ kind: 'info', message: 'Solana yedek metni kopyalandı' });
  });
}

function restoreSolFromTextModal() {
  openModal(`
    <h2>Solana yedeğini geri yükle</h2>
    <p class="modal-lede">Daha önce kopyaladığın Solana yedek metnini ya da bir gizli anahtarı yapıştır. Cüzdanlar bu tarayıcıya eklenir.</p>
    <label class="field"><span>Yedek metni</span>
      <textarea class="backup-area" id="solRestoreText" rows="7" placeholder="Adres | Gizli anahtar | İsim" spellcheck="false"></textarea>
    </label>
    <div class="modal-error" id="solRestoreError"></div>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-primary" id="solRestoreBtn">Geri yükle</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solRestoreBtn').addEventListener('click', async () => {
    const entries = parseSolWalletBackup($('solRestoreText').value);
    if (!entries.length) {
      $('solRestoreError').textContent = 'Metinde geçerli bir Solana gizli anahtarı bulunamadı.';
      return;
    }
    const kit = await getSolKit();
    let added = 0;
    const broken = [];
    for (const entry of entries) {
      try {
        const wallet = kit.importWallet(entry.secretKey);
        if (state.solWallets.some((item) => item.address === wallet.address)) continue;
        state.solWallets.push({
          id: rid(),
          name: entry.name || `Solana ${state.solWallets.length + 1}`,
          address: wallet.address,
          secretKey: wallet.secretKey,
          createdAt: new Date().toISOString(),
        });
        state.solSelected.add(state.solWallets[state.solWallets.length - 1].id);
        added += 1;
      } catch {
        broken.push(entry.secretKey.slice(0, 6));
      }
    }
    saveSolWallets();
    closeModal();
    renderSolWallets();
    renderSolBotWallets();
    updateSolArmSummary();
    refreshSolBalances(true);
    addSolLog({ kind: 'info', message: `Solana yedeğinden ${added} cüzdan geri yüklendi` });
    toast(added ? `${added} Solana cüzdanı geri yüklendi.` : 'Bu cüzdanlar zaten listede.', added ? 'good' : 'neutral');
    if (broken.length) toast(`${broken.length} anahtar okunamadı.`, 'bad');
  });
}

/* ---------------------------------------------------------------- Solana balances */

async function refreshSolBalances(force = false) {
  if (!state.solWallets.length) return;
  const targets = state.solWallets.filter((wallet) => {
    const cached = state.solBalances[wallet.address];
    return force || !cached || Date.now() - cached.at > 20000;
  });
  await refreshSolBalancesFor(targets);
}

async function refreshSolBalancesFor(wallets) {
  if (!wallets.length) return;
  try {
    const kit = await getSolKit();
    for (const wallet of wallets) {
      try {
        const lamports = BigInt(await kit.balance(wallet.address));
        state.solBalances[wallet.address] = { lamports, at: Date.now() };
      } catch { /* a failed balance read is not worth a toast */ }
    }
    updateSolBalanceEls();
  } catch { /* kit not ready */ }
}

function updateSolBalanceEls() {
  document.querySelectorAll('[data-sol-balance]').forEach((node) => {
    const address = node.getAttribute('data-sol-balance');
    const record = address ? state.solBalances[address] : null;
    node.textContent = record ? formatSol(record.lamports, 5) : '—';
    node.classList.toggle('balance-low', Boolean(record && record.lamports === 0n));
    node.classList.toggle('balance-good', Boolean(record && record.lamports > 0n));
    node.setAttribute('title', record ? `${formatSol(record.lamports, 9)} SOL` : 'Bakiye henüz okunmadı');
  });
}

/* ---------------------------------------------------------------- Solana logs */

function addSolLog({ kind = 'info', message, signature = null, taskId = null }) {
  const entry = {
    id: rid(),
    ts: Date.now(),
    kind,
    message: String(message || '').slice(0, 320),
    signature: signature || null,
    taskId,
  };
  state.solLogs.push(entry);
  if (state.solLogs.length > MAX_SOL_LOGS) state.solLogs = state.solLogs.slice(-MAX_SOL_LOGS);
  saveSolLogsSoon();
  addSolConsoleLine(entry);
}

function addSolConsoleLine(entry) {
  const consoleEl = $('solConsole');
  if (!consoleEl) return;
  const nearBottom = consoleEl.scrollHeight - consoleEl.scrollTop - consoleEl.clientHeight < 50;
  const line = document.createElement('div');
  line.className = `console-line ${entry.kind}`;
  const time = new Date(entry.ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  line.innerHTML = `<span class="console-time">${time}</span><span class="msg">${escapeHtml(entry.message)}</span>`;
  if (entry.signature) {
    const link = document.createElement('a');
    link.href = explorerTx('solana', entry.signature);
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'tx';
    line.querySelector('.msg').append(' ', link);
  }
  consoleEl.append(line);
  while (consoleEl.children.length > 80) consoleEl.firstElementChild.remove();
  if (nearBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
}

/* ---------------------------------------------------------------- Solana probe */

function solActiveGroupInfo() {
  const probe = state.solProbe;
  if (!probe || !probe.address) return null;
  if (probe.groups && probe.groups.length) {
    return probe.groups.find((group) => group.label === state.solGroup) || null;
  }
  return probe;
}

function solPriceLamports() {
  const info = solActiveGroupInfo();
  if (!info) return 0n;
  return BigInt(info.priceLamports || '0');
}

function solGuardChips(guards) {
  if (!guards || !guards.length) return '<span class="sol-probe-note">Bu mintte ek kural yok.</span>';
  return `<div class="sol-guards">${guards.map((guard) => `
    <span class="sol-guard">${escapeHtml(guard.label)}${guard.detail ? ` <b>${escapeHtml(guard.detail)}</b>` : ''}</span>
  `).join('')}</div>`;
}

function renderSolGroupField() {
  const field = $('solGroupField');
  const select = $('solGroupSelect');
  if (!field || !select) return;
  const probe = state.solProbe;
  const groups = probe?.groups || [];
  if (!groups.length) {
    field.hidden = true;
    select.innerHTML = '';
    return;
  }
  field.hidden = false;
  select.innerHTML = groups.map((group) => `
    <option value="${escapeHtml(group.label)}" ${group.label === state.solGroup ? 'selected' : ''}>${escapeHtml(group.label)} · ${group.priceLamports === '0' ? 'ücretsiz' : `${formatSol(BigInt(group.priceLamports), 4)} SOL`}</option>
  `).join('');
  const note = $('solGroupNote');
  if (note) {
    const active = solActiveGroupInfo();
    note.textContent = active
      ? (active.guards || []).map((guard) => guard.label + (guard.detail ? `: ${guard.detail}` : '')).join(' · ') || 'Ek kural yok.'
      : 'Bu mint için doğru grubu seç. Yanlış grup bot vergisi kesebilir.';
  }
}

function renderSolProbe() {
  const container = $('solContractResult');
  if (!container) return;
  if (state.solChecking) {
    container.innerHTML = '<div class="probe-loading"><span class="spinner"></span> Candy Machine okunuyor, kurallar çözülüyor…</div>';
    return;
  }
  const probe = state.solProbe;
  if (!probe) {
    container.innerHTML = '';
    renderSolGroupField();
    return;
  }
  if (probe.error) {
    container.innerHTML = `<div class="probe-error"><svg class="ico"><use href="#i-warn"></use></svg><span>${escapeHtml(probe.error)}</span></div>`;
    renderSolGroupField();
    return;
  }
  const active = solActiveGroupInfo() || probe;
  const available = BigInt(probe.itemsAvailable || '0');
  const redeemed = BigInt(probe.itemsRedeemed || '0');
  const price = BigInt(active.priceLamports || '0');
  const maxRedeemed = active.maxRedeemed ? BigInt(active.maxRedeemed) : null;
  const collectionFull = available > 0n && redeemed >= available;
  const groupFull = maxRedeemed !== null && redeemed >= maxRedeemed;
  const soldOut = collectionFull || groupFull;
  const started = !active.startAt || Math.floor(Date.now() / 1000) >= active.startAt;
  const ended = Boolean(active.endAt && Math.floor(Date.now() / 1000) > active.endAt);
  const status = !probe.hasGuard ? 'noguard' : soldOut ? 'soldout' : ended ? 'ended' : price === 0n ? 'free' : 'paid';
  const badge = status === 'free' ? '<span class="badge badge-good">ÜCRETSİZ</span>'
    : status === 'paid' ? '<span class="badge badge-warn">ÜCRETLİ</span>'
      : status === 'noguard' ? '<span class="badge badge-muted">GUARD YOK</span>'
        : '<span class="badge badge-bad">KAPALI</span>';
  const startText = active.startAt ? new Date(active.startAt * 1000).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : 'yok';
  const endText = active.endAt ? new Date(active.endAt * 1000).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : 'yok';
  const name = probe.name || probe.symbol || 'Candy Machine';
  container.innerHTML = `
    <div class="probe-card">
      <div class="probe-head">
        <div class="probe-title">${escapeHtml(name)}
          <small>${shortAddress(probe.address, 4, 4)} · ${probe.hasGuard ? 'Candy Guard' : 'Guard yok'}</small>
        </div>
        ${badge}
      </div>
      <div class="probe-meta">
        <span class="meta-chip">Fiyat <b class="${price === 0n ? '' : 'sol-group-price'}">${price === 0n ? 'Ücretsiz' : `${formatSol(price, 5)} SOL`}</b></span>
        <span class="meta-chip">Arz <b>${redeemed.toLocaleString('tr-TR')} / ${available.toLocaleString('tr-TR')}</b></span>
        <span class="meta-chip">Başlangıç <b>${escapeHtml(startText)}</b></span>
      </div>
      ${solGuardChips(active.guards)}
      <div class="probe-status ${status === 'free' ? 'good' : status === 'paid' ? 'warn' : 'bad'}">
        <svg class="ico"><use href="#i-${status === 'free' ? 'check' : 'warn'}"></use></svg>
        <span>${!probe.hasGuard ? 'Bu Candy Machine public mint için bir Candy Guard kullanmıyor.' : soldOut ? (groupFull ? 'Bu grubun mint limiti doldu.' : 'Koleksiyon tükenmiş görünüyor.') : ended ? `Mint ${escapeHtml(endText)} tarihinde sona erdi.` : started ? 'Mint açık. Bot her yeni slotta deneyecek.' : `Mint ${escapeHtml(startText)} tarihinde başlayacak. Bot bekleyip açıldığı slota gönderecek.`}</span>
        ${price > 0n ? `<button type="button" class="link-btn probe-accept" data-sol-accept-price="${formatSol(price, 9)}">Fiyatı kabul et</button>` : ''}
      </div>
      <p class="sol-probe-note">Bitiş: ${escapeHtml(endText)} · Limit: ${active.mintLimit ?? 'yok'} · Bot vergisi: ${BigInt(active.botTaxLamports || '0') > 0n ? `${formatSol(BigInt(active.botTaxLamports), 4)} SOL` : 'yok'}</p>
    </div>
  `;
  renderSolGroupField();
}

function getSolGroupFromUi() {
  const probe = state.solProbe;
  if (!probe) return '';
  if (probe.groups && probe.groups.length) return $('solGroupSelect')?.value || state.solGroup || probe.groups[0].label;
  return '';
}

async function checkSolContract() {
  if (state.solChecking) return;
  const address = $('solMintInput').value.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    toast('Geçerli bir Solana adresi gir (base58, 32-44 karakter).', 'bad');
    return;
  }
  state.solChecking = true;
  state.solProbe = null;
  renderSolProbe();
  updateSolArmSummary();
  try {
    const kit = await getSolKit();
    const info = await kit.inspectCandyMachine(address);
    state.solProbe = { ...info, at: Date.now() };
    state.solGroup = info.groups?.find((group) => /^(public|pub|general|genel)$/i.test(group.label))?.label
      || info.groups?.[0]?.label || '';
    const price = solPriceLamports();
    if (BigInt(info.itemsAvailable) > 0n && BigInt(info.itemsRedeemed) >= BigInt(info.itemsAvailable)) {
      toast('Bu koleksiyon tükenmiş görünüyor.', 'warn');
    } else if (price === 0n) {
      toast('Candy Machine okundu. Mint şu anda ücretsiz görünüyor.', 'good');
    } else {
      toast(`Candy Machine okundu. Fiyat ${formatSol(price, 5)} SOL.`, 'warn');
    }
  } catch (error) {
    state.solProbe = {
      address,
      error: 'Bu adres bir Candy Machine olarak okunamadı. Mint sitesindeki Candy Machine adresini kopyaladığından emin ol.',
      at: Date.now(),
    };
    toast(error.message || 'Candy Machine okunamadı', 'bad');
  } finally {
    state.solChecking = false;
    renderSolProbe();
    updateSolArmSummary();
  }
}

function readSolMaxPrice() {
  try { return parseSol($('solMaxPriceInput').value || '0'); } catch { return null; }
}

function readSolPriority() {
  const value = Number(String($('solPriorityInput').value || '').replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function updateSolArmSummary() {
  const button = $('solArmBtn');
  const summary = $('solArmSummary');
  const sub = $('solArmSub');
  if (!button || !summary || !sub) return;
  if (!state.solProbe) {
    summary.textContent = 'Bir Candy Machine seç';
    sub.textContent = 'Adresi kontrol et, cüzdanları seç, sonra başlat.';
    button.disabled = true;
    return;
  }
  if (state.solProbe.error) {
    summary.textContent = 'Candy Machine okunamadı';
    sub.textContent = state.solProbe.error;
    button.disabled = true;
    return;
  }
  const input = $('solMintInput').value.trim();
  if (!input || input !== state.solProbe.address) {
    summary.textContent = 'Adres değişti';
    sub.textContent = 'Yeni adresi bir kez daha kontrol et.';
    button.disabled = true;
    return;
  }
  if (!state.solProbe.hasGuard) {
    summary.textContent = 'Candy Guard yok';
    sub.textContent = 'Bu Candy Machine public mint için bir guard kullanmıyor; botla mint edilemez.';
    button.disabled = true;
    return;
  }
  const maxPrice = readSolMaxPrice();
  if (maxPrice === null) {
    summary.textContent = 'Maks fiyat geçersiz';
    sub.textContent = 'Maks fiyat alanına 0 veya geçerli bir SOL miktarı gir.';
    button.disabled = true;
    return;
  }
  const priority = readSolPriority();
  if (priority === null) {
    summary.textContent = 'Öncelik ücreti geçersiz';
    sub.textContent = 'Öncelik ücreti alanına 0 veya pozitif bir sayı gir.';
    button.disabled = true;
    return;
  }
  const selected = [...state.solSelected].filter((id) => state.solWallets.some((wallet) => wallet.id === id));
  const active = solActiveGroupInfo() || state.solProbe;
  const available = BigInt(state.solProbe.itemsAvailable || '0');
  const redeemed = BigInt(state.solProbe.itemsRedeemed || '0');
  const maxRedeemed = active.maxRedeemed ? BigInt(active.maxRedeemed) : null;
  if ((available > 0n && redeemed >= available) || (maxRedeemed !== null && redeemed >= maxRedeemed)) {
    summary.textContent = 'Tükendi';
    sub.textContent = available > 0n && redeemed >= available
      ? 'Koleksiyonun tamamı mintlenmiş görünüyor.'
      : 'Seçili grubun toplam mint limiti dolmuş görünüyor.';
    button.disabled = true;
    return;
  }
  const price = solPriceLamports();
  if (price > maxPrice) {
    summary.textContent = 'Maks fiyat düşük';
    sub.textContent = `Bu mint ${formatSol(price, 5)} SOL istiyor. Maks fiyatı yükselt.`;
    button.disabled = true;
    return;
  }
  const lowCount = selected.filter((id) => {
    const wallet = state.solWallets.find((item) => item.id === id);
    const record = wallet ? state.solBalances[wallet.address] : null;
    return record && record.lamports === 0n;
  }).length;
  summary.textContent = `${selected.length} cüzdan · ${price === 0n ? 'ücretsiz' : `${formatSol(price, 5)} SOL`} · Solana`;
  sub.textContent = [
    price === 0n ? 'sadece ağ ücreti' : 'fiyat + ağ ücreti',
    `öncelik ${priority.toLocaleString('tr-TR')} µL`,
    lowCount ? `${lowCount} cüzdanda SOL yok` : '',
    state.solProbe.groups?.length ? `grup: ${state.solGroup}` : '',
  ].filter(Boolean).join(' · ');
  button.disabled = !selected.length || state.solChecking;
}

function armSolBot() {
  if (!state.solProbe || state.solProbe.error) return toast('Önce Candy Machine adresini kontrol et.', 'bad');
  if (state.solProbe.address !== $('solMintInput').value.trim()) return toast('Adres değişti. Tekrar kontrol et.', 'bad');
  const selected = [...state.solSelected].filter((id) => state.solWallets.some((wallet) => wallet.id === id));
  if (!selected.length) return toast('En az bir Solana cüzdanı seç.', 'bad');
  const maxPrice = readSolMaxPrice();
  if (maxPrice === null) return toast('Maks fiyat geçersiz.', 'bad');
  const priority = readSolPriority();
  if (priority === null) return toast('Öncelik ücreti geçersiz.', 'bad');
  const price = solPriceLamports();
  if (price > maxPrice) return toast('Maks fiyat mint fiyatının altında.', 'bad');
  const group = getSolGroupFromUi() || null;
  const label = state.solProbe.name || state.solProbe.symbol || `Candy Machine ${shortAddress(state.solProbe.address, 4, 4)}`;
  openModal(`
    <h2>Solana botu başlat?</h2>
    <p class="modal-lede">Bot her yeni slotta minti simüle eder; açıksa seçtiğin cüzdanlarla işlemi imzalar ve gönderir.</p>
    <div class="modal-list" style="margin-bottom:12px">
      <div class="wallet-mini"><b>${escapeHtml(label)}</b><code>Solana · ${shortAddress(state.solProbe.address, 4, 4)}${group ? ` · ${escapeHtml(group)}` : ''}</code></div>
      <div class="wallet-mini"><b>${selected.length} cüzdan</b><code>${price === 0n ? 'ücretsiz' : `${formatSol(price, 5)} SOL`} + ağ ücreti · öncelik ${priority.toLocaleString('tr-TR')} µL</code></div>
    </div>
    ${selected.some((id) => {
      const wallet = state.solWallets.find((item) => item.id === id);
      const record = wallet ? state.solBalances[wallet.address] : null;
      return record && record.lamports === 0n;
    }) ? '<div class="key-warning">Bazı seçili cüzdanlarda SOL yok. Ağ ücreti ve hesap kirası için SOL yüklemeden işlem gönderilemez.</div>' : ''}
    <p class="modal-note">Bu işlem gerçek SOL harcar. Mint ücretsiz olsa bile ağ ücreti ve hesap kirası kesilir. Bot vergisi olan mintlerde kapalıyken işlem göndermez.</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-primary" id="solConfirmArm">Başlat</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('solConfirmArm').addEventListener('click', () => {
    const task = {
      id: rid(),
      kind: 'solana',
      chain: 'solana',
      candyMachine: state.solProbe.address,
      group,
      label,
      priceLamports: price.toString(),
      maxPriceLamports: maxPrice.toString(),
      priorityMicroLamports: priority,
      wallets: selected,
      perWallet: Object.fromEntries(selected.map((id) => [id, { status: 'waiting', note: 'Sırada' }])),
      status: 'armed',
      createdAt: new Date().toISOString(),
      attempts: 0,
      lastBlock: null,
    };
    state.solTasks.unshift(task);
    if (state.solTasks.length > MAX_SOL_TASKS) state.solTasks = state.solTasks.slice(0, MAX_SOL_TASKS);
    saveSolTasks();
    addSolLog({ kind: 'info', taskId: task.id, message: `Solana botu kuruldu · ${label} · ${selected.length} cüzdan` });
    closeModal();
    renderSolTasks(true);
    updateSolArmSummary();
    toast('Solana botu başladı. Mint açıldığı slotta işlem gönderilecek.', 'good');
  });
}



async function checkContract(openSeaDrop = null) {
  if (state.checking) return;
  if (!state.unlocked) return showLegacyVaultModal();
  const raw = $('contractInput').value.trim();
  if (!raw) return toast('Kontrat adresi veya mint linki gir.', 'bad');
  if (isUrl(raw)) return findFromLink(raw);
  if (!ethers.isAddress(raw)) {
    return toast('0x ile başlayan kontrat adresi veya http(s) linki gir.', 'bad');
  }
  const address = ethers.getAddress(raw);
  state.checking = true;
  state.probe = null;
  renderProbe();
  updateArmSummary();
  try {
    const detected = await detectChainForContract(address, state.chain);
    if (!detected.code) {
      throw new Error('Bu adreste beş ağda da kontrat bulunamadı. Adresi kontrol et.');
    }
    if (detected.chain !== state.chain) {
      setChain(detected.chain);
      toast(`Kontrat ${CHAINS[detected.chain].name} ağında bulundu; ağ otomatik seçildi.`, 'good');
    }
    const chain = state.chain;
    const meta = await readMeta(chain, address);
    meta.code = await readFullCode(chain, address, detected.code);
    const walletAddress = state.wallets[0]?.address || PROBE_ADDRESS;
    const method = await detectMintMethod(chain, address, walletAddress, meta, openSeaDrop);
    state.probe = {
      chain,
      address,
      wallet: walletAddress,
      meta,
      ...method,
      at: Date.now(),
    };
    applyDetectedPrice();
    if (state.probe.status === 'free') {
      toast('Mint açık ve ücretsiz.', 'good');
    } else if (state.probe.status === 'paid') {
      toast(`Mint açık · ${formatNative(state.probe.price, 6)} ${CHAINS[chain].native}.`, 'warn');
    } else if (state.probe.status === 'scheduled') {
      toast(`Public aşaması ${formatDropTime(state.probe.publicStage.startTime)} tarihinde açılıyor. Bot tam saatte başlayacak.`, 'warn');
    } else if (state.probe.status === 'no-public-stage') {
      toast('Public aşama henüz yayınlanmamış. Botu kurarsan yayınlanınca saatini kendisi alır.', 'warn');
    } else if (state.probe.status === 'ended') {
      toast('Mint sona ermiş görünüyor.', 'warn');
    } else {
      toast('Mint henüz açık değil. Botu şimdi kurabilirsin; açılınca gönderir.', 'warn');
    }
  } catch (error) {
    console.error('[checkContract]', error);
    state.probe = { chain: state.chain, address, error: error.message || 'Kontrat kontrol edilemedi', at: Date.now() };
    toast(error.message || 'Kontrat kontrol edilemedi', 'bad');
  } finally {
    state.checking = false;
    renderProbe();
    updateArmSummary();
  }
}

async function findFromLink(raw) {
  if (state.resolving) return;
  state.resolving = true;
  state.checking = true;
  state.probe = null;
  renderProbe();
  updateArmSummary();
  let foundAddress = '';
  let foundDrop = null;
  try {
    const found = await resolveMintLink(raw);
    foundAddress = ethers.getAddress(found.contract);
    foundDrop = found.opensea || null;
    $('contractInput').value = foundAddress;
    if (found.chain && CHAINS[found.chain] && found.chain !== state.chain) {
      setChain(found.chain);
    }
    toast(foundDrop?.publicStage
      ? `Mint kontratı bulundu. Public aşama ${formatDropTime(foundDrop.publicStage.startTime)} okundu.`
      : 'Mint kontratı bulundu. Şimdi kontrat okunuyor.', 'good');
  } catch (error) {
    state.probe = { chain: state.chain, address: '', error: error.message || 'Link çözümlenemedi', at: Date.now() };
    toast(error.message || 'Link çözümlenemedi', 'bad');
  } finally {
    state.resolving = false;
    state.checking = false;
  }
  if (!foundAddress) {
    renderProbe();
    updateArmSummary();
    return;
  }
  await checkContract(foundDrop);
}

/** A detected price becomes the max price, so Start is one tap away. */
function applyDetectedPrice() {
  const probe = state.probe;
  if (!probe || probe.error || !probe.price || probe.price <= 0n) return;
  const input = $('maxPriceInput');
  if (!input) return;
  let current = 0n;
  try { current = parseUnits(input.value || '0', 18); } catch { current = 0n; }
  if (current < probe.price) input.value = formatUnits(probe.price, 18);
}

async function readMeta(chain, address) {
  const calls = [
    ['eth_call', [{ to: address, data: NAME_SELECTOR }, 'latest']],
    ['eth_call', [{ to: address, data: SYMBOL_SELECTOR }, 'latest']],
    ...SUPPLY_GETTERS.map((getter) => ['eth_call', [{ to: address, data: getter.selector }, 'latest']]),
    ...PRICE_GETTERS.map((getter) => ['eth_call', [{ to: address, data: getter.selector }, 'latest']]),
  ];
  const results = await rpcBatch(chain, calls);
  const name = results[0]?.result ? decodeAbiString(results[0].result) : '';
  const symbol = results[1]?.result ? decodeAbiString(results[1].result) : '';
  const supplyStart = 2;
  const totalSupply = results[supplyStart]?.result ? decodeUint(results[supplyStart].result) : null;
  const maxSupplyA = results[supplyStart + 1]?.result ? decodeUint(results[supplyStart + 1].result) : null;
  const maxSupplyB = results[supplyStart + 2]?.result ? decodeUint(results[supplyStart + 2].result) : null;
  const priceStart = supplyStart + SUPPLY_GETTERS.length;
  const prices = [];
  for (let index = 0; index < PRICE_GETTERS.length; index += 1) {
    const item = results[priceStart + index];
    if (item?.result) {
      const value = decodeUint(item.result);
      if (value !== null) prices.push(value);
    }
  }
  const price = prices.length ? (prices.find((value) => value > 0n) ?? 0n) : null;
  return {
    name: name.slice(0, 64),
    symbol: symbol.slice(0, 16),
    totalSupply,
    maxSupply: maxSupplyA ?? maxSupplyB,
    price,
    priceFound: prices.length > 0,
  };
}

/** Proxies hide their functions; read the bytecode they delegate to as well. */
async function readFullCode(chain, address, code) {
  let target = cloneTarget(code);
  if (!target) {
    try {
      const slot = await rpc(chain, 'eth_getStorageAt', [address, EIP1967_IMPLEMENTATION_SLOT, 'latest']);
      if (/[1-9a-f]/i.test(String(slot).slice(2))) target = `0x${String(slot).slice(-40)}`;
    } catch { /* not a proxy, or the node does not serve storage */ }
  }
  if (!target) return code;
  try { return code + String(await rpc(chain, 'eth_getCode', [target, 'latest'])).slice(2); } catch { return code; }
}

async function detectMintMethod(chain, address, walletAddress, meta, openSeaDrop = null) {
  // SeaDrop is shared by every OpenSea drop and exposes the public stage even
  // when the NFT is a proxy. Check it before the direct functions so a drop
  // that is still in its allowlist phase is scheduled for its public opening
  // instead of being treated as a normal closed mint.
  const seadrop = await probeSeadrop(chain, address, walletAddress, openSeaDrop);
  if (seadrop?.status === 'scheduled') return { ...seadrop, results: [] };

  const results = await probeAll(chain, address, walletAddress, meta);
  const working = results.filter((result) => result.ok);
  if (working.length) {
    const best = working.find((result) => result.free) || working[0];
    return {
      status: best.free ? 'free' : 'paid',
      active: true,
      free: Boolean(best.free),
      price: best.paidValue !== undefined ? BigInt(best.paidValue) : 0n,
      method: { kind: 'direct', candidateId: best.id, candidates: [...new Set([best.id, ...pickCandidates(meta.code)])] },
      target: address,
      results,
      seadrop: null,
      publicStage: null,
      startTime: 0,
      endTime: 0,
    };
  }
  if (seadrop) return { ...seadrop, results };
  const fallback = results.find((result) => result.present) || results[0] || null;
  return {
    status: 'closed',
    active: false,
    free: false,
    price: meta.price ?? 0n,
    method: { kind: 'direct', candidateId: fallback ? fallback.id : 'mint-uint', candidates: pickCandidates(meta.code) },
    target: address,
    results,
    seadrop: null,
    publicStage: null,
    startTime: 0,
    endTime: 0,
    reason: fallback?.reason || '',
  };
}

/**
 * Tries to make a mint call succeed without knowing the price:
 * value 0 first, an exact price from a custom error, a ladder of common
 * prices, then a short binary search between the failed and the successful
 * rung. Returns null when the mint is closed (or not public).
 */
async function discoverValue(chain, address, candidate, walletAddress, maxWei) {
  const data = encodeCalldata(candidate, { qty: 1, address: walletAddress });
  const max = maxWei > 0n ? maxWei : 1000000000000000000n;
  const ladder = PRICE_LADDER.filter((value) => value <= max);
  if (!ladder.length || ladder[ladder.length - 1] !== max) ladder.push(max);
  const calls = ladder.map((value) => ['eth_call', probeCall(address, data, value, walletAddress)]);
  const results = await rpcBatch(chain, calls);
  let hit = -1;
  for (let index = 0; index < results.length; index += 1) {
    if (results[index] && 'result' in results[index]) { hit = index; break; }
  }
  if (hit < 0) return null;
  if (hit === 0) return { value: 0n, free: true };
  let low = ladder[hit - 1];
  let high = ladder[hit];
  // Custom errors often carry the exact required price. Take any word in the
  // failing range as a hint before falling back to a binary search.
  for (const item of results.slice(0, hit)) {
    const hint = priceFromRevert(item?.error?.data, low, high);
    if (hint !== null) { low = hint > 0n ? hint - 1n : 0n; high = hint; break; }
  }
  const step = 1000000000000n; // 0.000001 native
  for (let round = 0; round < 24 && high - low > step; round += 1) {
    const mid = ((low + high) / 2n / step) * step;
    if (mid <= low) break;
    try {
      await rpc(chain, 'eth_call', probeCall(address, data, mid, walletAddress));
      high = mid;
    } catch {
      low = mid;
    }
  }
  return { value: high, free: high === 0n };
}

function priceFromRevert(data, low, high) {
  if (typeof data !== 'string' || !data.startsWith('0x') || data.length < 74) return null;
  const body = data.slice(10);
  let best = null;
  for (let offset = 0; offset + 64 <= body.length; offset += 64) {
    let word;
    try { word = BigInt(`0x${body.slice(offset, offset + 64)}`); } catch { continue; }
    if (word > low && word <= high && (best === null || word < best)) best = word;
  }
  return best;
}

async function probeAll(chain, address, walletAddress, meta) {
  const present = MINT_CANDIDATES.filter((candidate) => codeHasSelector(meta.code || '', candidate.selector));
  // A proxy contract hides the implementation selectors, so always try the
  // three most common signatures even when the bytecode looks empty.
  const probeList = present.length ? present : MINT_CANDIDATES.filter((candidate) => candidate.popular || candidate.id === 'mint-to');
  const dataFor = (candidate) => encodeCalldata(candidate, { qty: 1, address: walletAddress });
  const first = await rpcBatch(chain, probeList.map((candidate) => [
    'eth_call', probeCall(address, dataFor(candidate), 0n, walletAddress),
  ]));
  const results = await Promise.all(probeList.map(async (candidate, index) => {
    const item = first[index];
    const isPresent = codeHasSelector(meta.code || '', candidate.selector);
    if (item && 'result' in item) {
      // A missing selector often returns empty data with success. Gas tells a
      // real mint (50k+) apart from a no-op fallback (21k).
      if (isPresent) return { id: candidate.id, present: true, ok: true, free: true };
      try {
        const gasHex = await rpc(chain, 'eth_estimateGas', [{
          from: walletAddress,
          to: address,
          data: dataFor(candidate),
          value: '0x0',
        }]);
        if (BigInt(gasHex) >= 40000n) {
          return { id: candidate.id, present: false, ok: true, free: true };
        }
      } catch { /* treat as unsupported */ }
      return { id: candidate.id, present: false, ok: false, free: false, reason: 'Kontrat bu minti desteklemiyor' };
    }
    return {
      id: candidate.id,
      present: isPresent,
      ok: false,
      free: false,
      reason: rpcErrorReason(item),
      data: item?.error?.data,
    };
  }));
  if (results.some((result) => result.ok)) return results;

  // A public price getter gives the exact value without guessing.
  if (meta.price && meta.price > 0n) {
    const retry = await rpcBatch(chain, probeList.map((candidate) => [
      'eth_call', probeCall(address, dataFor(candidate), meta.price, walletAddress),
    ]));
    retry.forEach((item, index) => {
      if (item && 'result' in item) {
        results[index].ok = true;
        results[index].free = false;
        results[index].paidValue = meta.price.toString();
      }
    });
    if (results.some((result) => result.ok)) return results;
  }

  // Unknown price: probe the candidates that actually exist in the bytecode.
  for (const result of results.filter((item) => item.present || present.length === 0).slice(0, 2)) {
    const candidate = candidateById(result.id);
    const found = await discoverValue(chain, address, candidate, walletAddress, 1000000000000000000n);
    if (found) {
      result.ok = true;
      result.free = found.free;
      result.paidValue = found.value.toString();
      break;
    }
  }
  return results;
}

async function readSeadropInfo(chain, nft) {
  const pad = (value) => String(value).toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const calls = [
    ['eth_call', [{ to: SEADROP_ADDRESS, data: SEADROP_PUBLIC_DROP_SELECTOR + pad(nft) }, CALL_TAG]],
    ['eth_call', [{ to: SEADROP_ADDRESS, data: SEADROP_PAYOUT_SELECTOR + pad(nft) }, CALL_TAG]],
    ['eth_call', [{ to: SEADROP_ADDRESS, data: SEADROP_ALLOWED_FEES_SELECTOR + pad(nft) }, CALL_TAG]],
    ['eth_call', [{ to: SEADROP_ADDRESS, data: SEADROP_ALLOWLIST_ROOT_SELECTOR + pad(nft) }, CALL_TAG]],
  ];
  const [dropItem, payoutItem, feesItem, allowItem] = await rpcBatch(chain, calls);
  const drop = dropItem?.result ? parsePublicDrop(dropItem.result) : null;
  const payoutRaw = payoutItem?.result ? `0x${payoutItem.result.slice(-40)}` : '';
  const payout = /^0x[0-9a-fA-F]{40}$/.test(payoutRaw) && !/^0x0{40}$/.test(payoutRaw) ? payoutRaw : '';
  const allowed = feesItem?.result ? parseAddressArray(feesItem.result) : [];
  const allowListRoot = allowItem?.result ? decodeUint(allowItem.result) : null;
  const allowListConfigured = Boolean(allowListRoot && allowListRoot !== 0n);
  let feeRecipient = payout || OPENSEA_FEE_RECIPIENT;
  if (drop?.restrictFeeRecipients) {
    if (allowed.length) feeRecipient = allowed[0];
    else if (!feeRecipient || /^0x0{40}$/.test(feeRecipient)) feeRecipient = OPENSEA_FEE_RECIPIENT;
  }
  const registered = isPublicDropConfigured(drop)
    || allowListConfigured
    || Boolean(payout)
    || allowed.length > 0;
  const failed = [dropItem, payoutItem, feesItem].some((item) => !item?.result);
  return { drop, payout, allowed, allowListConfigured, feeRecipient, registered, failed };
}

async function probeSeadrop(chain, nft, walletAddress, openSeaDrop = null) {
  const info = await readSeadropInfo(chain, nft);
  const openSeaPublic = openSeaDrop?.publicStage || null;
  if (!info.registered && !openSeaPublic) return null;

  const onChain = isPublicDropConfigured(info.drop);
  const openSeaPrice = (() => {
    try { return openSeaPublic?.price ? BigInt(openSeaPublic.price) : 0n; } catch { return 0n; }
  })();
  const stageSource = onChain ? info.drop : {
    price: openSeaPrice,
    startTime: Number(openSeaPublic?.startTime) || 0,
    endTime: Number(openSeaPublic?.endTime) || 0,
    maxPerWallet: Number(openSeaPublic?.maxPerWallet) || 0,
    feeBps: 0,
    restrictFeeRecipients: false,
  };
  const plan = publicStagePlan(stageSource);
  const method = { kind: 'seadrop', nft, feeRecipient: info.feeRecipient };
  const stage = {
    kind: 'public',
    label: 'Public',
    source: onChain ? 'onchain' : 'opensea',
    startTime: Number(stageSource.startTime) || 0,
    endTime: Number(stageSource.endTime) || 0,
    price: stageSource.price ?? 0n,
    maxPerWallet: Number(stageSource.maxPerWallet) || 0,
    state: plan.state,
    armAt: plan.armAt,
    openAt: plan.openAt,
    closeAt: plan.closeAt,
  };

  if (!onChain && !openSeaPublic) {
    return {
      status: 'no-public-stage',
      active: false,
      free: false,
      price: 0n,
      method,
      target: SEADROP_ADDRESS,
      seadrop: null,
      publicStage: null,
      startTime: 0,
      endTime: 0,
      maxPerWallet: 0,
      allowListConfigured: info.allowListConfigured,
      reason: info.allowListConfigured ? 'Bu drop yalnızca allowlist aşaması içeriyor' : 'Public aşama tanımlı değil',
    };
  }

  let ok = false;
  let reason = '';
  if (plan.state === 'live') {
    const data = encodeSeadropMint({ nft, feeRecipient: info.feeRecipient, minter: walletAddress, qty: 1 });
    try {
      await rpc(chain, 'eth_call', probeCall(SEADROP_ADDRESS, data, stageSource.price, walletAddress));
      ok = true;
    } catch (error) {
      reason = revertReason(error) || 'Mint henüz açık değil';
      const known = seadropError(error.data);
      if (known) reason = known;
    }
  } else if (plan.state === 'waiting') {
    reason = 'Public aşama bekleniyor';
  } else if (plan.state === 'ended') {
    reason = 'Public aşama sona erdi';
  } else {
    reason = 'Public aşama bulunamadı';
  }

  const status = plan.state === 'waiting' ? 'scheduled'
    : plan.state === 'ended' ? 'ended'
      : plan.state === 'live' ? (ok ? (stageSource.price === 0n ? 'free' : 'paid') : 'closed')
        : 'closed';
  return {
    status,
    active: plan.state === 'live' && ok,
    free: ok && stageSource.price === 0n,
    price: stageSource.price ?? 0n,
    method,
    target: SEADROP_ADDRESS,
    seadrop: { ...stageSource, feeRecipient: info.feeRecipient, window: plan.state },
    publicStage: stage,
    startTime: stage.startTime,
    endTime: stage.endTime,
    maxPerWallet: stage.maxPerWallet,
    allowListConfigured: info.allowListConfigured,
    reason,
  };
}

function probeUnitPrice(probe = state.probe) {
  if (!probe || probe.error) return 0n;
  if (probe.price === null || probe.price === undefined) return 0n;
  try { return BigInt(probe.price); } catch { return 0n; }
}

function formatDropTime(seconds) {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleString('tr-TR', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(Number(ms) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days) return `${days} gün ${hours} saat`;
  if (hours) return `${hours} saat ${minutes} dk`;
  if (minutes) return `${minutes} dk ${seconds} sn`;
  return `${seconds} sn`;
}

function stageCountdownText(task) {
  const stage = task.stage;
  if (!stage) return '';
  if (stage.missing) return 'yayınlanması bekleniyor';
  if (!stage.startTime) return 'açık';
  const now = trueNow();
  if (stage.endTime && now > stage.endTime * 1000) return 'bitti';
  if (now < stage.startTime * 1000) return formatCountdown(stage.startTime * 1000 - now);
  return 'açık';
}

function probeStatusText(probe) {
  const native = CHAINS[probe.chain].native;
  const price = probeUnitPrice(probe);
  const priceText = `${formatNative(price, 6)} ${native}`;
  if (probe.status === 'scheduled') {
    const stage = probe.publicStage;
    const when = stage?.startTime ? formatDropTime(stage.startTime) : 'açılışta';
    const priceNote = price > 0n
      ? ` · ${priceText}`
      : stage?.source === 'onchain' ? ' · ücretsiz' : ' · fiyat açılışta okunacak';
    return {
      className: 'good',
      text: `Public aşama ${when} tarihinde açılıyor. Allowlist aşamaları atlanır; bot işlemleri önceden hazırlar ve açılışta gönderir${priceNote}.`,
    };
  }
  if (probe.status === 'no-public-stage') {
    return {
      className: 'warn',
      text: 'Public aşama henüz yayınlanmamış. Botu kurarsan 15 saniyede bir bakar; yayınlanınca saati ve fiyatı kendisi alır.',
    };
  }
  if (probe.status === 'free') {
    return { className: 'good', text: 'Mint açık ve ücretsiz. Başlatınca işlemler hemen gönderilir.' };
  }
  if (probe.status === 'paid') {
    return { className: 'warn', text: `Mint açık · ${priceText}. Başlatınca cüzdan başına bu tutar ödenir.` };
  }
  if (probe.status === 'ended') {
    return { className: 'bad', text: 'Mint sona ermiş görünüyor. Yine de denemek istersen botu başlatabilirsin.' };
  }
  const maxSupply = probe.meta?.maxSupply ?? 0n;
  const totalSupply = probe.meta?.totalSupply;
  if (maxSupply > 0n && totalSupply !== null && totalSupply !== undefined && totalSupply >= maxSupply) {
    return { className: 'bad', text: 'Arz tükenmiş görünüyor. Yine de denemek istersen botu başlatabilirsin.' };
  }
  if (probe.publicStage?.state === 'live') {
    const reason = probe.reason ? ` · ${probe.reason}` : '';
    return { className: 'warn', text: `Public aşama açık ama mint şu an geçmiyor${reason}. Bot denemeye devam eder.` };
  }
  const reason = probe.reason ? ` · ${probe.reason}` : '';
  return { className: 'warn', text: `Mint henüz açık değil${reason}. Bot sürekli dener, açılınca gönderir.` };
}

function renderProbe() {
  const container = $('contractResult');
  if (!container) return;
  if (state.resolving) {
    container.innerHTML = '<div class="probe-loading"><span class="spinner"></span> Link çözümleniyor, mint kontratı aranıyor…</div>';
    return;
  }
  if (state.checking) {
    container.innerHTML = '<div class="probe-loading"><span class="spinner"></span> Kontrat okunuyor, mint yolu otomatik seçiliyor…</div>';
    return;
  }
  const probe = state.probe;
  if (!probe) {
    container.innerHTML = '';
    return;
  }
  if (probe.error) {
    container.innerHTML = `<div class="probe-error"><svg class="ico"><use href="#i-warn"></use></svg><span>${escapeHtml(probe.error)}</span></div>`;
    return;
  }
  const meta = probe.meta || {};
  const totalText = meta.totalSupply !== null && meta.totalSupply !== undefined
    ? meta.totalSupply.toLocaleString('tr-TR') : '—';
  const maxText = meta.maxSupply !== null && meta.maxSupply !== undefined
    ? meta.maxSupply.toLocaleString('tr-TR') : '—';
  const price = probeUnitPrice(probe);
  const priceText = price > 0n
    ? `${formatNative(price, 6)} ${CHAINS[probe.chain].native}`
    : probe.status === 'free' ? 'Ücretsiz'
      : probe.status === 'scheduled'
        ? (probe.publicStage?.source === 'onchain' ? 'Ücretsiz' : 'Açılışta belli olur') : 'Bilinmiyor';
  const badge = probe.status === 'free' ? '<span class="badge badge-good">ÜCRETSİZ</span>'
    : probe.status === 'paid' ? '<span class="badge badge-warn">ÜCRETLİ</span>'
      : probe.status === 'scheduled' ? '<span class="badge badge-warn">AÇILIŞ BEKLİYOR</span>'
        : probe.status === 'no-public-stage' ? '<span class="badge badge-warn">PUBLIC BEKLENİYOR</span>'
          : probe.status === 'ended' ? '<span class="badge badge-bad">BİTTİ</span>'
            : '<span class="badge badge-muted">BEKLİYOR</span>';
  const status = probeStatusText(probe);
  const sourceChip = probe.method?.kind === 'seadrop'
    ? '<span class="meta-chip">Kaynak <b>OpenSea drop</b></span>' : '';
  const stage = probe.publicStage;
  const stageChip = stage
    ? `<span class="meta-chip">Public <b>${stage.state === 'waiting' ? formatDropTime(stage.startTime) : stage.state === 'live' ? 'açık' : 'bitti'}</b></span>`
    : probe.status === 'no-public-stage' ? '<span class="meta-chip">Public <b>yayınlanmadı</b></span>' : '';
  const limitChip = probe.maxPerWallet
    ? `<span class="meta-chip">Cüzdan limiti <b>${probe.maxPerWallet}</b></span>` : '';
  container.innerHTML = `
    <div class="probe-card">
      <div class="probe-head">
        <div class="probe-title">${escapeHtml(meta.name || meta.symbol || 'Kontrat')}
          <small>${meta.symbol ? `${escapeHtml(meta.symbol)} · ` : ''}${shortAddress(probe.address, 6, 4)}</small>
        </div>
        ${badge}
      </div>
      <div class="probe-meta">
        <span class="meta-chip">Fiyat <b>${priceText}</b></span>
        <span class="meta-chip">Arz <b>${totalText} / ${maxText}</b></span>
        ${sourceChip}
        ${stageChip}
        ${limitChip}
      </div>
      <div class="probe-status ${status.className}">
        <svg class="ico"><use href="#i-${status.className === 'good' ? 'check' : 'warn'}"></use></svg>
        <span>${escapeHtml(status.text)}</span>
        ${price > 0n
          ? `<button type="button" class="link-btn probe-accept" data-accept-price="${formatUnits(price, 18)}">Fiyatı kabul et</button>`
          : ''}
      </div>
    </div>
  `;
  updateArmSummary();
}

/* ---------------------------------------------------------------- task creation */

function readMaxPrice() {
  try {
    return parseUnits($('maxPriceInput').value || '0', 18);
  } catch {
    return null;
  }
}

/** A quantity the contract would always reject, or '' when it is fine. */
function quantityProblem() {
  const probe = state.probe;
  if (!probe || probe.error || $('customDataInput')?.value.trim()) return '';
  if (probe.maxPerWallet && state.qty > probe.maxPerWallet) return `Cüzdan limiti ${probe.maxPerWallet}. Adeti düşür.`;
  const ids = probe.method?.candidates || [];
  if (state.qty > 1 && ids.length && ids.every((id) => candidateById(id).single)) {
    return 'Bu kontrat tek işlemde 1 adet veriyor. Adeti 1 yap.';
  }
  return '';
}

function updateArmSummary() {
  updateReadiness();
  const button = $('armBtn');
  const summary = $('armSummary');
  const sub = $('armSub');
  if (!button || !summary || !sub) return;
  if (!state.unlocked) {
    summary.textContent = 'Eski kasa kilitli';
    sub.textContent = 'Devam etmek için eski kasa parolanı bir kez gir.';
    button.disabled = true;
    return;
  }
  if (!state.probe) {
    summary.textContent = 'Bir kontrat seç';
    sub.textContent = 'Kontratı kontrol et, cüzdanları seç, sonra başlat.';
    button.disabled = true;
    return;
  }
  if (state.probe.error) {
    summary.textContent = 'Kontrat okunamadı';
    sub.textContent = state.probe.error;
    button.disabled = true;
    return;
  }
  const inputAddress = $('contractInput').value.trim();
  if (!inputAddress || inputAddress.toLowerCase() !== state.probe.address.toLowerCase()) {
    summary.textContent = 'Kontrat değişti';
    sub.textContent = 'Yeni adresi bir kez daha kontrol et.';
    button.disabled = true;
    return;
  }
  const qtyProblem = quantityProblem();
  if (qtyProblem) {
    summary.textContent = 'Adet uygun değil';
    sub.textContent = qtyProblem;
    button.disabled = true;
    return;
  }
  const maxPrice = readMaxPrice();
  if (maxPrice === null) {
    summary.textContent = 'Maks fiyat geçersiz';
    sub.textContent = 'Maks fiyat alanına 0 veya geçerli bir sayı gir.';
    button.disabled = true;
    return;
  }
  const rawGas = String(state.prefs.gasCustomGwei || '').trim();
  if (rawGas && customGasGwei() === 0) {
    summary.textContent = 'Gas gwei geçersiz';
    sub.textContent = 'Kendi gwei alanına 0’dan büyük bir sayı gir veya boş bırak.';
    button.disabled = true;
    return;
  }
  const liveFees = engine.fees[state.chain] ? resolveFees(state.chain, engine.fees[state.chain]) : null;
  if (rawGas && engine.fees[state.chain] && !liveFees) {
    summary.textContent = 'Gas fiyatı taban ücretin altında';
    sub.textContent = 'Kendi gwei değerini artır veya alanı boş bırak.';
    button.disabled = true;
    return;
  }
  const selected = [...state.selectedWallets].filter((id) => state.wallets.some((wallet) => wallet.id === id));
  const native = CHAINS[state.chain].native;
  const price = probeUnitPrice(state.probe);
  let valuePer = 0n;
  let note = '';
  if (price > 0n) {
    if (price > maxPrice) {
      summary.textContent = 'Maks fiyat düşük';
      sub.textContent = `Mint ${formatNative(price, 6)} ${native} istiyor. Maks fiyatı yükselt.`;
      button.disabled = true;
      return;
    }
    valuePer = price;
    if (!state.probe.active) note = 'mint açılınca ödenecek';
  } else if (!state.probe.active) {
    note = maxPrice > 0n ? 'fiyat açılışta bulunacak' : 'sadece ücretsiz denenecek';
  }
  const total = valuePer * BigInt(state.qty);
  const valueText = total > 0n ? `${formatNative(total, 6)} ${native} + gas` : 'Ücretsiz + gas';
  const lowCount = selected.filter((id) => {
    const wallet = state.wallets.find((item) => item.id === id);
    const record = wallet ? state.balances[`${state.chain}:${wallet.address.toLowerCase()}`] : null;
    return record && record.wei === 0n;
  }).length;
  const stage = state.probe.publicStage;
  if (stage?.state === 'waiting') {
    const countdown = formatCountdown(Number(stage.startTime) * 1000 - trueNow());
    summary.textContent = `Public ${formatDropTime(stage.startTime)} · ${selected.length} cüzdan × ${state.qty}`;
    sub.textContent = [
      `${countdown} kaldı`,
      valueText,
      lowCount ? `${lowCount} cüzdanda bakiye yok` : '',
    ].filter(Boolean).join(' · ');
    button.disabled = !selected.length || state.checking || state.resolving;
    return;
  }
  summary.textContent = `${selected.length} cüzdan × ${state.qty} adet · ${CHAINS[state.chain].short}`;
  const custom = $('customDataInput')?.value.trim();
  sub.textContent = [valueText, gasSummaryLabel(), note, custom ? 'ham calldata' : '', lowCount ? `${lowCount} cüzdanda bakiye yok` : '']
    .filter(Boolean).join(' · ');
  button.disabled = !selected.length || state.checking || state.resolving;
}

function armBot() {
  if (!state.unlocked) return showLegacyVaultModal();
  if (!state.probe || state.probe.error) return toast('Önce kontratı kontrol et.', 'bad');
  const qtyProblem = quantityProblem();
  if (qtyProblem) return toast(qtyProblem, 'bad');
  if (state.probe.address.toLowerCase() !== $('contractInput').value.trim().toLowerCase()) {
    return toast('Kontrat adresi değişti. Tekrar kontrol et.', 'bad');
  }
  const selected = [...state.selectedWallets].filter((id) => state.wallets.some((wallet) => wallet.id === id));
  if (!selected.length) return toast('En az bir cüzdan seç.', 'bad');
  const maxPrice = readMaxPrice();
  if (maxPrice === null) return toast('Maks fiyat geçersiz.', 'bad');
  const price = probeUnitPrice(state.probe);
  let valuePer = 0n;
  if (price > 0n) {
    if (price > maxPrice) return toast('Maks fiyat mint fiyatının altında.', 'bad');
    valuePer = price;
  }
  const custom = $('customDataInput').value.trim();
  if (custom && !/^0x[0-9a-fA-F]*$/.test(custom)) return toast('Ham calldata 0x ile başlamalı.', 'bad');
  if (custom && custom.length < 10) return toast('Ham calldata çok kısa.', 'bad');
  const gasCapGwei = Number(String($('gasCapInput').value || '').replace(',', '.'));
  if (!Number.isFinite(gasCapGwei) || gasCapGwei <= 0) return toast('Maks gas geçersiz.', 'bad');
  const customGwei = customGasGwei();
  if (String(state.prefs.gasCustomGwei || '').trim() && !(customGwei > 0)) {
    return toast('Kendi gwei değerin geçersiz. 0’dan büyük bir sayı gir veya alanı boş bırak.', 'bad');
  }
  const feeInputsAtArm = engine.fees[state.chain];
  const feeAtArm = feeInputsAtArm ? resolveFees(state.chain, feeInputsAtArm) : null;
  if (String(state.prefs.gasCustomGwei || '').trim() && feeInputsAtArm && !feeAtArm) {
    return toast('Kendi gwei değerin ağın taban ücretinin altında. Artır veya boş bırak.', 'bad');
  }
  const effectiveCap = Math.max(gasCapGwei, customGwei, feeAtArm ? Math.ceil(effectiveGwei(feeAtArm) * 100) / 100 : 0);
  const valueWei = valuePer * BigInt(state.qty);
  const native = CHAINS[state.chain].native;
  const label = state.probe.meta.name || state.probe.meta.symbol || `Kontrat ${shortAddress(state.probe.address)}`;
  const methodLabel = state.probe.method?.kind === 'seadrop' ? 'OpenSea public drop' : 'otomatik seçildi';
  const stageInfo = state.probe.publicStage;
  const stage = state.probe.status === 'no-public-stage' ? {
    kind: 'public', missing: true, startTime: 0, endTime: 0,
  } : stageInfo ? {
    kind: 'public',
    startTime: stageInfo.startTime,
    endTime: stageInfo.endTime,
    source: stageInfo.source,
  } : null;
  const stageWaiting = Boolean(stage && stageInfo.state === 'waiting');
  const feeNow = engine.fees[state.chain] ? resolveFees(state.chain, engine.fees[state.chain]) : null;
  const gasLine = [
    customGwei > 0 ? `kendi gwei ${formatGweiValue(customGwei)}` : `${GAS_TIER_NAMES[state.prefs.gasBoost] || 'Standart'} basamak`,
    feeNow ? `~${formatGweiValue(effectiveGwei(feeNow))} gwei` : '',
    `üst sınır ${formatGweiValue(effectiveCap)} gwei`,
  ].filter(Boolean).join(' · ');
  openModal(`
    <h2>Botu başlat?</h2>
    <p class="modal-lede">Mint açıldığında işlemler imzalanır ve gönderilir. Maks fiyatını ve maks gas’ı aşmaz.</p>
    <div class="modal-list" style="margin-bottom:12px">
      <div class="wallet-mini"><b>${escapeHtml(label)}</b><code>${escapeHtml(CHAINS[state.chain].name)} · ${shortAddress(state.probe.address, 8, 6)}</code></div>
      <div class="wallet-mini"><b>${selected.length} cüzdan × ${state.qty} adet</b><code>${escapeHtml(methodLabel)} · ${valueWei > 0n ? `${formatNative(valueWei, 6)} ${native}` : 'ücretsiz'}</code></div>
      <div class="wallet-mini"><b>Gas</b><code>${escapeHtml(gasLine)}</code></div>
      ${stageWaiting ? `<div class="wallet-mini"><b>Public aşaması</b><code>${escapeHtml(formatDropTime(stage.startTime))} · işlemler önceden hazırlanır</code></div>` : ''}
    </div>
    ${selected.some((id) => {
      const wallet = state.wallets.find((item) => item.id === id);
      const record = wallet ? state.balances[`${state.chain}:${wallet.address.toLowerCase()}`] : null;
      return record && record.wei === 0n;
    }) ? '<div class="key-warning">Bazı seçili cüzdanlarda bakiye yok. Gas için o ağın parasından yükleme yapmadan işlem gönderilemez.</div>' : ''}
    <p class="modal-note">${stageWaiting
      ? `Bot ${escapeHtml(formatDropTime(stage.startTime))} saatini bekler; saat değişirse kendisi günceller. Mint ücretsiz olsa bile gas kesilir.`
      : 'Gerçek gas harcar. İşlem zincirde geri dönerse o gas geri gelmez; bot en fazla bir kez daha dener.'}</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
      <button type="button" class="btn btn-primary" id="confirmArm">Başlat</button>
    </div>
  `);
  $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
  $('confirmArm').addEventListener('click', () => {
    const task = {
      id: rid(),
      chain: state.chain,
      contract: ethers.getAddress(state.probe.address),
      method: state.probe.method,
      target: state.probe.target || state.probe.address,
      customData: custom || null,
      qty: state.qty,
      valueWei: valueWei.toString(),
      priceWei: valuePer.toString(),
      maxPriceWei: maxPrice.toString(),
      stage,
      label,
      wallets: selected,
      perWallet: Object.fromEntries(selected.map((id) => [id, {
        status: 'waiting',
        note: stageWaiting ? 'Public aşaması bekleniyor' : 'Sırada',
      }])),
      gasBoost: state.prefs.gasBoost,
      gasGwei: customGwei > 0 ? String(customGwei) : null,
      gasCapGwei: effectiveCap,
      privateSend: Boolean($('privateSend')?.checked) && state.chain === 'ethereum',
      status: 'armed',
      createdAt: new Date().toISOString(),
      attempts: 0,
      lastBlock: null,
    };
    state.tasks.unshift(task);
    if (state.tasks.length > MAX_TASKS) state.tasks = state.tasks.slice(0, MAX_TASKS);
    saveTasks();
    addLog({
      kind: 'info',
      scope: 'bot',
      chain: task.chain,
      taskId: task.id,
      message: stageWaiting
        ? `Bot kuruldu · ${label} · public aşaması ${formatDropTime(stage.startTime)} bekleniyor`
        : `Bot kuruldu · ${label} · ${selected.length} cüzdan × ${state.qty}`,
    });
    closeModal();
    renderTasks(true);
    updateRunBar();
    updateArmSummary();
    toast(stageWaiting
      ? `Bot kuruldu. ${formatDropTime(stage.startTime)} açılışını bekliyor.`
      : 'Bot başladı. Mint açılınca işlemler gönderilecek.', 'good');
  });
}

/* ---------------------------------------------------------------- engine */

/* ---------------------------------------------------------------- sidebar */

const THEME_KEY = 'yarrix.theme.v1';

function initSidebar() {
  const winter = initWinter();
  const buttons = document.querySelectorAll('[data-theme-pick]');
  const mark = () => buttons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.themePick === document.documentElement.dataset.theme));
  });
  buttons.forEach((button) => button.addEventListener('click', () => {
    document.documentElement.dataset.theme = button.dataset.themePick;
    try { localStorage.setItem(THEME_KEY, button.dataset.themePick); } catch { /* ignore */ }
    mark();
    winter.refresh();
  }));
  mark();
  setInterval(() => { if (!document.hidden) renderClock(); }, 50);
}

/** Server-corrected time, because that is what decides when a mint opens. */
function renderClock() {
  const now = new Date(trueNow());
  $('sideMs').textContent = `.${String(now.getMilliseconds()).padStart(3, '0')}`;
  const time = now.toLocaleTimeString('tr-TR');
  if ($('sideTime').textContent === time) return;
  $('sideTime').textContent = time;
  $('sideDate').textContent = now.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
  const node = $('sideClockState');
  const measured = clock.samples.length >= 3;
  const skew = Math.round(clock.skew / 1000);
  node.className = measured ? (skew ? 'warn' : 'good') : '';
  node.textContent = !measured ? 'Saat ölçülüyor' : skew ? `${Math.abs(skew)} sn düzeltildi` : 'Saat doğru';
}

function startEngine() {
  if (engine.timer) return;
  try {
    const worker = new Worker('/js/ticker-worker.mjs?v=1.8.0', { type: 'module' });
    worker.onmessage = tick;
    worker.onerror = () => { worker.terminate(); engine.timer = setInterval(tick, 100); };
    worker.postMessage(100);
    engine.timer = worker;
  } catch {
    engine.timer = setInterval(tick, 100);
  }
}

const isLive = (task) => task.status === 'armed' || task.status === 'running';
const hasSent = (task) => (task.wallets || []).some((id) => task.perWallet?.[id]?.status === 'sent');

function tick() {
  if (!state.unlocked) return;
  mintEngine.tick();
  const now = Date.now();
  if (now - (engine.lastRender || 0) < 300) return;
  engine.lastRender = now;
  const live = state.tasks.some((task) => isLive(task) || hasSent(task));
  if (live || taskSignature() !== engine.lastRenderSig) {
    renderTasks();
    updateRunBar();
  }
  if (state.view === 'bot' && now - (engine.lastSummary || 0) >= 1000) {
    engine.lastSummary = now;
    updateArmSummary();
  }
  keepAwake(state.tasks.some(isLive) || state.solTasks.some(isLive));
  if (live && now - (engine.lastSave || 0) > 5000) {
    engine.lastSave = now;
    saveTasks();
  }
  if (!engine.solBusy) {
    engine.solBusy = true;
    pollSolana().catch((error) => console.warn('[solana]', error)).finally(() => { engine.solBusy = false; });
  }
}

/** Stops the screen (and with it the laptop) from sleeping while a bot waits. */
async function keepAwake(wanted) {
  if (!navigator.wakeLock || engine.wakeBusy) return;
  const held = engine.wakeLock && !engine.wakeLock.released;
  if (wanted === Boolean(held) || (wanted && document.hidden)) return;
  engine.wakeBusy = true;
  try {
    if (wanted) engine.wakeLock = await navigator.wakeLock.request('screen');
    else await engine.wakeLock.release();
  } catch { /* denied, for example on low battery */ }
  setTimeout(() => { engine.wakeBusy = false; }, 2000);
}

const ENGINE_TIMEOUT = 4000;

function taskFees(task, inputs) {
  return resolveFees(task.chain, inputs, {
    boost: task.gasBoost, gasGwei: task.gasGwei ?? '', capGwei: taskGasCap(task),
  });
}
function taskGasCap(task) {
  return Number(task.gasCapGwei) || CHAINS[task.chain].gas.capGwei;
}
taskFees.cap = (task) => gweiToWei(taskGasCap(task));

const mintEngine = createMintEngine({
  now: trueNow,
  chains: CHAINS,
  blocks: engine.blocks,
  rpc: (chainKey, method, params) => rpc(chainKey, method, params, ENGINE_TIMEOUT),
  rpcBatch: (chainKey, calls) => rpcBatch(chainKey, calls, ENGINE_TIMEOUT),
  broadcast: broadcastRaw,
  getFees: engineFees,
  resolveFees: taskFees,
  async sign(wallet, tx) {
    const raw = await new ethers.Wallet(wallet.privateKey).signTransaction(tx);
    return { raw, hash: ethers.keccak256(raw) };
  },
  getTasks: () => state.tasks,
  getWallet: (id) => state.wallets.find((wallet) => wallet.id === id),
  save: saveTasks,
  log: (entry) => addLog({ scope: 'bot', ...entry }),
  chime,
  readStage: readPublicStage,
  readPrice: readContractPrice,
  discoverPrice: discoverValue,
  format: (wei) => formatNative(wei, 6),
  short: shortAddress,
  onBalance(chainKey, address, wei) {
    const record = { wei, at: Date.now() };
    const key = `${chainKey}:${address.toLowerCase()}`;
    engine.balances[key] = record;
    state.balances[key] = record;
  },
});

/** Fees for sending: a recent reading at once, refreshed in the background. */
async function engineFees(chainKey, force = false) {
  const cached = engine.fees[chainKey];
  const age = cached ? Date.now() - cached.at : Infinity;
  engine.feeReads ||= {};
  const refresh = () => {
    engine.feeReads[chainKey] ||= getFeeInputs(chainKey, true).finally(() => { engine.feeReads[chainKey] = null; });
    return engine.feeReads[chainKey];
  };
  if (!force && age < 15000) {
    if (age > 3000) refresh();
    return cached;
  }
  return refresh();
}

async function readPublicStage(chainKey, nft) {
  const info = await readSeadropInfo(chainKey, nft);
  if (info.failed) throw transportError('Aşama okunamadı');
  const configured = isPublicDropConfigured(info.drop);
  return {
    configured,
    price: info.drop?.price ?? 0n,
    startTime: info.drop?.startTime || 0,
    endTime: info.drop?.endTime || 0,
    feeRecipient: info.feeRecipient,
  };
}

/** Current price from the contract's own getters, or null if it has none. */
async function readContractPrice(chainKey, address) {
  const results = await rpcBatch(chainKey, PRICE_GETTERS.map((getter) => [
    'eth_call', [{ to: address, data: getter.selector }, 'latest'],
  ]), ENGINE_TIMEOUT);
  const prices = results.map((item) => (item?.result ? decodeUint(item.result) : null)).filter((value) => value !== null);
  return prices.length ? (prices.find((value) => value > 0n) ?? 0n) : null;
}

async function getFeeInputs(chainKey, force = false) {
  const cached = engine.fees[chainKey];
  if (!force && cached && Date.now() - cached.at < 4000) return cached;
  const cfg = CHAINS[chainKey];
  try {
    if (cfg.gas.legacy) {
      const gasPrice = BigInt(await rpc(chainKey, 'eth_gasPrice'));
      const value = { baseFee: 0n, gasPrice, tip: 0n, at: Date.now() };
      engine.fees[chainKey] = value;
      return value;
    }
    const block = await rpc(chainKey, 'eth_getBlockByNumber', ['latest', false]);
    const baseFee = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
    let tip;
    try {
      tip = BigInt(await rpc(chainKey, 'eth_maxPriorityFeePerGas'));
    } catch {
      tip = gweiToWei(cfg.gas.tipGwei);
    }
    const floor = gweiToWei(cfg.gas.tipGwei);
    if (tip < floor) tip = floor;
    if (tip < 0n) tip = 0n;
    const value = { baseFee, gasPrice: 0n, tip, at: Date.now() };
    engine.fees[chainKey] = value;
    return value;
  } catch {
    return null;
  }
}

function stopTask(taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task || (task.status !== 'running' && task.status !== 'armed')) return;
  mintEngine.stopTask(task, 'Kullanıcı durdurdu');
  renderTasks(true);
  updateRunBar();
}

function removeTask(taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;
  if (task.status === 'running' || task.status === 'armed') {
    mintEngine.stopTask(task, 'Kullanıcı durdurdu');
  }
  state.tasks = state.tasks.filter((item) => item.id !== taskId);
  saveTasks();
  renderTasks(true);
  updateRunBar();
}

/* ---------------------------------------------------------------- Solana engine */

function solTaskSignature() {
  return state.solTasks.map((task) => {
    const walletStates = (task.wallets || []).map((id) => `${id}:${task.perWallet?.[id]?.status || ''}`).join(',');
    return `${task.id}:${task.status}:${walletStates}`;
  }).join('|');
}

function renderSolTasks(force = false) {
  const signature = solTaskSignature();
  if (!force && signature === engine.solLastRenderSig) {
    updateSolTaskLiveBits();
    return;
  }
  engine.solLastRenderSig = signature;
  const list = $('solTaskList');
  if (!list) return;
  list.innerHTML = state.solTasks.map(solTaskCardHtml).join('');
  $('solTaskEmpty').hidden = state.solTasks.length > 0;
  updateSolTaskLiveBits();
  updateSolLiveHeader();
}

function solTaskCardHtml(task) {
  const qty = 1;
  const selected = task.wallets || [];
  const statusClasses = { armed: 'running', running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' };
  const statusLabels = { armed: 'SIRADA', running: 'ÇALIŞIYOR', done: 'TAMAM', failed: 'BAŞARISIZ', stopped: 'DURDU' };
  const walletEntries = selected.map((id) => {
    const wallet = state.solWallets.find((item) => item.id === id);
    const progress = task.perWallet?.[id] || { status: 'waiting', note: 'Sırada' };
    const stateMark = progress.status === 'confirmed' ? '✓'
      : progress.status === 'failed' ? '!' : progress.status === 'sent' ? '↑' : '·';
    const address = wallet ? shortAddress(wallet.address, 4, 4) : 'cüzdan?';
    const addressNode = progress.signature
      ? `<a class="task-tx" href="${explorerTx('solana', progress.signature)}" target="_blank" rel="noopener">${address} ↗</a>`
      : `<code>${address}</code>`;
    return `
      <div class="task-wallet ${progress.lowBalance ? 'low' : ''}">
        <span class="wallet-state ${progress.status}">${stateMark}</span>
        ${addressNode}
        <span class="task-note" data-sol-note="${task.id}:${id}">${escapeHtml(progress.note || '')}</span>
      </div>
    `;
  }).join('');
  const confirmed = selected.filter((id) => task.perWallet?.[id]?.status === 'confirmed').length;
  const total = selected.length;
  const percent = total ? Math.round((confirmed / total) * 100) : 0;
  const price = BigInt(task.priceLamports || '0');
  return `
    <article class="task-card sol-task ${statusClasses[task.status] || ''}" data-sol-task-id="${escapeHtml(task.id)}">
      <div class="task-top">
        <span class="task-title" title="${escapeHtml(task.label || '')}">${escapeHtml(task.label || shortAddress(task.candyMachine, 4, 4))}</span>
        <span class="task-chain">Solana</span>
        <span class="task-badge ${statusClasses[task.status] || ''}">${statusLabels[task.status] || task.status}</span>
      </div>
      <div class="task-meta">
        <span>Slot <b data-sol-live-slot="${task.id}">${task.lastBlock ? task.lastBlock.toLocaleString('tr-TR') : '—'}</b></span>
        <span><b>${total}</b> cüzdan × <b>${qty}</b></span>
        <span>${price > 0n ? `${formatSol(price, 4)} SOL` : 'ücretsiz'}</span>
        ${task.group ? `<span>grup: <b>${escapeHtml(task.group)}</b></span>` : ''}
      </div>
      <div class="task-progress"><i style="width:${percent}%"></i></div>
      <div class="task-wallets">${walletEntries}</div>
      <div class="task-actions">
        ${(task.status === 'running' || task.status === 'armed')
          ? `<button type="button" class="link-btn" data-sol-task-action="stop" data-sol-task="${escapeHtml(task.id)}">Durdur</button>`
          : `<button type="button" class="link-btn" data-sol-task-action="remove" data-sol-task="${escapeHtml(task.id)}">Temizle</button>`}
        <button type="button" class="link-btn" data-sol-task-action="view" data-sol-task="${escapeHtml(task.id)}">Candy Machine ↗</button>
      </div>
    </article>
  `;
}

function updateSolTaskLiveBits() {
  document.querySelectorAll('[data-sol-live-slot]').forEach((node) => {
    const task = state.solTasks.find((item) => item.id === node.getAttribute('data-sol-live-slot'));
    if (!task) return;
    node.textContent = task.lastBlock ? task.lastBlock.toLocaleString('tr-TR') : '—';
  });
  document.querySelectorAll('[data-sol-note]').forEach((node) => {
    const [taskId, walletId] = String(node.getAttribute('data-sol-note')).split(':');
    const task = state.solTasks.find((item) => item.id === taskId);
    const note = task?.perWallet?.[walletId]?.note;
    if (note !== undefined) node.textContent = note;
  });
  updateSolLiveHeader();
}

function updateSolLiveHeader() {
  const active = state.solTasks.filter((task) => task.status === 'running' || task.status === 'armed');
  const dot = $('solLiveDot');
  const title = $('solLiveTitle');
  const slot = $('solLiveSlot');
  if (!dot || !title) return;
  if (!active.length) {
    title.textContent = 'Solana botu beklemede';
    dot.classList.remove('on');
    if (slot) slot.textContent = '—';
    return;
  }
  title.textContent = 'Solana botu çalışıyor';
  dot.classList.add('on');
  if (slot) slot.textContent = engine.solSlot ? `#${engine.solSlot.toLocaleString('tr-TR')}` : '—';
}

async function pollSolana() {
  const active = state.solTasks.filter((task) => task.status === 'armed' || task.status === 'running');
  const watching = state.solTasks.filter((task) => (task.wallets || []).some((id) => task.perWallet?.[id]?.status === 'sent'));
  if (!active.length && !watching.length) return;
  let kit;
  try { kit = await getSolKit(); } catch { return; }
  let slot;
  try {
    slot = Number(await kit.slot());
  } catch (error) {
    engine.solErrorAt ||= 0;
    if (Date.now() - engine.solErrorAt > 30000) {
      engine.solErrorAt = Date.now();
      addSolLog({ kind: 'bad', message: `Solana RPC hatası: ${error.message}` });
    }
    return;
  }
  const previous = engine.solSlot;
  engine.solSlot = slot;
  if (previous === null || slot > previous) {
    for (const task of active) await evaluateSolTask(task, slot);
  }
  if (watching.length) await checkSolReceipts(watching);
  if (Date.now() - (engine.solLastSave || 0) > 5000) {
    saveSolTasks();
    engine.solLastSave = Date.now();
  }
  renderSolTasks();
}

async function evaluateSolTask(task, slot) {
  if (task.status !== 'armed' && task.status !== 'running') return;
  if (task.status === 'armed') {
    task.status = 'running';
    task.startedAt = task.startedAt || new Date().toISOString();
    addSolLog({
      kind: 'info', taskId: task.id,
      message: `Solana botu çalışıyor · ${task.label || shortAddress(task.candyMachine, 4, 4)} · slot ${slot.toLocaleString('tr-TR')}`,
    });
  }
  task.attempts = (task.attempts || 0) + 1;
  task.lastBlock = slot;
  const waiting = (task.wallets || []).filter((id) => task.perWallet?.[id]?.status === 'waiting');
  if (!waiting.length) {
    solFinishIfDone(task);
    return;
  }
  const batch = waiting.slice(0, SOL_WALLETS_PER_SLOT);
  for (const walletId of batch) {
    await trySolWallet(task, walletId, slot);
    if (state.solTasks.find((item) => item.id === task.id)?.status !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  solFinishIfDone(task);
}

function solErrorText(simulation) {
  const logs = (simulation?.logs || []).join('\n');
  const errText = typeof simulation?.err === 'string' ? simulation.err : JSON.stringify(simulation?.err || '');
  if (/InvalidAccountForFee|InsufficientFunds|insufficient lamports/i.test(errText)) return 'SOL yok · cüzdana SOL gönder';
  if (/RequiredGroupLabelNotFound/i.test(logs)) return 'Grup seçilmeli';
  if (/AfterEndDate/i.test(logs)) return 'Mint sona erdi';
  if (/BeforeStartDate/i.test(logs)) return 'Mint henüz başlamadı';
  if (/IncorrectOwner|AccountOwnedByWrongProgram|AccountNotInitialized/i.test(logs)) return 'Candy Machine adresi geçersiz';
  if (/InvalidAccountForFee|InsufficientFunds|insufficient funds|insufficient lamports/i.test(logs)) return 'SOL yok · cüzdana SOL gönder';
  if (/range end index 36/i.test(logs)) return 'Koleksiyon kaydı eksik';
  if (/MintLimit|mint limit/i.test(logs)) return 'Cüzdan limiti dolmuş';
  if (/allow.?list/i.test(logs)) return 'Allowlist gerekli';
  const message = logs.match(/Error Message: ([^.\n]+)/);
  if (message) return message[1].slice(0, 90);
  return simulation?.err ? JSON.stringify(simulation.err).slice(0, 90) : 'Bilinmeyen hata';
}

async function trySolWallet(task, walletId, slot) {
  const lockKey = `${task.id}:${walletId}`;
  if (engine.solLocks.has(lockKey)) return;
  const wallet = state.solWallets.find((item) => item.id === walletId);
  const progress = task.perWallet?.[walletId];
  if (!wallet || !progress) return;
  engine.solLocks.add(lockKey);
  try {
    const kit = await getSolKit();
    const result = await kit.tryMint({
      walletSecret: wallet.secretKey,
      candyMachine: task.candyMachine,
      group: task.group || null,
      maxPriceLamports: task.maxPriceLamports || '0',
      priorityMicroLamports: Number(task.priorityMicroLamports) || 0,
      send: true,
    });
    if (result.skipped === 'soldout') {
      stopSolTaskInternal(task, 'Tükendi', 'failed');
      return;
    }
    if (result.skipped === 'ended') {
      stopSolTaskInternal(task, 'Mint sona erdi', 'failed');
      return;
    }
    if (result.skipped === 'early') {
      progress.note = `Başlangıç: ${new Date(result.startAt * 1000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
      return;
    }
    if (result.skipped === 'price') {
      progress.note = 'Fiyat maks üstü';
      return;
    }
    if (result.sent) {
      progress.status = 'sent';
      progress.signature = result.signature;
      progress.sentAt = Date.now();
      progress.sentBlock = slot;
      progress.lastCheckAt = 0;
      progress.note = 'Gönderildi';
      progress.lowBalance = false;
      saveSolTasks();
      addSolLog({
        kind: 'good', taskId: task.id, signature: result.signature,
        message: `${shortAddress(wallet.address, 4, 4)} · Solana işlemi gönderildi`,
      });
      chime('good');
      return;
    }
    if (result.botTaxed) {
      progress.note = 'Mint kapalı · bot vergisi kesilmedi';
      if ((task.attempts || 0) % 25 === 1) {
        addSolLog({
          kind: 'info', taskId: task.id,
          message: `${shortAddress(wallet.address, 4, 4)} · mint kapalı (bot vergisi kesilmesin diye gönderilmedi)`,
        });
      }
      return;
    }
    if (result.simulation?.err) {
      const reason = solErrorText(result.simulation);
      progress.note = reason.slice(0, 90);
      if (/limit|already|dolmuş/i.test(reason)) {
        progress.status = 'skipped';
        addSolLog({ kind: 'warn', taskId: task.id, message: `${shortAddress(wallet.address, 4, 4)} · ${reason}` });
      } else if (/SOL yok/i.test(reason)) {
        progress.lowBalance = true;
      }
      if (progress.note !== progress.lastLoggedNote && (task.attempts || 0) % 15 === 1) {
        progress.lastLoggedNote = progress.note;
        addSolLog({ kind: 'info', taskId: task.id, message: `${shortAddress(wallet.address, 4, 4)} · ${reason}` });
      }
      return;
    }
    progress.note = 'Mint açık';
  } catch (error) {
    progress.note = String(error.message || 'İşlem gönderilemedi').slice(0, 100);
    progress.failCount = (progress.failCount || 0) + 1;
    if (progress.failCount <= 3) {
      addSolLog({ kind: 'bad', taskId: task.id, message: `${shortAddress(wallet.address, 4, 4)} · ${progress.note}` });
    }
  } finally {
    engine.solLocks.delete(lockKey);
  }
}

async function checkSolReceipts(tasks) {
  let kit;
  try { kit = await getSolKit(); } catch { return; }
  for (const task of tasks) {
    if (!task.perWallet) continue;
    for (const walletId of task.wallets || []) {
      const progress = task.perWallet[walletId];
      if (!progress || progress.status !== 'sent' || !progress.signature) continue;
      const now = Date.now();
      if (now - (progress.lastCheckAt || 0) < 1600) continue;
      progress.lastCheckAt = now;
      let status;
      try { status = await kit.status(progress.signature); } catch { continue; }
      const address = shortAddress(state.solWallets.find((wallet) => wallet.id === walletId)?.address || '', 4, 4);
      if (status === 'confirmed') {
        progress.status = 'confirmed';
        progress.note = 'Tamamlandı';
        addSolLog({ kind: 'good', taskId: task.id, signature: progress.signature, message: `${address} · Solana işlemi onaylandı` });
        saveSolTasks();
        chime('good');
        continue;
      }
      if (status === 'failed') {
        progress.status = 'failed';
        progress.note = 'İşlem başarısız';
        addSolLog({ kind: 'bad', taskId: task.id, signature: progress.signature, message: `${address} · Solana işlemi başarısız` });
        saveSolTasks();
        continue;
      }
      if (now - (progress.sentAt || now) > 120000) {
        progress.status = 'failed';
        progress.note = 'Zaman aşımı · işlem onaylanmadı';
        addSolLog({ kind: 'bad', taskId: task.id, signature: progress.signature, message: `${address} · Solana zaman aşımı` });
        saveSolTasks();
      }
    }
    solFinishIfDone(task);
  }
}

function solFinishIfDone(task) {
  if (task.status !== 'running' && task.status !== 'armed') return;
  const statuses = (task.wallets || []).map((id) => task.perWallet?.[id]?.status || 'skipped');
  if (!statuses.length) return;
  if (!statuses.every((status) => ['confirmed', 'failed', 'skipped'].includes(status))) return;
  const confirmed = statuses.filter((status) => status === 'confirmed').length;
  task.status = confirmed > 0 ? 'done' : 'failed';
  task.finishedAt = new Date().toISOString();
  addSolLog({
    kind: confirmed > 0 ? 'good' : 'warn',
    taskId: task.id,
    message: confirmed > 0 ? `Solana botu tamamlandı · ${confirmed} cüzdan başarılı` : 'Solana botu tamamlandı · başarılı işlem yok',
  });
  if (confirmed > 0) chime('good');
  saveSolTasks();
}

function stopSolTaskInternal(task, reason, status = 'stopped') {
  task.status = status;
  task.finishedAt = new Date().toISOString();
  for (const walletId of task.wallets || []) {
    const progress = task.perWallet?.[walletId];
    if (progress && progress.status === 'waiting') {
      progress.status = 'skipped';
      progress.note = reason;
    }
  }
  addSolLog({ kind: status === 'failed' ? 'bad' : 'warn', taskId: task.id, message: `Solana botu durdu · ${reason}` });
  saveSolTasks();
}

function stopSolTask(taskId) {
  const task = state.solTasks.find((item) => item.id === taskId);
  if (!task || (task.status !== 'running' && task.status !== 'armed')) return;
  stopSolTaskInternal(task, 'Kullanıcı durdurdu', 'stopped');
  renderSolTasks(true);
}

function removeSolTask(taskId) {
  const task = state.solTasks.find((item) => item.id === taskId);
  if (!task) return;
  if (task.status === 'running' || task.status === 'armed') {
    stopSolTaskInternal(task, 'Kullanıcı durdurdu', 'stopped');
  }
  state.solTasks = state.solTasks.filter((item) => item.id !== taskId);
  saveSolTasks();
  renderSolTasks(true);
}



function taskSignature() {
  return state.tasks.map((task) => {
    const walletStates = (task.wallets || []).map((id) => `${id}:${task.perWallet?.[id]?.status || ''}`).join(',');
    return `${task.id}:${task.status}:${stageIsWaiting(task)}:${task.stage?.startTime || 0}:${task.valueWei}:${walletStates}`;
  }).join('|');
}

function renderTasks(force = false) {
  const signature = taskSignature();
  if (!force && signature === engine.lastRenderSig) {
    updateTaskLiveBits();
    return;
  }
  engine.lastRenderSig = signature;
  const list = $('taskList');
  if (!list) return;
  list.innerHTML = state.tasks.map(taskCardHtml).join('');
  $('taskEmpty').hidden = state.tasks.length > 0;
  updateTaskLiveBits();
}

function safeBigInt(value, fallback = 0n) {
  try { return BigInt(value ?? 0); } catch { return fallback; }
}

function stageIsWaiting(task) {
  const stage = task.stage?.kind === 'public' ? task.stage : null;
  return Boolean(stage && (stage.missing || (stage.startTime && trueNow() < stage.startTime * 1000)));
}

const WALLET_STATUS = { waiting: 'bekliyor', sent: 'gönderildi', confirmed: 'mint tamam', failed: 'başarısız', skipped: 'atlandı' };

/** "2 mint tamam · 1 gönderildi" */
function walletCountsText(task) {
  const counts = {};
  for (const id of task.wallets || []) {
    const status = task.perWallet?.[id]?.status || 'waiting';
    counts[status] = (counts[status] || 0) + 1;
  }
  return ['confirmed', 'sent', 'waiting', 'failed', 'skipped'].filter((key) => counts[key])
    .map((key) => `<span class="count ${key}"><b>${counts[key]}</b> ${WALLET_STATUS[key]}</span>`).join('');
}

function taskCardHtml(task) {
  const chain = CHAINS[task.chain];
  const qty = Number(task.qty) || 1;
  const valueWei = safeBigInt(task.valueWei);
  const statusClasses = { armed: 'running', running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' };
  const statusLabels = { armed: 'SIRADA', running: 'ÇALIŞIYOR', done: 'TAMAM', failed: 'BAŞARISIZ', stopped: 'DURDU' };
  const stage = task.stage?.kind === 'public' ? task.stage : null;
  const stageWaiting = stageIsWaiting(task);
  const badgeClass = stageWaiting ? 'stage' : (statusClasses[task.status] || '');
  const badgeLabel = stageWaiting ? 'AÇILIŞ BEKLİYOR' : (statusLabels[task.status] || task.status);
  const walletEntries = (task.wallets || []).map((id) => {
    const wallet = state.wallets.find((item) => item.id === id);
    const progress = task.perWallet?.[id] || { status: 'waiting', note: 'Sırada' };
    const stateMark = progress.status === 'confirmed' ? '✓'
      : progress.status === 'failed' ? '!' : progress.status === 'sent' ? '↑' : '·';
    const address = wallet ? shortAddress(wallet.address, 5, 4) : 'cüzdan?';
    const addressNode = progress.txHash && task.chain
      ? `<a class="task-tx" href="${explorerTx(task.chain, progress.txHash)}" target="_blank" rel="noopener">${address} ↗</a>`
      : `<code>${address}</code>`;
    return `
      <div class="task-wallet ${progress.lowBalance ? 'low' : ''}">
        <span class="wallet-state ${progress.status}">${stateMark}</span>
        ${addressNode}
        <span class="task-note" data-note="${task.id}:${id}">${escapeHtml(progress.note || '')}</span>
      </div>
    `;
  }).join('');
  const confirmed = (task.wallets || []).filter((id) => task.perWallet?.[id]?.status === 'confirmed').length;
  const total = (task.wallets || []).length;
  const percent = total ? Math.round((confirmed / total) * 100) : 0;
  return `
    <article class="task-card ${statusClasses[task.status] || ''}" data-task-id="${escapeHtml(task.id)}">
      <div class="task-top">
        <span class="task-title" title="${escapeHtml(task.label || '')}">${escapeHtml(task.label || shortAddress(task.contract))}</span>
        <span class="task-chain">${escapeHtml(chain.short)}</span>
        <span class="task-badge ${badgeClass}">${badgeLabel}</span>
      </div>
      ${stage ? `
      <div class="task-stage">
        <span class="stage-label">${stageWaiting ? 'Açılışa kalan' : 'Public aşaması'}</span>
        <span class="stage-countdown" data-stage-countdown="${task.id}">${stageCountdownText(task)}</span>
        ${stage.startTime ? `<small>${formatDropTime(stage.startTime)}</small>` : ''}
      </div>` : ''}
      <div class="task-meta">
        <span><b>${total}</b> cüzdan × <b>${qty}</b></span>
        <span data-task-price="${task.id}">${valueWei > 0n ? `${formatNative(valueWei, 5)} ${chain.native}` : 'ücretsiz'}</span>
        <span>Blok <b data-live-block="${task.id}">${task.lastBlock ? task.lastBlock.toLocaleString('tr-TR') : '—'}</b></span>
      </div>
      <div class="task-progress"><i style="width:${percent}%"></i></div>
      <div class="task-counts">${walletCountsText(task)}</div>
      <div class="task-wallets">${walletEntries}</div>
      <div class="task-actions">
        ${(task.status === 'running' || task.status === 'armed')
          ? `<button type="button" class="link-btn" data-task-action="stop" data-task="${escapeHtml(task.id)}">Durdur</button>`
          : `<button type="button" class="link-btn" data-task-action="remove" data-task="${escapeHtml(task.id)}">Temizle</button>`}
        <button type="button" class="link-btn" data-task-action="view" data-task="${escapeHtml(task.id)}">Kontrat ↗</button>
      </div>
    </article>
  `;
}

function updateTaskLiveBits() {
  document.querySelectorAll('[data-live-block]').forEach((node) => {
    const task = state.tasks.find((item) => item.id === node.getAttribute('data-live-block'));
    if (!task) return;
    node.textContent = task.lastBlock ? task.lastBlock.toLocaleString('tr-TR') : '—';
  });
  document.querySelectorAll('[data-note]').forEach((node) => {
    const [taskId, walletId] = String(node.getAttribute('data-note')).split(':');
    const task = state.tasks.find((item) => item.id === taskId);
    const note = task?.perWallet?.[walletId]?.note;
    if (note !== undefined) node.textContent = note;
  });
  document.querySelectorAll('[data-stage-countdown]').forEach((node) => {
    const task = state.tasks.find((item) => item.id === node.getAttribute('data-stage-countdown'));
    if (task) node.textContent = stageCountdownText(task);
  });
  updateBlockLabel();
  updateRunBar();
}

/** The checklist beside the form: what could still make the user miss a mint. */
function updateReadiness() {
  const list = $('readyList');
  if (!list || state.view !== 'bot') return;
  const selected = state.wallets.filter((wallet) => state.selectedWallets.has(wallet.id));
  const price = probeUnitPrice() * BigInt(state.qty);
  const fees = engine.fees[state.chain] ? resolveFees(state.chain, engine.fees[state.chain]) : null;
  const need = price + (fees ? MINT_GAS_UNITS * fees.maxFeePerGas : 0n);
  const records = selected.map((wallet) => state.balances[`${state.chain}:${wallet.address.toLowerCase()}`]);
  const known = records.filter(Boolean);
  const funded = known.filter((record) => record.wei > 0n && record.wei >= need).length;
  const latency = Math.round(clock.latency);
  const skew = Math.round(clock.skew / 1000);
  const native = CHAINS[state.chain].native;
  const rows = [
    latency
      ? [latency < 600 ? 'ok' : 'warn', 'Ağ hızı', `${latency} ms${latency < 600 ? '' : ' · yavaş'}`]
      : ['wait', 'Ağ hızı', 'ölçülüyor'],
    ['ok', 'Saat', skew ? `${Math.abs(skew)} sn kayma düzeltildi` : 'doğru'],
    !selected.length ? ['wait', 'Bakiye', 'cüzdan seç']
      : known.length < selected.length ? ['wait', 'Bakiye', 'okunuyor']
        : [funded === selected.length ? 'ok' : 'bad', 'Bakiye', funded === selected.length
          ? `${funded} cüzdan hazır`
          : `${selected.length - funded} cüzdanda eksik · ~${formatNative(need, 5)} ${native}`],
  ];
  const html = rows.map(([kind, label, text]) => `<li class="${kind}"><i></i><span>${label}</span><b>${escapeHtml(text)}</b></li>`).join('');
  if (engine.readyHtml !== html) { engine.readyHtml = html; list.innerHTML = html; }
}

function updateBlockLabel() {
  const active = state.tasks.filter((task) => task.status === 'running' || task.status === 'armed');
  const node = $('liveBlock');
  if (!node) return;
  if (!active.length) {
    node.textContent = '—';
    return;
  }
  const block = engine.blocks[active[0].chain]?.number;
  node.textContent = block ? `#${block.toLocaleString('tr-TR')}` : '—';
}

function updateRunBar() {
  const active = state.tasks.filter((task) => task.status === 'running' || task.status === 'armed');
  const bar = $('runBar');
  if (!bar) return;
  bar.hidden = active.length === 0;
  if (active.length) {
    const chains = [...new Set(active.map((task) => CHAINS[task.chain].short))].join(', ');
    const waiting = active.filter((task) => stageIsWaiting(task));
    if (waiting.length === active.length) {
      const next = waiting.reduce((min, task) => Math.min(min, task.stage.startTime ? task.stage.startTime * 1000 : Infinity), Infinity);
      $('runBarText').textContent = next < Infinity
        ? `${active.length} bot · açılışa ${formatCountdown(next - trueNow())}`
        : `${active.length} bot · public aşamasının yayınlanması bekleniyor`;
      $('liveTitle').textContent = 'Açılış bekleniyor';
      document.title = `● Public bekleniyor · Yarrix`;
    } else {
      $('runBarText').textContent = `${active.length} bot çalışıyor · ${chains}`;
      $('liveTitle').textContent = 'Bot çalışıyor';
      document.title = `● ${active.length} bot · Yarrix`;
    }
    $('liveDot').classList.add('on');
  } else {
    $('liveTitle').textContent = 'Bot beklemede';
    $('liveDot').classList.remove('on');
    document.title = 'Yarrix';
  }
}

function chime() {
  playSound(state.sound.id, state.sound.volume);
}

/* ---------------------------------------------------------------- history */

function renderHistory() {
  const list = $('historyList');
  const empty = $('historyEmpty');
  if (!list) return;
  const filter = state.historyFilter;
  const rows = state.logs.filter((entry) => {
    if (filter === 'all') return true;
    if (filter === 'tx') return Boolean(entry.txHash);
    if (filter === 'wallet') return entry.scope === 'wallet';
    if (filter === 'fund') return entry.scope === 'fund';
    return entry.scope === 'bot' || entry.scope === 'system';
  }).slice().reverse();
  if (!rows.length) {
    list.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  list.innerHTML = rows.map((entry) => {
    const date = new Date(entry.ts);
    const today = new Date();
    const sameDay = date.toDateString() === today.toDateString();
    const time = sameDay
      ? date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
      : `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')} ${date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
    const chain = entry.chain ? CHAINS[entry.chain] : null;
    const tag = entry.txHash ? 'TX' : entry.scope === 'wallet' ? 'CÜZDAN' : entry.scope === 'fund' ? 'FON' : entry.scope === 'system' ? 'SİSTEM' : 'BOT';
    return `
      <div class="history-row ${entry.kind}">
        <span class="history-time">${time}</span>
        <span class="history-chain-dot" style="--chain-color:${chain ? chain.color : 'var(--faint)'}"></span>
        <div class="history-body">
          <div class="history-msg">${escapeHtml(entry.message)}<span class="history-tag">${tag}</span></div>
          ${entry.txHash && entry.chain ? `<a class="history-tx" href="${explorerTx(entry.chain, entry.txHash)}" target="_blank" rel="noopener">${shortAddress(entry.txHash, 8, 6)} <svg class="ico" style="width:10px;height:10px"><use href="#i-out"></use></svg></a>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

/* ---------------------------------------------------------------- events */

function bindEvents() {
  document.querySelectorAll('[data-view-link]').forEach((node) => {
    node.addEventListener('click', () => setView(node.dataset.viewLink));
  });
  window.addEventListener('hashchange', () => setView(location.hash.slice(1), { push: false }));

  $('chainSelect').addEventListener('change', (event) => setChain(event.target.value));
  $('vaultChip').addEventListener('click', vaultMenu);
  $('headerGas').addEventListener('click', async () => {
    await refreshGasLive({ force: true });
    toast('Gas ücreti güncellendi.', 'good');
  });

  $('genWalletBtn').addEventListener('click', generateWallet);
  $('genWalletEmptyBtn').addEventListener('click', () => {
    if (state.unlocked) return generateWallet();
    return showLegacyVaultModal();
  });
  $('importWalletBtn').addEventListener('click', showImportModal);
  $('importWalletEmptyBtn').addEventListener('click', showImportModal);
  $('restoreEmptyBtn').addEventListener('click', () => state.unlocked ? restoreFromTextModal() : showLegacyVaultModal());
  $('refreshBalancesBtn').addEventListener('click', () => {
    refreshBalances(true);
    refreshFundBalances(true);
    toast('Bakiyeler yenileniyor…');
  });
  $('backupBtn').addEventListener('click', backupVault);
  $('botGenWalletBtn').addEventListener('click', () => state.unlocked ? generateWallet() : showLegacyVaultModal());

  $('walletGrid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-waction]');
    if (!button) return;
    const card = button.closest('[data-wallet-id]');
    const wallet = state.wallets.find((item) => item.id === card?.dataset.walletId);
    if (!wallet) return;
    const action = button.dataset.waction;
    if (action === 'copy') copyText(wallet.address, 'Adres kopyalandı');
    if (action === 'key') showKeyModal(wallet);
    if (action === 'delete') confirmDeleteWallet(wallet);
    if (action === 'balance') refreshBalancesFor([wallet]);
    if (action === 'main') setMainWallet(wallet.id);
  });

  $('bulkTrigger').addEventListener('click', (event) => {
    event.stopPropagation();
    setBulkMenu($('bulkCreateRow').hidden);
  });
  $('bulkCreateRow').addEventListener('click', (event) => {
    const button = event.target.closest('[data-bulk]');
    if (!button) return;
    setBulkMenu(false);
    generateBulkWallets(Number(button.dataset.bulk));
  });
  $('fundChains').addEventListener('click', (event) => {
    const button = event.target.closest('[data-fund-chain]');
    if (button) setFundChain(button.dataset.fundChain);
  });
  $('fundLayers').addEventListener('click', (event) => {
    const button = event.target.closest('[data-fund-layer]');
    if (button) setFundLayer(button.dataset.fundLayer);
  });
  $('fundWalletList').addEventListener('change', (event) => {
    const input = event.target.closest('[data-fund-pick]');
    if (!input) return;
    if (input.checked) state.fund.selected.add(input.dataset.fundPick);
    else state.fund.selected.delete(input.dataset.fundPick);
    state.fund.filter = 'custom';
    input.closest('.fund-wallet')?.classList.toggle('on', input.checked);
    renderFundLayers();
    updateFundSummary();
  });
  $('fundSelectAll').addEventListener('click', () => setFundLayer('all'));
  $('fundSelectNone').addEventListener('click', () => {
    state.fund.selected.clear();
    state.fund.filter = 'custom';
    renderFundLayers();
    renderFundWalletList();
    updateFundSummary();
  });
  $('fundAmount').addEventListener('input', () => {
    state.fund.amountTouched = true;
    updateFundSummary();
  });
  $('fundSuggest').addEventListener('click', async () => {
    state.fund.amountTouched = false;
    await refreshFundSuggestion({ force: true, fill: true });
    toast('Önerilen tutar güncel gasa göre dolduruldu.', 'good');
  });
  $('fundBtn').addEventListener('click', openFundModal);
  $('fundProgress').addEventListener('click', (event) => {
    const button = event.target.closest('[data-fund-action]');
    if (!button) return;
    if (button.dataset.fundAction === 'retry') retryFunding();
    if (button.dataset.fundAction === 'copy-main') {
      const main = state.wallets.find((wallet) => wallet.main);
      if (main) copyText(main.address, 'Ana cüzdan adresi kopyalandı');
    }
  });
  $('mainWalletBox').addEventListener('click', (event) => {
    const button = event.target.closest('[data-fund-action]');
    if (!button) return;
    if (button.dataset.fundAction === 'copy-main') {
      const main = state.wallets.find((wallet) => wallet.main);
      if (main) copyText(main.address, 'Ana cüzdan adresi kopyalandı');
    }
  });

  $('botChains').addEventListener('click', (event) => {
    const button = event.target.closest('[data-chain]');
    if (button) setChain(button.dataset.chain);
  });
  $('sourceSeg').addEventListener('click', (event) => {
    const button = event.target.closest('[data-source]');
    if (button) setSourceMode(button.dataset.source);
  });
  $('checkBtn').addEventListener('click', () => checkContract());
  $('contractInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); checkContract(); }
  });
  $('qtyMinus').addEventListener('click', () => setQty(state.qty - 1));
  $('qtyPlus').addEventListener('click', () => setQty(state.qty + 1));
  document.addEventListener('click', (event) => {
    const tierButton = event.target.closest('[data-gas-tier]');
    if (tierButton) {
      setGasTier(tierButton.dataset.gasTier);
      return;
    }
    if (event.target.closest('[data-gas-refresh]')) {
      refreshGasLive({ force: true }).then(() => toast('Gas ücreti güncellendi.', 'good'));
      return;
    }
    if (!event.target.closest('.bulk-picker')) setBulkMenu(false);
  });
  document.addEventListener('input', (event) => {
    const input = event.target.closest('[data-gas-input]');
    if (input) setCustomGas(input.value);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setBulkMenu(false);
  });
  $('maxPriceInput').addEventListener('input', updateArmSummary);
  $('customDataInput').addEventListener('input', updateArmSummary);
  $('contractInput').addEventListener('input', () => {
    setSourceMode(isUrl($('contractInput').value) ? 'link' : 'contract');
    updateArmSummary();
  });
  $('contractInput').addEventListener('paste', () => setTimeout(() => {
    const value = $('contractInput').value.trim();
    if (ethers.isAddress(value) || isUrl(value)) checkContract();
  }));
  $('contractResult').addEventListener('click', (event) => {
    const button = event.target.closest('[data-accept-price]');
    if (!button) return;
    $('maxPriceInput').value = button.dataset.acceptPrice;
    updateArmSummary();
    toast('Maks fiyat kontrat fiyatına ayarlandı.', 'good');
  });
  $('selectAllBtn').addEventListener('click', () => {
    state.selectedWallets = new Set(state.wallets.map((wallet) => wallet.id));
    renderBotWallets();
    updateArmSummary();
  });
  $('selectNoneBtn').addEventListener('click', () => {
    state.selectedWallets.clear();
    renderBotWallets();
    updateArmSummary();
  });
  $('botWalletList').addEventListener('change', (event) => {
    const input = event.target.closest('[data-pick]');
    if (!input) return;
    if (input.checked) state.selectedWallets.add(input.dataset.pick);
    else state.selectedWallets.delete(input.dataset.pick);
    renderBotWallets();
    updateArmSummary();
  });
  $('armBtn').addEventListener('click', armBot);
  $('consoleClear').addEventListener('click', () => { $('console').innerHTML = ''; });
  $('taskList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-task-action]');
    if (!button) return;
    const taskId = button.dataset.task;
    if (button.dataset.taskAction === 'stop') stopTask(taskId);
    if (button.dataset.taskAction === 'remove') removeTask(taskId);
    if (button.dataset.taskAction === 'view') {
      const task = state.tasks.find((item) => item.id === taskId);
      if (task) window.open(`${CHAINS[task.chain].explorer}/address/${task.contract}`, '_blank', 'noopener');
    }
  });
  $('historyFilter').addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    state.historyFilter = button.dataset.filter;
    $('historyFilter').querySelectorAll('button').forEach((node) => node.classList.toggle('on', node === button));
    renderHistory();
  });
  $('clearLogsBtn').addEventListener('click', () => {
    if (!state.logs.length) return toast('Geçmiş zaten boş.');
    openModal(`
      <h2>Geçmiş temizlensin mi?</h2>
      <p class="modal-lede">Tüm bot ve cüzdan kayıtları bu tarayıcıdan silinir. İşlemler blokzincirde kalır.</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-soft" data-close>Vazgeç</button>
        <button type="button" class="btn btn-danger" id="confirmClear">Temizle</button>
      </div>
    `);
    $('modalContent').querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closeModal));
    $('confirmClear').addEventListener('click', () => {
      state.logs = [];
      try { localStorage.removeItem(STORE.logs); } catch { /* ignore */ }
      closeModal();
      renderHistory();
      toast('Geçmiş temizlendi.');
    });
  });
  $('modalClose').addEventListener('click', closeModal);
  $('modal').addEventListener('click', (event) => {
    if (event.target === $('modal')) closeModal();
  });
  $('modal').addEventListener('cancel', (event) => {
    if (state.modalLocked) event.preventDefault();
  });
  $('backupFile').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await restoreFromFile(file);
  });
  document.querySelectorAll('.modal-list [data-vault]').forEach(() => { /* delegated below */ });
  $('modalContent').addEventListener('click', (event) => {
    const button = event.target.closest('[data-vault]');
    if (!button) return;
    const action = button.dataset.vault;
    if (action === 'backup') backupVault();
    if (action === 'restoreText') restoreFromTextModal();
    if (action === 'restoreFile') $('backupFile').click();
    if (action === 'delete') deleteVaultModal();
  });

  /* Solana */
  $('solGenBtn').addEventListener('click', solGenerateWallet);
  $('solGenEmptyBtn').addEventListener('click', solGenerateWallet);
  $('solBotGenWalletBtn').addEventListener('click', solGenerateWallet);
  $('solImportBtn').addEventListener('click', showSolImportModal);
  $('solImportEmptyBtn').addEventListener('click', showSolImportModal);
  $('solRestoreEmptyBtn').addEventListener('click', restoreSolFromTextModal);
  $('solRestoreOpenBtn').addEventListener('click', restoreSolFromTextModal);
  $('solBackupBtn').addEventListener('click', backupSolVault);
  $('solRefreshBtn').addEventListener('click', () => {
    refreshSolBalances(true);
    toast('Solana bakiyeleri yenileniyor…');
  });
  $('solWalletGrid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-solaction]');
    if (!button) return;
    const card = button.closest('[data-sol-wallet-id]');
    const wallet = state.solWallets.find((item) => item.id === card?.dataset.solWalletId);
    if (!wallet) return;
    const action = button.dataset.solaction;
    if (action === 'copy') copyText(wallet.address, 'Solana adresi kopyalandı');
    if (action === 'key') showSolKeyModal(wallet);
    if (action === 'delete') confirmDeleteSolWallet(wallet);
    if (action === 'balance') refreshSolBalancesFor([wallet]);
  });
  $('solCheckBtn').addEventListener('click', checkSolContract);
  $('solMintInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); checkSolContract(); }
  });
  $('solMintInput').addEventListener('input', updateSolArmSummary);
  $('solGroupSelect').addEventListener('change', (event) => {
    state.solGroup = event.target.value;
    renderSolProbe();
    updateSolArmSummary();
  });
  $('solMaxPriceInput').addEventListener('input', updateSolArmSummary);
  $('solPriorityInput').addEventListener('input', updateSolArmSummary);
  $('solContractResult').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sol-accept-price]');
    if (!button) return;
    $('solMaxPriceInput').value = button.dataset.solAcceptPrice;
    updateSolArmSummary();
    toast('Maks fiyat mint fiyatına ayarlandı.', 'good');
  });
  $('solSpeedSeg').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sol-speed]');
    if (!button) return;
    const speed = button.dataset.solSpeed;
    if (!SOL_SPEEDS[speed]) return;
    state.solSpeed = speed;
    state.prefs.solSpeed = speed;
    savePrefs();
    $('solPriorityInput').value = String(SOL_SPEEDS[speed]);
    $('solSpeedSeg').querySelectorAll('button').forEach((node) => node.classList.toggle('on', node.dataset.solSpeed === speed));
    updateSolArmSummary();
  });
  $('solSelectAllBtn').addEventListener('click', () => {
    state.solSelected = new Set(state.solWallets.map((wallet) => wallet.id));
    renderSolBotWallets();
    updateSolArmSummary();
  });
  $('solSelectNoneBtn').addEventListener('click', () => {
    state.solSelected.clear();
    renderSolBotWallets();
    updateSolArmSummary();
  });
  $('solBotWalletList').addEventListener('change', (event) => {
    const input = event.target.closest('[data-sol-pick]');
    if (!input) return;
    if (input.checked) state.solSelected.add(input.dataset.solPick);
    else state.solSelected.delete(input.dataset.solPick);
    renderSolBotWallets();
    updateSolArmSummary();
  });
  $('solArmBtn').addEventListener('click', armSolBot);
  $('solConsoleClear').addEventListener('click', () => { $('solConsole').innerHTML = ''; });
  $('solTaskList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sol-task-action]');
    if (!button) return;
    const taskId = button.dataset.solTask;
    if (button.dataset.solTaskAction === 'stop') stopSolTask(taskId);
    if (button.dataset.solTaskAction === 'remove') removeSolTask(taskId);
    if (button.dataset.solTaskAction === 'view') {
      const task = state.solTasks.find((item) => item.id === taskId);
      if (task) window.open(explorerAddress('solana', task.candyMachine), '_blank', 'noopener');
    }
  });

  window.addEventListener('beforeunload', () => {
    try { localStorage.setItem(STORE.tasks, JSON.stringify(state.tasks.slice(0, MAX_TASKS))); } catch { /* ignore */ }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      renderTasks(true);
      refreshBalances();
      renderSolTasks(true);
      refreshSolBalances();
      refreshGasLive();
    }
  });
}

function setQty(next) {
  state.qty = Math.max(1, Math.min(MAX_QTY, next));
  $('qtyValue').textContent = String(state.qty);
  updateArmSummary();
}

function prefillEvmContract(contract) {
  if (!contract) return;
  setChain('ethereum');
  setSourceMode('contract');
  $('contractInput').value = String(contract);
  toast('Kontrat Mint botu alanına yazıldı. Kontrol et düğmesine bas.', 'good');
}

function prefillMintSource(value) {
  const target = String(value || '').trim();
  if (!target) return;
  const isAddress = /^0x[a-fA-F0-9]{40}$/.test(target);
  setView('bot');
  setSourceMode(isAddress ? 'contract' : 'link');
  $('contractInput').value = target;
  toast(isAddress ? 'Kontrat Mint botu alanına yazıldı. Kontrol et düğmesine bas.' : 'Link Mint botuna aktarıldı. Bul düğmesine bas.', 'good');
}

function setSourceMode(mode) {
  state.sourceMode = mode === 'link' ? 'link' : 'contract';
  const link = state.sourceMode === 'link';
  $('sourceSeg').querySelectorAll('button').forEach((node) => {
    node.classList.toggle('on', node.dataset.source === state.sourceMode);
  });
  $('checkBtnText').textContent = link ? 'Bul' : 'Kontrol et';
}

function setChain(key) {
  if (!CHAINS[key]) return;
  const changed = state.chain !== key;
  state.chain = key;
  $('chainSelect').value = key;
  $('headerChainDot').style.setProperty('--chain-color', CHAINS[key].color);
  $('nativeSym').textContent = CHAINS[key].native;
  $('gasCapInput').value = String(CHAINS[key].gas.capGwei);
  $('privateRow').hidden = key !== 'ethereum';
  if (changed) {
    state.probe = null;
    renderProbe();
    updateArmSummary();
  }
  syncGasCapForSelection();
  renderGasPanels();
  refreshGasLive();
  renderBotChains();
  renderWallets();
  renderBotWallets();
  refreshBalances(true);
}

/* ---------------------------------------------------------------- init */

async function init() {
  state.rpcMode = await detectRpcMode();
  loadLocal();
  state.chain = 'ethereum';
  state.fund.chain = state.chain;
  state.qty = 1;

  $('chainSelect').innerHTML = CHAIN_ORDER.map((key) => `<option value="${key}">${escapeHtml(CHAINS[key].name)}</option>`).join('');
  $('chainSelect').value = state.chain;
  $('headerChainDot').style.setProperty('--chain-color', CHAINS[state.chain].color);
  $('nativeSym').textContent = CHAINS[state.chain].native;
  $('gasCapInput').value = String(CHAINS[state.chain].gas.capGwei);
  $('privateRow').hidden = state.chain !== 'ethereum';

  renderGasPanels();
  $('qtyValue').textContent = String(state.qty);
  setSourceMode('contract');

  $('solPriorityInput').value = String(SOL_SPEEDS[state.solSpeed] || 10000);
  $('solSpeedSeg').querySelectorAll('button').forEach((button) => {
    button.classList.toggle('on', button.dataset.solSpeed === state.solSpeed);
  });

  bindEvents();
  initSidebar();
  initBtcSection({
    toast, copyText, openModal, closeModal, rid, escapeHtml, shortAddress,
    navigate: (view) => setView(view),
    prefillEvmContract,
  });
  signalsSection = initSignals({
    toast, openModal, closeModal, setView, prefillMintSource, escapeHtml,
  });
  window.yarrixSignals = signalsSection;
  if (state.unlocked) {
    resumeTasks();
    resumeSolTasks();
  }
  renderAll();
  signalsSection?.onShow();
  refreshFundSuggestion();
  refreshFundBalances();
  refreshGasLive();

  if (!state.unlocked) showLegacyVaultModal();
  startEngine();
  setInterval(() => {
    if (!document.hidden && state.unlocked) {
      refreshBalances();
      if (state.view === 'wallets') refreshFundBalances();
    }
  }, 15000);
  setInterval(() => {
    if (!document.hidden && state.unlocked && (state.view === 'wallets' || state.view === 'bot')) refreshGasLive();
  }, 12000);
  setInterval(() => {
    if (!document.hidden && state.unlocked && state.view === 'solana') refreshSolBalances();
  }, 20000);
  if (location.hash) setView(location.hash.slice(1), { push: false });
}

init();
