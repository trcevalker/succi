// X eşleşmesi: Hookit ya da Sentry'de çıkan tokenın X alanına yazılan hesap, tokenın CA'sını kendisi paylaşırsa bildirilir.
// X alanına herkes her hesabı yazabildiği için tek başına link hiçbir şey kanıtlamaz; kanıt CA'nın o hesaptan paylaşılmasıdır.
// Ana yol X'in resmi araması (X_BEARER): yalnız bulunan tweet ücretlidir. Anahtar yoksa ya da çalışmıyorsa ücretsiz
// FxTwitter / vxTwitter okunur; onlar arada bozulur, hata yalnız bu bildirimi geciktirir.
import { sleep } from './chain.js';

const MIN = 6e4, HOUR = 36e5;
const LISTS = {
  Hookit: 'https://www.hookit.fun/api/launches',
  Sentry: 'https://sentry-pwa-backend-production.up.railway.app/api/pwa/evm/token-catalog?chain=ink',
};
// Linki sık sık başkaları tarafından yazılan büyük hesaplar: bunlara hiç bakılmaz.
const BRANDS = new Set(['krakenfx', 'krakenwallethq', 'krakenpro', 'krakenlistings', 'krakenprimehq', 'inkonchain', 'inkfndhq', 'hookitfun', 'sentrylauncher',
  'elonmusk', 'x', 'twitter', 'uniswap', 'opensea', 'robinhoodapp', 'robinhoodcrypto', 'tether', 'ethereum', 'coinbase', 'binance', 'base']);
const WARNING = /\b(fake|scam|scammer|impersonat\w*|beware|not (?:our|us|ours|affiliated|official))\b/i;

// "@isim", "isim" ya da x.com/isim. Tweet, yorum ve alıntı linkleri ile büyük markalar null döner.
export function handleOf(text) {
  const t = String(text ?? '').trim();
  const h = (/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?(\w{1,15})\/?(?:[?#].*)?$/i.exec(t) ?? /^@?(\w{1,15})$/.exec(t))?.[1]?.toLowerCase();
  return !h || BRANDS.has(h) || ['i', 'home', 'search', 'intent', 'share', 'hashtag'].includes(h) ? null : h;
}

// Listeler megabaytlarca ama en yeniden başlıyor: yalnız baş tarafı okunur, yarım kalan son kayıt atılır.
export function parseHead(text) {
  const field = (s, k) => { const m = new RegExp(`"${k}":("(?:[^"\\\\]|\\\\.)*"|\\d+)`).exec(s); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
  return text.split(/(?=\{"id":")/).slice(1, -1).map(s => {
    const at = field(s, 'launchedAt'), token = field(s, 'contract_address') ?? field(s, 'contractAddress') ?? field(s, 'id');
    return { token: String(token).toLowerCase(), name: field(s, 'name'), x: field(s, 'twitter'), at: at ? at * 1000 : Date.parse(field(s, 'created_at')) };
  }).filter(r => /^0x[0-9a-f]{40}$/.test(r.token) && r.at > 0);
}

// Tweeti hesabın kendisi yazmış olmalı: retweet, alıntılanan tweet ve "bu sahte" uyarıları sayılmaz.
export function findPost(posts, handle, token, launched) {
  return posts.filter(p => p.by?.toLowerCase() === handle && !/^RT @/.test(p.text) && p.at > launched - HOUR
    && p.text.toLowerCase().includes(token) && !WARNING.test(p.text)).sort((a, b) => a.at - b.at)[0] ?? null;
}

export class XWatch {
  constructor({ state, cfg, smart = {}, follows = {}, saveFollows = () => {}, onMatch, onProblem = () => {}, log = () => {}, fetchFn = fetch, now = Date.now, pause = sleep }) {
    Object.assign(this, { cfg, smart, follows, saveFollows, onMatch, onProblem, log, fetchFn, now, pause });
    this.s = state.x ??= { seen: {}, watch: [] };
    this.officialAt = 0; this.problem = null; this.waitUntil = 0;
  }

  async get(url, headers) {
    try { return await this.fetchFn(url, { headers: { 'user-agent': 'ink-bot/1.0', ...headers }, signal: AbortSignal.timeout(12000) }); }
    catch { return null; }
  }

  async launches(url, max = 60000) {
    const r = await this.get(url);
    if (!r?.ok) { await r?.body?.cancel(); throw new Error(`liste okunamadı (${r?.status ?? 'bağlantı'})`); }
    const d = new TextDecoder();
    let text = '';
    for await (const part of r.body) { text += d.decode(part, { stream: true }); if (text.length > max) break; } // döngüden çıkınca indirme de durur
    return parseHead(text);
  }

  async scan() {
    const { seen, watch } = this.s, now = this.now();
    for (const [site, url] of Object.entries(LISTS)) {
      let list;
      try { list = await this.launches(url); } catch (e) { this.log(`X: ${site}`, e.message); continue; }
      for (const r of list) {
        if (seen[r.token] || r.at < now - HOUR) continue;
        seen[r.token] = now;
        const handle = handleOf(r.x);
        if (handle && watch.length < 300) watch.push({ token: r.token, name: r.name, site, handle, at: r.at, next: 0 });
      }
    }
    for (const [t, at] of Object.entries(seen)) if (at < now - 6 * HOUR) delete seen[t];
    // Süre dolarken tweet listesi kesikse o aradaki paylaşım kaçmasın diye en çok bir o kadar daha beklenir.
    this.s.watch = watch.filter(w => now < w.at + this.cfg.minutes * (w.blind ? 2 : 1) * MIN);
  }

  // Hesap numarası, takipçi sayısı ve açılış tarihi. Yeni hesapları ada göre çoğunlukla yalnız vxTwitter buluyor.
  async profile(handle) {
    const vx = await this.get(`https://api.vxtwitter.com/${handle}`);
    if (vx?.ok) {
      const t = await vx.text().catch(() => ''), id = /"id":\s*"?(\d+)/.exec(t)?.[1]; // numara JSON sayısı olarak okunursa son haneleri bozulur
      if (id) return { id, followers: Number(/"followers_count":\s*(\d+)/.exec(t)?.[1] ?? 0), joined: Date.parse(/"created_at":\s*"([^"]+)"/.exec(t)?.[1]) || null };
    }
    const fx = await this.get(`https://api.fxtwitter.com/2/profile/${handle}`), u = fx?.ok && (await fx.json().catch(() => null))?.user;
    return u?.id ? { id: String(u.id), followers: u.followers ?? 0, joined: Date.parse(u.joined) || null } : null;
  }

  // Yazılı tweet listesi bozuksa yedekler: vxTwitter'ın son tweetleri ve fotoğraflı tweetler.
  async posts(handle, id, list = []) {
    const fx = async (kind, more = '') => {
      const r = await this.get(`https://api.fxtwitter.com/2/profile/id:${id}/${kind}?count=20${more}`), list = r?.ok && (await r.json().catch(() => null))?.results;
      return Array.isArray(list) ? list.map(p => ({ by: p.author?.screen_name, text: `${p.text ?? ''} ${JSON.stringify(p.raw_text ?? '')}`, at: Date.parse(p.created_at), url: p.url })) : null;
    };
    const vx = async () => {
      const r = await this.get(`https://api.vxtwitter.com/${handle}?with_tweets=true`), list = r?.ok && (await r.json().catch(() => null))?.latest_tweets;
      return Array.isArray(list) ? list.map(p => ({ by: p.user_screen_name, text: p.text ?? '', at: Date.parse(p.date), url: p.tweetURL })) : null;
    };
    const main = await fx('statuses') ?? await fx('statuses', '&with_replies=1'); // ikisi X'te ayrı yerden okunuyor, biri bozukken öbürü çalışabiliyor
    for (const w of list) w.blind = !main;
    if (main) return main;
    const rest = (await Promise.all([fx('media'), vx()])).filter(Boolean);
    const extra = await this.backup(handle, id, list);
    if (extra) { rest.push(extra); for (const w of list) w.blind = false; }
    return rest.length ? rest.flat() : null;
  }

  // Yazılı liste bozukken: tweet sayısı (bu sorgu kesintide de çalışıyor) artmışsa XFlux'tan okunur.
  // Ücretsiz XFlux anahtarı ayda 1000, dakikada 3 istek; hak aya yayılır.
  async backup(handle, id, list) {
    if (!this.cfg.xflux || this.now() < (this.xfWait ?? 0)) return null;
    const r = await this.get(`https://api.fxtwitter.com/2/profile/id:${id}?t=${this.now()}`);
    const count = r?.ok ? (await r.json().catch(() => null))?.user?.statuses : null;
    if (count == null || list.every(w => w.read?.count === count && w.read.tries >= 2)) return null;
    const day = new Date(this.now()).toISOString().slice(0, 10), month = day.slice(0, 7);
    if (this.s.xf?.month !== month) this.s.xf = { month, n: 0 };
    if (this.s.xf.n >= Math.min(950, 60 + 32 * Number(day.slice(8)))) return null;
    this.xfWait = this.now() + 21000;
    const x = await this.get(`https://www.xfluxapi.com/api/v1/users/${handle}/tweets?limit=20`, { authorization: `Bearer ${this.cfg.xflux}` });
    if (!x?.ok) {
      const bad = x?.status === 401, full = x?.status === 429 && /QUOTA/.test(await x.text().catch(() => ''));
      this.log('XFlux:', x?.status ?? 'bağlantı yok');
      this.xfWait = this.now() + (bad || full ? 60 : 1) * MIN;
      if (bad && !this.xfBad) { this.xfBad = true; this.onProblem('XFlux anahtarı geçersiz'); }
      return null;
    }
    this.xfBad = false; this.s.xf.n++;
    const data = (await x.json().catch(() => null))?.data;
    if (!Array.isArray(data)) return null;
    for (const w of list) w.read = { count, tries: w.read?.count === count ? w.read.tries + 1 : 1 }; // ilk yanıt eski olabilir, bir kez daha bakılır
    return data.filter(p => String(p.author_id) === String(id)).map(p => ({ by: handle, text: `${p.text ?? ''} ${JSON.stringify(p.entities ?? '')}`, at: Date.parse(p.created_at), url: `https://x.com/${handle}/status/${p.id}` }));
  }

  smartFollowers(id) { return Object.keys(this.smart).filter(h => this.follows[h]?.includes(id)); }

  async match(w, post, user) {
    await this.onMatch({ token: w.token, site: w.site, handle: w.handle, followers: user.followers, joined: user.joined, smart: this.smartFollowers(user.id), url: post.url, minutes: Math.max(0, Math.round((post.at - w.at) / MIN)) });
    this.s.watch = this.s.watch.filter(x => x !== w);
  }

  get official() { return !!this.cfg.bearer && this.now() - this.officialAt < 2 * MIN; }

  // Resmi arama: izlenen hesap + CA çiftleri tek sorguda toplanır. Boş sonuç ücretsizdir.
  async checkOfficial() {
    if (!this.cfg.bearer || this.now() < this.waitUntil) return;
    const due = this.s.watch.filter(w => !w.small && (w.nextX ?? 0) <= this.now());
    if (!due.length) { if (!this.problem) this.officialAt = this.now(); return; }
    const groups = [[]];
    let size = 0;
    for (const w of due) {
      const len = `(from:${w.handle} ("${w.token}" OR url:"${w.token}")) OR `.length;
      if (size + len > 480) { groups.push([]); size = 0; }
      groups.at(-1).push(w); size += len;
    }
    for (const [i, g] of groups.entries()) {
      if (i) await this.pause(2100); // sınır 15 dakikada 450 istek
      if (!await this.search(g)) return;
    }
  }

  async search(list) {
    const now = this.now(), query = list.map(w => `(from:${w.handle} ("${w.token}" OR url:"${w.token}"))`).join(' OR ');
    const r = await this.get('https://api.x.com/2/tweets/search/recent?' + new URLSearchParams({
      query, max_results: '10', start_time: new Date(Math.min(...list.map(w => w.at)) - HOUR).toISOString().slice(0, 19) + 'Z',
      'tweet.fields': 'created_at,author_id,entities', expansions: 'author_id', 'user.fields': 'public_metrics,created_at',
    }), { authorization: `Bearer ${this.cfg.bearer}` });
    const d = r?.ok ? await r.json().catch(() => null) : null;
    if (!d) return this.failed(r, list);
    this.officialAt = now; this.problem = null;
    for (const w of list) { w.nextX = now + 10000; w.blind = false; }
    const users = new Map((d.includes?.users ?? []).map(u => [u.id, u]));
    const posts = (d.data ?? []).map(p => ({ by: users.get(p.author_id)?.username, author: p.author_id, text: `${p.text} ${(p.entities?.urls ?? []).map(u => u.expanded_url).join(' ')}`, at: Date.parse(p.created_at), url: `https://x.com/${users.get(p.author_id)?.username}/status/${p.id}` }));
    for (const w of list) {
      const post = findPost(posts, w.handle, w.token, w.at), u = post && users.get(post.author);
      if (!u) continue;
      const user = { id: u.id, followers: u.public_metrics?.followers_count ?? 0, joined: Date.parse(u.created_at) || null };
      if (this.passes(user)) await this.match(w, post, user);
      else w.small = true; // paylaşmış ama hesap küçük: tekrar aranmaz
    }
    return true;
  }

  async failed(r, list) {
    const s = r?.status;
    if (s === 400 && list.length > 1) { // tek bozuk hesap adı bütün sorguyu düşürmesin
      for (const w of list) { await this.pause(2100); if (!await this.search([w])) return false; }
      return true;
    }
    if (s === 400) { list[0].small = true; return true; }
    if (s === 429) { this.waitUntil = this.now() + MIN; return false; }
    const problem = s === 401 || s === 403 ? 'anahtar geçersiz ya da yetkisiz' : s === 402 ? 'X API bakiyesi bitmiş' : null;
    this.log('X resmi API:', problem ?? `yanıt yok (${s ?? 'bağlantı'})`);
    this.waitUntil = this.now() + (problem ? 10 : 0.5) * MIN;
    if (problem && problem !== this.problem) { this.problem = problem; this.onProblem(problem); }
    return false;
  }

  passes(user) { return user.followers >= this.cfg.minFollowers || this.smartFollowers(user.id).length >= this.cfg.minSmart; }

  async check() {
    await this.checkOfficial();
    if (!this.official) await this.checkFree();
  }

  async checkFree() {
    const now = this.now(), due = new Map();
    for (const w of this.s.watch) if (w.next <= now) due.set(w.handle, [...(due.get(w.handle) ?? []), w]);
    for (const [handle, list] of due) {
      if (handle !== [...due.keys()][0]) await this.pause(1000); // ücretsiz servisi yormamak için
      for (const w of list) w.next = now + 10000;
      const user = list.find(w => w.user)?.user ?? await this.profile(handle);
      if (!user) { for (const w of list) w.next = now + 30000; continue; } // servis bazen "çok istek" diyor
      for (const w of list) w.user = user;
      if (!this.passes(user)) { // küçük hesap: seyrek bak, bu arada büyüyebilir
        for (const w of list) { w.next = now + 15 * MIN; delete w.user; }
        continue;
      }
      const posts = await this.posts(handle, user.id, list);
      if (!posts) continue;
      for (const w of list) {
        const post = findPost(posts, handle, w.token, w.at);
        if (post) await this.match(w, post, user);
      }
    }
  }

  // Tanınmış hesapların kimleri takip ettiği. İlk seferde listenin tamamı, sonra yalnız en yeni sayfa okunur.
  async refreshFollows() {
    for (const [h, id] of Object.entries(this.smart)) {
      const full = !this.follows[h], ids = new Set(this.follows[h] ?? []);
      let cursor = '', ok = false;
      for (let page = 0; page < (full ? 20 : 1); page++) {
        const r = await this.get(`https://api.fxtwitter.com/2/profile/id:${id}/following?count=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
        const d = r?.ok ? await r.json().catch(() => null) : null;
        if (!d?.results) { ok = false; break; }
        ok = true;
        for (const u of d.results) if (u.id) ids.add(String(u.id));
        cursor = d.cursor?.bottom;
        await this.pause(1500);
        if (!d.results.length || !cursor || cursor.startsWith('0|')) break;
      }
      if (ok) { this.follows[h] = [...ids]; if (full) this.saveFollows(); }
    }
    this.saveFollows();
  }
}
