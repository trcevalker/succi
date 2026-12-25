# Zincir üstünde oyunlu NFT: FARMINK

Oyunun tamamı kontratta saklanır; sunucu ve IPFS yoktur. Her token aynı oyunu kendi seed'i ve özellikleriyle açar.

| Dosya | Görevi |
| --- | --- |
| `OnchainGame.sol` | Ortak ERC-721 temeli: oyunu parça parça saklar, `tokenURI` içinde birleştirir. |
| `Farmink.sol` | FARMINK kontratı: çiftliklerin özellikleri, olasılıkları ve SVG resmi. |
| `TwoOrbits.sol`, `game.html` | Küçük örnek oyun ve kontratı. |
| `lib.mjs` | Oyunu sıkıştırır, parçalara böler, kontratı derler ve yükler. |
| `test.mjs` | Her şeyi yerel zincirde dener, sonuçları `out/` klasörüne yazar. |
| `deploy.mjs` | Gerçek ağa yükler. Varsayılan ağ Ink Sepolia testnet'tir. |

## FARMINK özellikleri

| Özellik | Değerler (olasılık %) |
| --- | --- |
| Reef | Twilight Reef 24, Sunlit Lagoon 22, Ember Vents 18, Midnight Abyss 14, Kelp Forest 12, Blossom Garden 10 |
| Terrain | Flats 35, Rolling hills 45, High ridges 20 |
| Farmer | Violet 30, Coral 22, Mint 20, Azure 16, Golden 8, Pearl 4 |
| Cap | Teal 30, Red 25, Yellow 20, Navy 15, White 10 |
| First crop | 8 ürün, eşit olasılık (yalnızca görünüm ve sıra) |
| Gift | None 40, Green Thumb 14 (%20 hızlı büyüme), Deep Basket 14 (+%25 kargo), Swift Current 12 (+%15 hız), Silver Tongue 10 (+%15 fiyat), Crab Friend 10 (+%25 yengeç ekibi) |

Adlar ve renkler iki yerde durur: `Farmink.sol` ve `../src/nft.js`. Birini değiştirirsen diğerini de değiştir; test uyuşmazlığı yakalar. Olasılıklar yalnızca `farmOf` içindedir.

## Deneme

```bash
npm install
```

```bash
npm test
```

Sonra `out/farmink/1.html` dosyasını aç. Oyunun kaynağını değiştirdiysen önce üst klasörde `npm run build` çalıştır.

## Kendi oyununu koymak

Oyun tek HTML dosyası olmalı ve dışarıdan hiçbir şey yüklememeli. `OnchainGame`'den türeyen bir kontrat yaz (`TwoOrbits.sol` en kısa örnek) ve `lib.mjs` içindeki `GAMES` listesine ekle. Kontrat, oyundan önce `window.NFT` nesnesini ekler: `tokenId`, `seed` ve `_page` içinde verdiğin alanlar.

Oyun her token'da farklı olsun istiyorsan rastgeleliği `seed`'den üret. Pazar yerleri `localStorage`'ı engelleyebilir; erişimi `try/catch` içine al.

## Testnet'e yüklemek

İçinde yalnızca test ETH'si olan bir cüzdan kullan.

```bash
PRIVATE_KEY=0x... npm run deploy
```

Küçük örnek oyun için sona `-- orbits` ekle.

Ayarlar ortam değişkenleridir: `RPC_URL`, `NAME`, `SYMBOL`, `SUPPLY`, `PRICE` (ETH).

## Ana ağdan önce

- Kontrat denetlenmedi.
- Oyun ilerlemesi zincirde değil, oyuncunun tarayıcısında her token için ayrı saklanır. Pazar yeri depolamayı engellerse kayıt tutulmaz; NFT satılınca ilerleme devrolmaz.
- Seed tahmin edilebilir. Nadir özellikler para edecekse Pyth Entropy veya Chainlink VRF kullan.
- `seal()` sonrasında oyun değiştirilemez; hata düzeltmek için yeni kontrat gerekir.
