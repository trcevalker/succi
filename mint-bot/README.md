# Ink erken alım botu

Ink ağında yeni çıkan NFT, token ve Token + NFT (Primordia gibi) projelerdeki ilk **ücretli** alımları
Telegram'dan resimli ve butonlu haber verir. Cüzdanına bağlanmaz, senin adına alım yapmaz.

## Ne zaman haber verir?

- 👑 Kurucu cüzdan ücretli alım yapınca
- 🔥 3 farklı kişi NFT alınca
- 🎁 Bir projenin tokenını satın alan 3 kişiye NFT'si sonradan gelince (rastgele airdrop sayılmaz)
- 🐋🛠 `wallets.json` listesindeki bir cüzdan yeni proje çıkarınca (`values.json`'a göre 5.000 dolar üstü varlığı olanlarda 🔴 kırmızı alarm görseli), sonra kendi projesinden alınca
- 🛡 Tokenı olan her bildirimde risk kartı: güven puanı, LP kimde, satış, dağılım, DEX ödemesi (`trust.js`, `card.js`)
- 💎🛠 Listede olmasa da toplam 25 bin dolar ve üstü varlığı olan bir cüzdan proje çıkarınca (`DEV_MIN_USD`). Sayılanlar: Ink, Ethereum, Base, Robinhood'da ETH + dolar; BNB, Avalanche, HyperEVM'de ağın kendi parası. OpenSea mintleri de bildirilir, 🚫 kuralları ona uygulanmaz.
- 🌟🛠 OpenSea profilinde 1000 ve üstü takipçisi olan biri proje çıkarınca, OpenSea minti olsa bile (`DEV_MIN_FOLLOWERS`)
- 𝕏 Hookit ya da Sentry'de çıkan tokenın CA'sını, tokena yazılan X hesabı ilk 10 dakika (`X_MINUTES`) içinde kendisi paylaşınca. Hesabın en az 500 takipçisi (`X_MIN_FOLLOWERS`) ya da `smart.json`'daki tanınmış hesaplardan en az 1 takipçisi (`X_MIN_SMART`) olmalı. Tweet linklerine ve büyük marka hesaplarına bakılmaz. `X_WATCH=0` kapatır. Ana yol X'in resmi API'sidir (`X_BEARER`, `x.sh` ile girilir; yalnız bulunan tweet ücretlidir). Anahtar yoksa ücretsiz ama ara ara bozulan servisler kullanılır; kesintide ücretsiz XFlux anahtarı (`XFLUX_KEY`, yine `x.sh`) devreye girer
- ⚡ `fast.json`'daki erken avcılardan biri 25K doların (`FAST_MAX_MCAP`) altındaki yeni bir projeyi tek başına alınca bile bildirilir.
- 🔕 `quiet.json`'daki cüzdanların alımları sayılmaz, yalnız çıkardıkları projeler bildirilir.
- ⏳ `teams.json`'daki, token çıkarması beklenen ekipler proje çıkarınca kırmızı alarm gelir. Alımları büyük cüzdan sayılmaz.
- 🧬 Tutmuş tokenı olan ekip yeni NFT/404 kontratı kurunca, mint açılmadan bildirilir (`makers.json` + botun kendi gördükleri)
- 💰 Projenin kendi istediği tokenla (yakarak) yapılan mintler de ödeme sayılır; o token en az 50.000 dolar değerde (`TEAM_MIN_MCAP`), havuzunda en az 10.000 dolar olmalı
- 🚫 OpenSea'de 10'dan fazla koleksiyon çıkarmış dev'in projesi gönderilmez (`MAX_COLLECTIONS`). Kimsenin almadığı ya da tek cüzdanda duran denemeler sayılmaz
- 🚫 Mint yeri OpenSea (SeaDrop) olan NFT'ler gönderilmez (`SEADROP=1` açar)
- 🐳 Büyük Ink projelerinin en büyük holder'larından (`wallets.json`) en az 2'si aynı yeni projeyi alınca
- ⭐ `/takip` ile eklediğin cüzdan yeni bir projeyi alınca ya da yeni kontrat çıkarınca

🐳 ve ⭐ alımlarında proje en fazla 7 günlük ve piyasa değeri 50 bin doların altında olmalı (`/limit` ile değişir).

Sıradan tokenlar varsayılan olarak kapalıdır (`/tokenac` ile açılır, 5 farklı alıcı gerekir).

Her sebep proje başına bir kez bildirilir. 72 saatten eski veya kalabalık projeler "early" sayılmaz.

## Kurulum

1. Telegram'da mavi tikli **@BotFather**'a `/newbot` yaz, isim ver, verdiği token'ı kopyala.
2. https://nodejs.org adresinden Node.js LTS sürümünü kur.
3. Bu `mint-bot` klasöründe `.env.example` dosyasının bir kopyasını `.env` adıyla oluştur ve
   `BOT_TOKEN=` satırının sonuna token'ı yapıştır. Bu dosyayı kimseye gönderme.
4. Klasörde terminal açıp sırayla çalıştır:

```bash
npm install
```

```bash
npm start
```

5. Telegram'da kendi botuna hemen `/start` yaz. İlk yazan kişi botun sahibi olur, bot başkasına cevap vermez.

Terminal veya bilgisayar kapanınca bot da durur.

## 7/24 sunucuda çalıştırma

Ubuntu 24.04 kurulu bir VPS'e root olarak bağlan ve çalıştır (güncellemek için de aynısı):

```bash
curl -fsSL https://raw.githubusercontent.com/trcevalker/succi/claude/great-maxwell-m011ft/mint-bot/kur.sh -o kur.sh && bash kur.sh
```

Token'ı sorar, botu servis olarak kurar; sunucu yeniden başlasa da bot kendiliğinden açılır.
Aynı token'la botu iki yerde birden çalıştırma. Kayıtlar: `journalctl -u ink-mint-bot -n 50`

## Komutlar

`/takip 0xCüzdan İsim` · `/takipsil 0xCüzdan` · `/takipliste` · `/limit 50` · `/durum` · `/tokenac` · `/tokenkapat` · `/kontrol 0xKontratAdresi`

Grupta: botu gruba ekle, bot sahibi olarak grupta `/grupac` yaz. Kapatmak için `/grupkapat`.

## Ayarlar

Sınırlar `.env` dosyasında değiştirilir; sonra botu yeniden başlat. `OPENSEA_API_KEY` isteğe bağlıdır,
eklenirse koleksiyon linki, site ve X hesabı daha sık bulunur.

## Bilinen sınırlar

- ETH, WETH, USDC ve USDT0 ile ödenen alımlar sayılır; akıllı cüzdan (ERC-4337) alımları kaçabilir.
- Site ve X linki ancak proje bunları kontratında veya OpenSea'de yayınladıysa bulunur.
- Yeni projenin OpenSea sayfası birkaç dakika geç açılabilir.
- Bildirim güvenlik onayı değildir. Yeni projelerde sahte site ve dolandırıcılık çok olur; ayrı, az bakiyeli bir cüzdan kullan.

Geliştirici: `npm test`; geçmiş blokları denemek için `node bot.js --gecmis BAŞ SON`.
