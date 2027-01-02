import { test } from 'node:test';
import assert from 'node:assert/strict';
import { XWatch, handleOf, parseHead, findPost } from '../xwatch.js';
import { render } from '../info.js';

const CA = '0xca37c9314bf9e57bd19027987fb7509748b18ec8', now = 1798405100000, at = now - 60000;
const pool = (id, x, t = at) => `{"id":"${id}","name":"Dawn \\"glass\\"","image":"i","twitter":${x && `"${x}"`},"hooks":{"maxTx":true},"launchedAt":${t / 1000}}`;
const row = (id, x, t = at) => `{"id":"d4a5","contract_address":"${id}","name":"S","created_at":"${new Date(t).toISOString()}","twitter":"${x}","creator_username":"a"}`;
const a = n => '0x' + String(n).padStart(40, '0');

test('X alanı: yalnız hesap linki sayılır, tweet linki ve büyük markalar atlanır', () => {
  for (const x of ['DawnglassOnline', '@DawnglassOnline', 'https://x.com/DawnglassOnline', 'x.com/dawnglassonline/', 'https://twitter.com/DawnglassOnline?s=20']) assert.equal(handleOf(x), 'dawnglassonline', x);
  for (const x of [null, '', 'https://x.com/a/status/12', 'https://x.com/krakenfx', '@inkonchain', 'https://site.xyz', 'https://x.com/i/communities/1', 'iki kelime']) assert.equal(handleOf(x), null, String(x));
});

test('liste başı: yarım kalan son kayıt atılır, iki sitenin biçimi de okunur', () => {
  const h = parseHead('{"pools":[' + [pool(CA, 'D'), pool(a(1), null), pool(a(2), 'z')].join(',').slice(0, -20));
  assert.deepEqual(h, [{ token: CA, name: 'Dawn "glass"', x: 'D', at }, { token: a(1), name: 'Dawn "glass"', x: null, at }]);
  assert.deepEqual(parseHead('{"data":{"tokens":[' + row(a(3).toUpperCase().replace('0X', '0x'), '@q') + ',' + row(a(4), 'x')), [{ token: a(3), name: 'S', x: '@q', at }]);
});

test('tweet eşleşmesi: hesabın kendi tweeti, aynı CA, uyarı ve retweet değil', () => {
  const p = (o = {}) => ({ by: 'Dawn', text: 'LIVE CA: 0xCA37C9314bf9e57bD19027987fB7509748B18EC8', at: now, url: 'u', ...o }), ok = x => !!findPost([x], 'dawn', CA, at);
  assert.ok(ok(p()));
  for (const o of [{ by: 'other' }, { text: 'RT @x: ' + CA }, { text: `FAKE token ${CA}` }, { text: `this is not our token ${CA}` }, { text: a(9) }, { at: at - 2 * 36e5 }]) assert.ok(!ok(p(o)), JSON.stringify(o));
});

function setup(api, opt = {}) {
  const sent = [], calls = [], state = {};
  const fetchFn = async url => {
    calls.push(url);
    const hit = Object.entries(api).find(([k]) => url.includes(k))?.[1];
    return hit == null ? new Response('{}', { status: 500 }) : new Response(typeof hit === 'string' ? hit : JSON.stringify(hit));
  };
  const clock = { t: now };
  const w = new XWatch({ state, cfg: { minFollowers: 500, minSmart: 1, minutes: 10 }, onMatch: async x => { sent.push(x); }, fetchFn, now: () => clock.t, pause: async () => {}, ...opt });
  return { w, sent, calls, state, clock };
}
const user = (id, f) => `{"created_at":"Sun Oct 04 18:11:45 +0000 2026","followers_count":${f},"id":${id},"screen_name":"q"}`;
const post = (by, text, t = now) => ({ author: { screen_name: by }, text, created_at: new Date(t).toISOString(), url: 'https://x.com/a/status/1' });

test('akış: kopyalar arasından yalnız hesabın paylaştığı CA bildirilir, bir kez', async () => {
  const { w, sent, calls, state } = setup({
    'hookit.fun': '{"pools":[' + [pool(a(1), 'dawn'), pool(CA, '@Dawn'), pool(a(2), 'krakenfx'), pool(a(3), 'tiny'), pool(a(4), 'dawn', now - 2 * 36e5), pool(a(9), 'x')].join(',') + ']}',
    'sentry-pwa': '{"data":{"tokens":[' + row(a(5), 'https://x.com/e/status/5') + ',' + row(a(6), 'x') + ']}}',
    'vxtwitter.com/dawn': user('2106809220116942848', 614), 'vxtwitter.com/tiny': user('7', 20),
    'id:2106809220116942848/statuses': { results: [post('Dawn', `Live! CA: ${CA}`)] },
  });
  await w.scan();
  assert.deepEqual(state.x.watch.map(x => [x.handle, x.token]), [['dawn', a(1)], ['dawn', CA], ['tiny', a(3)]]);
  await w.check(); await w.check(); await w.scan();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { token: CA, site: 'Hookit', handle: 'dawn', followers: 614, joined: Date.UTC(2026, 9, 4, 18, 11, 45), smart: [], url: 'https://x.com/a/status/1', minutes: 1 });
  assert.ok(!calls.some(c => c.includes('id:7/'))); // küçük hesabın tweetine bakılmaz
  assert.equal(calls.filter(c => c.includes('/statuses')).length, 1); // aynı hesap için tek istek
  assert.equal(state.x.watch.length, 2);
});

test('akış: liste bozuksa fotoğraflı tweetlerden okur, smart takipçi küçük hesabı da geçirir', async () => {
  const { w, sent, clock } = setup({
    'hookit.fun': '{"pools":[' + pool(CA, 'tiny') + ',' + pool(a(9), 'x') + ']}', 'vxtwitter.com/tiny?with': {}, 'vxtwitter.com/tiny': user('7', 20), 'id:7/media': { results: [post('tiny', CA)] },
    'id:1/following': { results: [{ id: '7' }], cursor: { bottom: '0|1' } },
  }, { smart: { jespow: '1', valgui: '2' } });
  await w.refreshFollows();
  assert.deepEqual(w.follows, { jespow: ['7'] }); // okunamayan liste boş sayılıp kaydedilmez
  await w.scan(); await w.check();
  assert.deepEqual(sent.map(x => x.smart), [['jespow']]);
  clock.t += 4 * 36e5; await w.scan();
  assert.equal(w.s.watch.length, 0);
});

test('bildirim yazısı: takipçi, smart takipçi, tweet linki ve CA', () => {
  const e = { nft: null, token: CA, name: 'Dawnglass', symbol: 'DAWN', buyers: [] }, x = { token: CA, site: 'Hookit', handle: 'dawn', followers: 614, joined: Date.UTC(2026, 9, 4), smart: [], url: 'https://twitter.com/dawn/status/1', minutes: 1 };
  const m = render({ entity: e, reasons: ['xpost'], xpost: x }, {}, { explorer: 'https://e' });
  for (const t of ["CA'yı kendisi paylaştı", '614 takipçi', 'Ekim 2026', 'https://x.com/dawn/status/1', `<code>${CA}</code>`]) assert.ok(m.text.includes(t), t);
  assert.ok(!m.text.includes('🔴') && m.text.length < 1024);
  assert.ok(m.text.startsWith(`${'🟣'.repeat(9)}\n🚀 <b>HOOKIT'TE TOKEN BASILDI</b>`));
  assert.ok(render({ entity: e, reasons: ['xpost'], xpost: { ...x, site: 'Sentry' } }, {}, { explorer: 'https://e' }).text.startsWith(`${'🔵'.repeat(9)}\n🚀 <b>SENTRY'DE TOKEN BASILDI</b>`));
  const big = render({ entity: e, reasons: ['xpost'], xpost: { ...x, smart: ['a', 'b', 'c'] } }, {}, { explorer: 'https://e' }).text;
  assert.match(big, /TANINMIŞLARIN TAKİP ETTİĞİ HESAP[\s\S]*Smart takipçi: 3<\/b> · @a, @b, @c/);
});

test('resmi API: tek sorguda arar, CA paylaşan hesabı bildirir, ücretsiz servise gitmez', async () => {
  const { w, sent, calls, clock } = setup({ 'api.x.com': { data: [
    { id: '11', author_id: '5', text: `LIVE ${CA.toUpperCase().replace('0X', '0x')}`, created_at: new Date(now).toISOString() },
    { id: '12', author_id: '6', text: 'gel', created_at: new Date(now).toISOString(), entities: { urls: [{ expanded_url: 'https://www.hookit.fun/' + a(3) }] } },
  ], includes: { users: [{ id: '5', username: 'Dawn', created_at: '2026-10-04T18:11:45Z', public_metrics: { followers_count: 614 } }, { id: '6', username: 'tiny', public_metrics: { followers_count: 9 } }] } } });
  w.cfg.bearer = 'gizli';
  w.s.watch = [['dawn', a(1)], ['dawn', CA], ['tiny', a(3)], ['q', a(4)], ['r', a(5)], ['s', a(6)]].map(([handle, token]) => ({ token, handle, site: 'Hookit', at, next: 0 }));
  await w.check();
  assert.deepEqual(sent.map(x => [x.token, x.followers, x.url, x.minutes]), [[CA, 614, 'https://x.com/Dawn/status/11', 1]]);
  assert.ok(calls.every(c => c.startsWith('https://api.x.com/')) && calls.length === 2); // 6 token 2 sorguya sığar
  for (const c of calls) assert.ok(new URL(c).searchParams.get('query').length <= 512);
  await w.check(); assert.equal(calls.length, 2); // 10 saniye dolmadan yeniden aramaz
  clock.t += 11000; await w.check();
  assert.ok(!calls.slice(2).some(c => c.includes('tiny')) && sent.length === 1 && w.official);
});

test('resmi API: bakiye bitince bir kez haber verir, ücretsiz yola geçer, düzelince geri döner', async () => {
  let status = 402; const problems = [];
  const s = { watch: [{ token: CA, handle: 'dawn', site: 'Hookit', at, next: 0 }], seen: {} }, clock = { t: now }, sent = [];
  const w = new XWatch({ state: { x: s }, cfg: { minFollowers: 500, minSmart: 1, minutes: 10, bearer: 'k' }, onMatch: async x => { sent.push(x); }, onProblem: p => problems.push(p), now: () => clock.t, pause: async () => {},
    fetchFn: async u => u.includes('api.x.com') ? new Response('{"meta":{"result_count":0}}', { status }) : u.includes('vxtwitter') ? new Response(user('5', 614)) : new Response(JSON.stringify({ results: [] })) });
  await w.check(); clock.t += 11 * 60000; await w.check();
  assert.deepEqual(problems, ['X API bakiyesi bitmiş']);
  assert.ok(!w.official && s.watch[0].user);
  status = 200; clock.t += 11 * 60000; await w.check();
  assert.ok(w.official && w.problem === null);
});

test('tweet listesi kesikken: yalnız tweet sayısı artınca XFlux sorulur, CA bulunur', async () => {
  const s = { watch: [{ token: CA, handle: 'dawn', site: 'Hookit', at, next: 0 }], seen: {} }, clock = { t: now }, sent = [], problems = [];
  let count = 41, data = [], status = 200, asked = 0;
  const w = new XWatch({ state: { x: s }, cfg: { minFollowers: 500, minSmart: 1, minutes: 10, xflux: 'xflux_gizli' }, onMatch: async x => { sent.push(x); }, onProblem: p => problems.push(p), now: () => clock.t, pause: async () => {},
    fetchFn: async (u, o) => {
      if (u.includes('xfluxapi')) { asked++; assert.equal(o.headers.authorization, 'Bearer xflux_gizli'); return new Response(JSON.stringify({ data }), { status }); }
      assert.ok(!o.headers.authorization); // anahtar başka siteye gitmez
      if (u.includes('with_tweets') || u.includes('/statuses') || u.includes('/media')) return new Response('{"code":500,"results":[]}', { status: 500 });
      if (u.includes('vxtwitter')) return new Response(user('5', 614));
      return new Response(JSON.stringify({ user: { id: '5', statuses: count } }));
    } });
  const turn = async () => { clock.t += 22000; await w.check(); };
  await turn(); await turn(); await turn(); await turn();
  assert.equal(asked, 2); // sayı değişmedikçe hak harcanmaz
  count = 42; data = [{ id: '8', text: `CA: ${CA}`, author_id: '9', created_at: new Date(now).toISOString() }];
  await turn(); assert.equal(sent.length, 0); // başka hesabın tweeti sayılmaz
  data[0].author_id = '5'; await turn();
  assert.deepEqual([asked, sent.length, sent[0].url, s.xf.n], [4, 1, 'https://x.com/dawn/status/8', 4]);
  s.watch = [{ token: a(7), handle: 'dawn', site: 'Hookit', at: clock.t, next: 0 }]; status = 401;
  await turn(); await turn();
  assert.deepEqual([asked, problems], [5, ['XFlux anahtarı geçersiz']]);
  clock.t += 3600000; status = 200; s.xf.n = 950; await w.check(); assert.equal(asked, 5); // aylık hak korunur
});

test('10 dakika izler; süre dolarken liste kesikse en çok 20 dakika', async () => {
  const s = { watch: [], seen: {} }, clock = { t: now };
  const w = new XWatch({ state: { x: s }, cfg: { minFollowers: 500, minSmart: 1, minutes: 10 }, onMatch: async () => {}, now: () => clock.t, pause: async () => {}, fetchFn: async () => new Response('{}', { status: 500 }) });
  w.launches = async () => [];
  const put = o => { s.watch = [{ token: CA, handle: 'dawn', at: now, next: 0, ...o }]; };
  const left = async min => { clock.t = now + min * 60000; await w.scan(); return w.s.watch.length; };
  put(); assert.deepEqual([await left(9), await left(11)], [1, 0]);
  put({ user: { id: '5', followers: 614 } }); clock.t = now; await w.check();
  assert.deepEqual([await left(11), await left(21)], [1, 0]);
});
