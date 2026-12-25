# Zincir üstünde oyunlu NFT örneği

Oyunun tamamı kontratta saklanır; sunucu ve IPFS yoktur. Her token aynı oyunu kendi seed'i ve özellikleriyle açar.

| Dosya | Görevi |
| --- | --- |
| `game.html` | Örnek oyun "Two Orbits". Tarayıcıda doğrudan da açılır. |
| `OnchainGame.sol` | ERC-721 kontratı: oyunu parça parça saklar, `tokenURI` içinde birleştirir, SVG resmi çizer. |
| `lib.mjs` | Oyunu sıkıştırır, parçalara böler, kontratı derler ve yükler. |
| `test.mjs` | Her şeyi yerel zincirde dener, sonuçları `out/` klasörüne yazar. |
| `deploy.mjs` | Gerçek ağa yükler. Varsayılan ağ Ink Sepolia testnet'tir. |

## Deneme

```bash
npm install
```

```bash
npm test
```

Sonra `out/1.html` dosyasını aç. Başka bir oyunu denemek için: `node test.mjs ../index.html`

## Kendi oyununu koymak

Oyun tek HTML dosyası olmalı ve dışarıdan hiçbir şey yüklememeli. Kontrat, oyundan önce `window.NFT` nesnesini ekler:

```js
{ tokenId, seed, world, sky, planet, accent, moons, ring, speed }
```

Oyun her token'da farklı olsun istiyorsan rastgeleliği `seed`'den üret. Pazar yerleri `localStorage`'ı engelleyebilir; erişimi `try/catch` içine al.

## Testnet'e yüklemek

İçinde yalnızca test ETH'si olan bir cüzdan kullan.

```bash
PRIVATE_KEY=0x... npm run deploy
```

Ayarlar ortam değişkenleridir: `RPC_URL`, `NAME`, `SYMBOL`, `SUPPLY`, `PRICE` (ETH).

## Ana ağdan önce

- Kontrat denetlenmedi.
- Seed tahmin edilebilir. Nadir özellikler para edecekse Pyth Entropy veya Chainlink VRF kullan.
- `seal()` sonrasında oyun değiştirilemez; hata düzeltmek için yeni kontrat gerekir.
