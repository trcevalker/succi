import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chain, sleep, SEL, decodeAddr } from './chain.js';
import { Detector, newState } from './detector.js';
import { analyze } from './trust.js';
import { wealthReader } from './wealth.js';
import { riskCard, alarmCard } from './card.js';
import { enrich, render, isSerial, isMutedSite, topHolder, dropTests, alarmTitle, esc, eth, market, ethUsdPrice, coinPrice, followersOf } from './info.js';
import { XWatch } from './xwatch.js';
import { Telegram } from './telegram.js';

const here = f => fileURLToPath(new URL(f, import.meta.url));
if (existsSync(here('.env'))) process.loadEnvFile(here('.env'));
const env = (k, d) => process.env[k]?.trim() || d;
const num = (k, d) => {
  const n = Number(env(k, d));
  if (!Number.isFinite(n) || n < 0) { console.error(`${k} ayarı sayı olmalı`); process.exit(1); }
  return n;
};
const wei = n => BigInt(Math.round(n * 1e9)) * 10n ** 9n;
let ethPrice = { at: 0, usd: 0 };
async function ethUsd() {
  if (Date.now() - ethPrice.at > 6e5) { const usd = await ethUsdPrice(); if (usd) ethPrice = { at: Date.now(), usd }; }
  return ethPrice.usd;
}
const cfg = {
  nftMinBuyers: num('NFT_MIN_BUYERS', 3), tokenMinBuyers: num('TOKEN_MIN_BUYERS', 5),
  minPaymentWei: wei(num('MIN_PAYMENT_ETH', 0.0003)),
  maxAgeHours: num('MAX_AGE_HOURS', 72), maxHolders: num('MAX_HOLDERS', 200), maxEarlyBuyers: num('MAX_EARLY_BUYERS', 40),
  watchTokens: env('ALL_TOKENS', '0') === '1', openseaKey: env('OPENSEA_API_KEY', ''),
  seadrop: env('SEADROP', '0') === '1',
  teamMinMcap: num('TEAM_MIN_MCAP', 50000),
  maxCollections: num('MAX_COLLECTIONS', 10),
  muteSites: env('MUTE_SITES', 'otomate.fun').toLowerCase().split(',').map(s => s.trim()).filter(Boolean),
  giftMinWallets: num('GIFT_MIN_WALLETS', 3),
  devMinUsd: num('DEV_MIN_USD', 25000), devMinFollowers: num('DEV_MIN_FOLLOWERS', 1000), followers: followersOf,
  trackAgeHours: num('TRACK_AGE_HOURS', 168), maxMcapUsd: num('MAX_MCAP_USD', 50000), bigMinWallets: num('BIG_MIN_WALLETS', 2),
  bigWallets: JSON.parse(readFileSync(new URL('wallets.json', import.meta.url), 'utf8')), market, ethUsd,
  walletUsd: JSON.parse(readFileSync(new URL('values.json', import.meta.url), 'utf8')), // listedekilerin yaklaşık varlığı (29 Aralık 2026)
  quiet: JSON.parse(readFileSync(new URL('quiet.json', import.meta.url), 'utf8')), // alımı bildirilmeyen, yalnız çıkardığı proje bildirilenler
  fast: JSON.parse(readFileSync(new URL('fast.json', import.meta.url), 'utf8')), fastMaxMcap: num('FAST_MAX_MCAP', 25000), // düşük değerde tek alımı bile bildirilenler
  relay: ['0x7396f3ff78596082a1fca3fd3d0e7e946c776c1d'], // aracıyla alan ama tek alımı bildirilmeyenler (sized)
  routers: ['0x836b336fca26913176efc45a5a6e5e72cd7bd13b'], // alımı cüzdan adına ödeyen aracı kontrat
  quoteTokens: ['0xcf010ba185fd6ee6027b141e2c32614d673f8258'], // HKT: havuzlarda karşı para olarak da kullanılıyor
  guests: JSON.parse(readFileSync(new URL('sercan.json', import.meta.url), 'utf8')), // SERCAN listesi: her token alımı bildirilir
  teams: JSON.parse(readFileSync(new URL('teams.json', import.meta.url), 'utf8')), // token çıkarması beklenen ekipler
  makers: JSON.parse(readFileSync(new URL('makers.json', import.meta.url), 'utf8')), // tutmuş tokenları çıkaran cüzdanlar
  xwatch: { on: env('X_WATCH', '1') === '1', minFollowers: num('X_MIN_FOLLOWERS', 500), minSmart: num('X_MIN_SMART', 1), minutes: num('X_MINUTES', 10), bearer: env('X_BEARER', ''), xflux: env('XFLUX_KEY', '') },
  explorer: 'https://explorer.inkonchain.com',
  payTokens: { '0x4200000000000000000000000000000000000006': 'WETH',
    '0x2d270e6886d130d724215a266106e6832161eaed': 'USDC', '0x0200c29006150606b650577bbe7b6248f58470c1': 'USDT0' },
};
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);
const chain = new Chain({ rpcUrls: env('RPC_URLS', 'https://rpc-gel.inkonchain.com').split(',').map(s => s.trim()), explorer: cfg.explorer });
cfg.wealth = wealthReader({ chain, market, ethUsd, coinPrice, log });
if (Number(await chain.rpc('eth_chainId', [])) !== 57073) { console.error('RPC adresi Ink ağına ait değil'); process.exit(1); }

// Geçmiş blokları tarayıp ekrana yazar, Telegram'a bir şey göndermez: node bot.js --gecmis BAŞ SON
if (process.argv[2] === '--gecmis') {
  const [a, b] = process.argv.slice(3).map(Number);
  if (!(a > 0 && b >= a)) { console.error('Kullanım: node bot.js --gecmis BAŞLANGIÇ_BLOĞU BİTİŞ_BLOĞU'); process.exit(1); }
  const det = new Detector({ chain, cfg, state: newState(), log, onAlert: async al => {
    const info = await enrich(chain, al.entity, cfg), m = render(al, info, cfg);
    console.log(`\n--- blok ${al.buy?.block ?? '-'} | resim: ${info.photo?.type ?? 'yok'}\n${m.text}\n${m.buttons.flat().map(x => `[${x.text}] ${x.url}`).join('\n')}\n`);
  } });
  for (let f = a; f <= b; f += 500) await det.process(f, Math.min(b, f + 499));
  process.exit(0);
}

const token = env('BOT_TOKEN');
if (!token) { console.error('BOT_TOKEN boş. .env dosyasına BotFather tokenını yaz.'); process.exit(1); }
const file = here('state.json');
const state = existsSync(file) ? { ...newState(), ...JSON.parse(readFileSync(file, 'utf8')) } : newState();
const save = () => { writeFileSync(file + '.tmp', JSON.stringify(state)); renameSync(file + '.tmp', file); };
const tg = new Telegram(token);
if (typeof state.watchTokens === 'boolean') cfg.watchTokens = state.watchTokens;
if (state.maxMcapUsd) cfg.maxMcapUsd = state.maxMcapUsd;
const owner = () => env('CHAT_ID') ?? state.owner;
let lastOk = Date.now();

const det = new Detector({ chain, cfg, state, log, onAlert: a => { state.outbox.push(a); } });

async function scanLoop() {
  for (;;) {
    try {
      const head = await chain.head();
      if (!state.lastBlock) state.lastBlock = head - 60;
      if (head - state.lastBlock > 3600) { log('uzun süre kapalı kalmış, son 1 saatten devam'); state.lastBlock = head - 3600; }
      while (state.lastBlock < head) {
        const to = Math.min(head, state.lastBlock + 200);
        await det.process(state.lastBlock + 1, to);
        save();
      }
      lastOk = Date.now();
    } catch (e) { log('tarama hatası, tekrar denenecek:', e.message); await sleep(5000); }
    await sleep(2500);
  }
}

// Tokenı olan projede risk analizi de yapılır. Analiz takılırsa bildirim onu beklemeden gider.
async function compose(a) {
  const e = a.entity;
  const [info, trust] = await Promise.all([enrich(chain, e, cfg),
    e.token ? Promise.race([analyze(chain, e, cfg).catch(x => { log('risk analizi yapılamadı:', x.message); return null; }), sleep(25000).then(() => null)]) : null]);
  if (isMutedSite(a, info, cfg.muteSites)) return null;
  if (isSerial(a, info, cfg.maxCollections)) info.created = await dropTests(info.created, cfg.maxCollections);
  if (isSerial(a, info, cfg.maxCollections)) return null;
  info.trust = trust;
  const msg = { ...render(a, info, cfg), photo: info.photo };
  const usd = n => n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`;
  if (a.alarm) msg.photo = await alarmCard({ name: e.name, symbol: e.symbol, photo: info.photo, who: a.who, worth: a.worth && usd(a.worth), team: a.team, title: alarmTitle(e.nft && e.token ? 'Token + NFT' : e.nft ? 'NFT' : 'Token', a.team) })
    .catch(x => { log('alarm görseli çizilemedi:', x.message); return info.photo; });
  if (!trust) return [msg];
  const mcap = (info.market ?? a.market)?.mcap;
  const photo = await riskCard({ name: e.name, symbol: e.symbol, photo: info.photo, trust, top: topHolder(a.big), sub: `${e.nft ? 'Token + NFT' : 'Token'}${a.buy?.via && a.buy.nftCount ? ` · ${a.buy.paidWith} ${a.buy.via.burn ? 'yakımıyla' : 'ile'} mint` : ''}${mcap >= 1000 ? ` · ${usd(mcap)} değer` : ''}` })
    .catch(x => { log('risk kartı çizilemedi:', x.message); return null; });
  if (!photo) return [msg];
  // NFT'li projede NFT resmi olduğu gibi kalır, kart arkasından gelir. Düz tokenda kart bildirimin kendi görselidir.
  return a.alarm || (e.nft && info.photo) ? [msg, { text: `${a.guest ? `<b>SERCAN</b>\n<b>${a.guest}. WALLET</b>\n\n` : ''}🛡 <b>${esc(e.name)}</b> risk kartı`, photo }] : [{ ...msg, photo }];
}

async function deliver(chat, a, thread, msgs, sure = false) {
  const [first, ...rest] = msgs ?? await compose(a);
  await (sure ? tg.sendSure(chat, first, thread) : tg.send(chat, first, thread));
  for (const m of rest) await tg.sendSure(chat, m, thread).catch(x => log('risk kartı gönderilemedi:', x.message));
}

async function sendLoop() {
  for (;;) {
    const a = owner() && state.outbox[0];
    if (!a) { await sleep(500); continue; }
    try {
      const msgs = await compose(a);
      if (!msgs) { log('atlandı, seri koleksiyoncu ya da susturulan site:', a.entity.name); state.outbox.shift(); save(); continue; }
      await deliver(owner(), a, undefined, msgs);
      for (const [g, thread] of Object.entries(state.groups)) await deliver(g, a, thread || undefined, msgs, true).catch(x => {
        log('gruba gönderilemedi:', x.message);
        if (x.status === 403) delete state.groups[g]; // bot gruptan çıkarılmış
      });
      log('bildirim:', a.entity.name, a.reasons.join('+'));
    } catch (e) {
      log('gönderilemedi:', e.message);
      if (e.status !== 400) { await sleep(10000); continue; }
    }
    state.outbox.shift(); save();
  }
}

// X eşleşmesi kendi döngüsünde çalışır: servis bozulsa da tarama ve diğer bildirimler etkilenmez.
const followsFile = here('follows.json');
const readFollows = () => { try { return JSON.parse(readFileSync(followsFile, 'utf8')); } catch { return {}; } };
const xw = new XWatch({
  state, cfg: cfg.xwatch, log, smart: JSON.parse(readFileSync(here('smart.json'), 'utf8')), follows: readFollows(),
  saveFollows: () => { writeFileSync(followsFile + '.tmp', JSON.stringify(xw.follows)); renameSync(followsFile + '.tmp', followsFile); },
  onProblem: p => { if (owner()) tg.sendSure(owner(), { text: `⚠️ X kontrolünde sorun: ${p}. Düzelene kadar ücretsiz yoldan bakıyorum, X bildirimleri gecikebilir. Diğer bildirimler normal.` }).catch(() => {}); },
  onMatch: async x => {
    const { entity } = await inspect(x.token);
    state.outbox.push({ entity, reasons: ['xpost'], xpost: x }); save();
  },
});
async function every(ms, name, job) {
  for (;;) {
    try { await job(); } catch (e) { log(`${name}:`, e.message); }
    await sleep(ms);
  }
}
const xLoops = () => cfg.xwatch.on ? [every(20000, 'X listesi', () => xw.scan()), every(5000, 'X kontrolü', () => xw.check()), every(18e5, 'X takip listesi', () => xw.refreshFollows())] : [];

async function inspect(addr) {
  addr = addr.toLowerCase();
  const nft = decodeAddr(await chain.call(addr, SEL.baseERC20)) || await chain.call(addr, '0x01ffc9a780ac58cd' + '0'.repeat(56)).then(r => r && BigInt(r || 0) === 1n)
    || await chain.call(addr, '0x01ffc9a7d9b67a26' + '0'.repeat(56)).then(r => r && BigInt(r || 0) === 1n);
  const tmp = new Detector({ chain, cfg, state: newState() });
  const e = await tmp.discover(addr, nft ? 'nft' : 'token', 0, { force: true });
  if (e.nft) e.nftId = '1';
  return { entity: e, reasons: ['manual'] };
}

const HELP = `<b>Ink erken alım botu çalışıyor</b> ✅

🐳 Yeni ve piyasa değeri ${cfg.maxMcapUsd / 1000}K doların altındaki bir projeyi listedeki top 5 sahiplerinden biri ya da ${cfg.bigMinWallets} büyük cüzdan alınca
🐋🛠 Listedeki ${Object.keys(cfg.bigWallets).length} büyük cüzdandan biri yeni proje çıkarınca (5K dolar üstü varlığı olanlarda 🔴 KIRMIZI ALARM), sonra kendi projesinden alınca
⚡ Düşükten girip katlayan ${cfg.fast.length} cüzdandan biri ${cfg.fastMaxMcap / 1000}K doların altındaki yeni bir projeyi tek başına alınca bile
🔕 Alımları başarısız çıkan ${cfg.quiet.length} cüzdanın alımını saymam, token basarlarsa haber veririm
⏳🛠 Token beklenen ekipler çıkarınca 🔴 KIRMIZI ALARM: ${[...new Set(Object.values(cfg.teams).map(n => n.split(' ')[0]))].join(', ')}
💎🛠 Listede olmasa da toplam ${cfg.devMinUsd / 1000}K dolar ve üstü varlığı olan biri proje çıkarınca (Ink, Ethereum, Base, Robinhood, BNB, Avalanche, HyperEVM). OpenSea mintleri dahil, aşağıdaki 🚫 kurallar ona uygulanmaz
🌟🛠 OpenSea'de ${cfg.devMinFollowers} ve üstü takipçisi olan biri proje çıkarınca, OpenSea minti olsa bile
🛒 SERCAN: arkadaşının ${Object.keys(cfg.guests).length} cüzdanından biri herhangi bir token alınca (değer sınırı yok, aynı token 24 saatte bir kez)
${cfg.xwatch.on ? `𝕏 Hookit ya da Sentry'de çıkan tokenın CA'sını, tokena yazılan X hesabı kendisi paylaşınca (en az ${cfg.xwatch.minFollowers} takipçi ya da Ink'in tanınmışlarından ${cfg.xwatch.minSmart} takipçi)\n` : ''}⭐ Takip ettiğin kişi böyle bir projeyi alınca ya da yeni kontrat çıkarınca haber veririm.

Yeni çıkan NFT ve Token + NFT projelerde ayrıca:
👑 kurucu ücretli alım yapınca
🔥 ${cfg.nftMinBuyers} farklı kişi NFT alınca
🧬 en az ${cfg.teamMinMcap / 1000}K dolarlık bir tokenın ekibi yeni NFT ya da Token + NFT kontratı kurunca (çoğu zaman mint açılmadan)
♻️ böyle bir token yakılarak NFT'ye dönüşünce
🎁 tokenını satın alan ${cfg.giftMinWallets} kişiye NFT'si sonradan gelince
🚫 OpenSea'de ${cfg.maxCollections} taneden fazla koleksiyon çıkarmış dev'lerin projelerini göndermem (kimsenin almadığı denemeler sayılmaz)
${cfg.muteSites.length ? `🚫 ${cfg.muteSites.join(', ')} üzerinden çıkan projelerin mint ve kurucu bildirimlerini göndermem (listendeki cüzdanlar alırsa yine haber veririm)\n` : ''}${cfg.seadrop ? '' : '🚫 Mint yeri OpenSea (SeaDrop) olan NFT\'leri göndermem'}

/takip 0x... İsim - cüzdanı takip et
/takipsil 0x... - takipten çıkar
/takipliste - takip ettiklerin
/limit 50 - en fazla piyasa değeri (bin dolar)

/durum - çalışıyor muyum?
/tokenac - sıradan tokenları da bildir (çok bildirim gelir)
/tokenkapat - onları kapat
/kontrol 0x... - bir kontratın özetini ve risk kartını getir

👥 Beni bir gruba ekleyip grupta /grupac yazarsan bildirimler oraya da gelir (/grupkapat kapatır)
🛡 Tokenı olan her bildirimde risk kartı da gelir`;

// Grupta yalnız botun sahibi bildirimleri açıp kapatabilir. Diğer komutlar özel sohbette çalışır.
async function groupCommand(m, cmd) {
  const id = String(m.chat.id), thread = m.is_topic_message ? m.message_thread_id : undefined, say = text => tg.send(id, { text }, thread);
  if (m.migrate_to_chat_id) { // grup büyüyünce Telegram numarasını değiştirir
    if (id in state.groups) { delete state.groups[id]; state.groups[m.migrate_to_chat_id] = 0; save(); }
    return;
  }
  if (cmd !== '/grupac' && cmd !== '/grupkapat') return;
  if (String(m.from?.id) !== String(owner())) {
    return say(m.sender_chat ? 'Seni tanıyamadım çünkü anonim yöneticisin. Grup ayarından "Anonim kal" seçeneğini kapatıp tekrar yaz.' : 'Bunu yalnız botun sahibi yapabilir.');
  }
  if (cmd === '/grupac') { state.groups[id] = thread ?? 0; save(); return say('✅ Bildirimler artık bu gruba da gelecek. Kapatmak için: /grupkapat'); }
  delete state.groups[id]; save();
  return say('🔕 Bu gruba artık bildirim gelmeyecek.');
}

async function commandLoop() {
  let offset = 0;
  for (;;) {
    try {
      for (const u of await tg.api('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, 40000)) {
        offset = u.update_id + 1;
        const m = u.message, id = m?.chat.id, [word, arg, ...rest] = (m?.text ?? '').trim().split(/\s+/), cmd = word.split('@')[0];
        if (!m) continue;
        if (m.chat.type !== 'private') { await groupCommand(m, cmd).catch(e => log('grup komutu hatası:', e.message)); if (String(id) !== env('CHAT_ID')) continue; }
        if (!owner() && cmd === '/start' && m.chat.type === 'private') { state.owner = id; save(); log('sahip kaydedildi:', id); }
        if (String(id) !== String(owner())) continue;
        try {
          if (cmd === '/durum') {
            const es = Object.values(state.entities), ago = Math.round((Date.now() - lastOk) / 1000);
            await tg.send(id, { text: `${ago < 120 ? '✅ Çalışıyorum' : '⚠️ Ink ağına ulaşmakta zorlanıyorum'}\nSon başarılı tarama: ${ago} sn önce\nSon blok: ${state.lastBlock}\nTakip edilen cüzdan: ${Object.keys(state.watch).length}\nİzlenen yeni proje: ${es.filter(e => !e.done).length}${cfg.xwatch.on ? `\n𝕏 kontrolü: ${xw.official ? '✅ resmi API' : cfg.xwatch.bearer ? `⚠️ ücretsiz yol (resmi API: ${xw.problem ?? 'yanıt bekleniyor'})` : cfg.xwatch.xflux ? (xw.xfBad ? '⚠️ ücretsiz yol (XFlux anahtarı geçersiz)' : `✅ ücretsiz yol + yedek (bu ay ${xw.s.xf?.n ?? 0}/1000)`) : 'ücretsiz yol (gecikebilir)'} · izlenen ${xw.s.watch.length} token` : ''}` });
          } else if (cmd === '/tokenac' || cmd === '/tokenkapat') {
            state.watchTokens = cfg.watchTokens = cmd === '/tokenac'; save();
            await tg.send(id, { text: cfg.watchTokens ? '✅ Sıradan tokenlar da bildirilecek.' : '🔕 Sıradan tokenlar kapalı. NFT, Token + NFT ve takip ettiğin cüzdanlar gelmeye devam eder.' });
          } else if (cmd === '/takip' || cmd === '/takipsil') {
            const a = (arg ?? '').toLowerCase(), name = rest.join(' ').slice(0, 40);
            if (!/^0x[0-9a-f]{40}$/.test(a) || (cmd === '/takip' && !name)) await tg.send(id, { text: cmd === '/takip' ? 'Şöyle yaz: /takip 0xCüzdanAdresi İsim' : 'Şöyle yaz: /takipsil 0xCüzdanAdresi' });
            else if (cmd === '/takip') {
              if (!state.watch[a] && Object.keys(state.watch).length >= 200) throw new Error('en fazla 200 cüzdan takip edilebilir');
              state.watch[a] = name; delete state.unwatch[a]; save();
              const [bal, count] = await Promise.all([chain.balance(a), chain.rpc('eth_getTransactionCount', [a, 'latest'])]);
              await tg.send(id, { text: `⭐ Takipte: ${esc(name)}\nInk bakiyesi: ${eth(bal)} ETH\nInk işlem sayısı: ${Number(count)}${Number(count) ? '' : '\n⚠️ Bu cüzdan Ink ağını hiç kullanmamış, adresi kontrol et.'}` });
            } else { const had = state.watch[a] ?? (state.unwatch[a] ? null : cfg.bigWallets[a] ?? cfg.teams[a]); delete state.watch[a]; if (cfg.bigWallets[a] ?? cfg.teams[a]) state.unwatch[a] = 1; save(); await tg.send(id, { text: had ? `Takipten çıktı: ${esc(had)}` : 'Bu adres listede yok.' }); }
          } else if (cmd === '/takipliste') {
            const lines = Object.entries(state.watch).map(([a, n]) => `⭐ ${esc(n)}\n<code>${a}</code>`);
            await tg.send(id, { text: `🐳 Hazır büyük cüzdan: ${Object.keys(cfg.bigWallets).filter(a => !state.unwatch[a]).length}\n⭐ Senin eklediğin: ${lines.length}` });
            if (!lines.length) await tg.send(id, { text: 'Liste boş. Eklemek için: /takip 0xCüzdanAdresi İsim' });
            for (let i = 0; i < lines.length; i += 30) await tg.send(id, { text: lines.slice(i, i + 30).join('\n') });
          } else if (cmd === '/limit') {
            const k = Number(arg);
            if (!(k >= 1 && k <= 100000)) await tg.send(id, { text: `Şu anki sınır: ${cfg.maxMcapUsd / 1000}K dolar. Değiştirmek için örnek: /limit 50` });
            else { state.maxMcapUsd = cfg.maxMcapUsd = k * 1000; save(); await tg.send(id, { text: `✅ Piyasa değeri ${k}K doları geçen tokenlar bildirilmeyecek.` }); }
          } else if (cmd === '/kontrol') {
            if (!/^0x[0-9a-f]{40}$/i.test(arg ?? '')) await tg.send(id, { text: 'Şöyle yaz: /kontrol 0xKontratAdresi' });
            else await deliver(id, await inspect(arg));
          } else await tg.send(id, { text: HELP });
        } catch (e) { log('komut hatası:', e.message); await tg.send(id, { text: 'Olmadı: ' + esc(e.message) }).catch(() => {}); }
      }
    } catch (e) { log(e.message); if (e.status === 401 || e.status === 404) { console.error('BOT_TOKEN geçersiz.'); process.exit(1); } await sleep(5000); }
  }
}

log('bot başladı.', owner() ? '' : 'Telegramda botuna /start yaz.');
await Promise.all([scanLoop(), sendLoop(), commandLoop(), ...xLoops()]);
