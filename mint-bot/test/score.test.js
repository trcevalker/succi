import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remember, refresh, report } from '../score.js';

const now = 1e12;
const alert = (reasons, token, more = {}) => ({ reasons, entity: { name: 'T<' + token, token }, ...more });
const prices = (...list) => async () => ({ ok: true, json: async () => list.map(([address, marketCap, usd]) => ({ baseToken: { address }, marketCap, liquidity: { usd } })) });

test('karne: bildirimin sonucu türüne ve cüzdana göre özetlenir', async () => {
  const s = {};
  assert.match(report(s, 7, now), /Henüz kayıt yok/);
  remember(s, alert(['big'], '0xa', { big: [['0x1', 'GM #7'], ['0x2', 'WIRED #1']] }), 10000, now - 1e6);
  remember(s, alert(['guest'], '0xb', { guest: 8 }), null, now - 6e5);
  remember(s, alert(['founder'], '0xc'), 2000, now - 6e5);
  remember(s, alert(['manual'], '0xd'), 5, now);
  remember(s, alert(['buyers'], null), null, now);
  assert.deepEqual(s.history.map(h => [h.kind, h.rank]), [['big', 1], ['guest', undefined], ['founder', undefined], ['buyers', undefined]]);
  await refresh(s, prices(['0xA', 30000, 9000], ['0xa', 1, 5], ['0xb', 4000, 2000], ['0xc', 1e6, 10]), now);
  await refresh(s, prices(['0xa', 5000, 9000]), now + 1);
  assert.deepEqual(s.history.slice(0, 3).map(h => [h.m0, h.max, h.now]), [[10000, 30000, 5000], [4000, 4000, 4000], [2000, 2000, 0]]);
  const t = report(s, 7, now);
  for (const x of ['4 bildirim (1 tanesinin fiyatı yok)', '🔴 ilk 3 holder: 1 bildirim · 1 tanesi 2x gördü · şu an ortanca -50%', '8. WALLET: 1 bildirim', '$10K → en yüksek $30K (3.0x) · şimdi $5K', 'T&lt;0xa']) assert.ok(t.includes(x), x);
});

test('karne: geç gelen fiyat başlangıç sayılmaz, hata dışarı verilir, kayıt ve mesaj boyu sınırlıdır', async () => {
  const s = {};
  remember(s, alert(['founder'], '0xa'), null, now - 2e6);
  await refresh(s, prices(['0xa', 5000, 9000]), now);
  assert.equal(s.history[0].m0, undefined);
  await assert.rejects(refresh(s, async () => ({ ok: false, status: 429 }), now));
  for (let i = 0; i < 1600; i++) remember(s, alert(['guest'], '0x' + i, { guest: i % 16 + 1 }), 1000, now + i);
  assert.equal(s.history.length, 1500);
  assert.ok(report(s, 14, now + 1600).length < 4096);
  remember(s, alert(['guest'], '0xz', { guest: 1 }), 1, now + 20 * 864e5);
  assert.equal(s.history.length, 1);
});
