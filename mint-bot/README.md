# Mint Bot

Linkini verdiğin mint sitesini gerçek bir tarayıcıda açar, cüzdanı bağlar, giriş imzasını atar,
site içi görevleri yapar, istenen linkleri doldurur ve mint açılınca mint eder. Tek cüzdanla çalışır.

## Kurulum (kendi bilgisayarında)

[Node.js 22](https://nodejs.org) gerekir. `mint-bot` klasöründe:

```bash
npm install --omit=dev
```

```bash
npx playwright install chromium
```

`.env.example` dosyasını `.env` adıyla kopyala, içine **az bakiyeli ayrı bir cüzdanın** private key'ini yaz.

## Çalıştırma

```bash
npm start -- https://mint-sitesi.com
```

- X / Discord görevlerinde bot sekmeyi açar. Görevi sen yaparsın, **sekmeyi kapatınca** bot devam eder.
  Tarayıcı profili saklanır, bu sitelere bir kez giriş yapman yeterli.
- Captcha çıkarsa pencerede sen çözersin.
- `POST_LINK` gibi alanlar boşsa bot terminalde sorar.
- Yapacak adım kalmazsa sayfayı yenileyip mint'in açılmasını bekler. Durdurmak için pencereyi kapat.
- Sonuç sayfası `results/` klasörüne yazılır.

## Neleri imzalamaz

`approve`, `setApprovalForAll`, NFT/token transferi, Permit, satış emri, okunamayan veri, başka site adına
giriş. Bunlar cüzdan boşaltma yöntemleridir. `.env` içindeki fiyat, gas ve işlem sınırlarını aşan
işlemler de gönderilmez. Kontrata yönelik tanınmayan imzalarda terminalde onay ister.

Her sitenin düğme yazıları farklıdır; bot birini tanımazsa pencerede sen tıklayabilirsin, bot devam eder.
Tanıma kuralları `src/agent.js` dosyasının başındadır.

## Test

`npm install` sonrası `npm test` (yerel zincir ve gerçek Chromium kullanır).
