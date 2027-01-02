// X eşleşmesi: Hookit ya da Sentry'de çıkan tokenın X alanına yazılan hesap, tokenın CA'sını kendisi paylaşırsa bildirilir.
// X alanına herkes her hesabı yazabildiği için tek başına link hiçbir şey kanıtlamaz; kanıt CA'nın o hesaptan paylaşılmasıdır.
// X verisi ücretsiz FxTwitter / vxTwitter servislerinden okunur, ikisi de arada bozulur: hata yalnız bu bildirimi geciktirir.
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
  constructor({ state, cfg, smart = {}, follows = {}, saveFollows = () => {}, onMatch, log = () => {}, fetchFn = fetch, now = Date.now, pause = sleep }) {
    Object.assign(this, { cfg, smart, follows, saveFollows, onMatch, log, fetchFn, now, pause });
    this.s = state.x ??= { seen: {}, watch: [] };
  }

  async get(url) {
    try { return await this.fetchFn(url, { headers: { 'user-agent': 'ink-bot/1.0' }, signal: AbortSignal.timeout(12000) }); }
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
    this.s.watch = watch.filter(w => now < w.at + this.cfg.hours * HOUR);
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
  async posts(handle, id) {
    const fx = async kind => {
      const r = await this.get(`https://api.fxtwitter.com/2/profile/id:${id}/${kind}?count=20`), list = r?.ok && (await r.json().catch(() => null))?.results;
      return Array.isArray(list) ? list.map(p => ({ by: p.author?.screen_name, text: `${p.text ?? ''} ${JSON.stringify(p.raw_text ?? '')}`, at: Date.parse(p.created_at), url: p.url })) : null;
    };
    const vx = async () => {
      const r = await this.get(`https://api.vxtwitter.com/${handle}?with_tweets=true`), list = r?.ok && (await r.json().catch(() => null))?.latest_tweets;
      return Array.isArray(list) ? list.map(p => ({ by: p.user_screen_name, text: p.text ?? '', at: Date.parse(p.date), url: p.tweetURL })) : null;
    };
    const main = await fx('statuses');
    if (main) return main;
    const rest = (await Promise.all([fx('media'), vx()])).filter(Boolean);
    return rest.length ? rest.flat() : null;
  }

  smartFollowers(id) { return Object.keys(this.smart).filter(h => this.follows[h]?.includes(id)); }

  async check() {
    const now = this.now(), due = new Map();
    for (const w of this.s.watch) if (w.next <= now) due.set(w.handle, [...(due.get(w.handle) ?? []), w]);
    for (const [handle, list] of due) {
      if (handle !== [...due.keys()][0]) await this.pause(1000); // ücretsiz servisi yormamak için
      const age = now - Math.max(...list.map(w => w.at));
      for (const w of list) w.next = now + (age < 30 * MIN ? 20000 : 3 * MIN);
      const user = list.find(w => w.user)?.user ?? await this.profile(handle);
      if (!user) { for (const w of list) w.next = now + (age < 30 * MIN ? 1 : 10) * MIN; continue; } // servis bazen "çok istek" diyor
      const smart = this.smartFollowers(user.id);
      for (const w of list) w.user = user;
      if (user.followers < this.cfg.minFollowers && smart.length < this.cfg.minSmart) { // küçük hesap: seyrek bak, bu arada büyüyebilir
        for (const w of list) { w.next = now + 15 * MIN; delete w.user; }
        continue;
      }
      const posts = await this.posts(handle, user.id);
      if (!posts) continue;
      for (const w of list) {
        const post = findPost(posts, handle, w.token, w.at);
        if (!post) continue;
        await this.onMatch({ token: w.token, site: w.site, handle, followers: user.followers, joined: user.joined, smart, url: post.url, minutes: Math.max(0, Math.round((post.at - w.at) / MIN)) });
        this.s.watch = this.s.watch.filter(x => x !== w);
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
