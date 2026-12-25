# Yarrix 2.2 kurulumu

Bu klasör yalnızca değişen ve yeni dosyaları içerir. Sunucu tarafına (`lib/`, `api/`, `server.js`, `vercel.json`) dokunulmadı.

## Adımlar

1. Proje klasörünün yedeğini al.
2. Aşağıdaki özetlerle elindeki dosyaların, bu sürümün üzerine yazıldığı canlı dosyalar olduğunu doğrula. Farklıysa üzerine yazma, farkı birleştir.
3. `public/` içindekileri projenin `public/` klasörüne, `test/mint-engine.test.mjs` dosyasını `test/` klasörüne kopyala.
4. `npm test` çalıştır. Ardından UI smoke testlerini çalıştır.
5. Aynı Vercel projesine yayınla. Adres değişirse tarayıcıdaki cüzdanlar görünmez.

Temel alınan dosyalar (sha256):

```
bec803eab251d92e7735f9caef41ee8b314052f13076988a4f31abaee8d958df  index.html
9d060c3bf23844e10a39962dcc2a3a637d748bff487bdc0e158642c2e8119673  styles.css
6f938c216430177d48d8811cb3ee4ead672dbe5cf359936a3ff6a1decf8e4041  js/app.mjs
f7584bb480c17ce05ab16c51119f6d08474dff571d4891951d340237e76fef05  js/mint.mjs
```

## Dosyalar

| Dosya | Durum | İçerik |
|---|---|---|
| `public/js/mint-engine.mjs` | yeni | EVM mint motoru; DOM ve fetch içermez |
| `public/js/ticker-worker.mjs` | yeni | Arka planda yavaşlamayan zamanlayıcı |
| `public/js/winter.mjs`, `public/js/theme.js` | yeni | Kış sahnesi ve tema seçimi |
| `public/shell.css`, `public/bot.css` | yeni | Menü, temalar, cüzdan ve bot ekranları |
| `public/js/app.mjs` | değişti | Motor bağlantısı, RPC yedeği, saat düzeltmesi |
| `public/js/mint.mjs` | değişti | Doğru SeaDrop hata kodları, yeni mint fonksiyonları |
| `public/index.html`, `public/styles.css` | değişti | Yeni düzen, okunabilir yazı boyutları |

## Bilinmesi gerekenler

- localStorage anahtarları aynı. Cüzdanlar ve görevler taşınmadan çalışır.
- UI smoke testleri eski metinlere, `#heroChains` ya da görünür `#sourceSeg` / `#bulkTrigger` öğelerine bakıyorsa güncellenmeli. Testi atlama; yeni arayüze uyarla.
- `classifyRevert()` eski testler için duruyor; motor `classifyFailure()` kullanıyor.
- Solana ve Bitcoin mint mantığı değişmedi.
