// What makes one NFT's farm differ from another. The contract puts window.NFT = {tokenId, seed, reef, terrain, farmer, cap, crop, gift}
// in front of the page; opened without it, the game is the original FARMINK. Order matters: the numbers index these lists,
// and onchain-nft/Farmink.sol holds the same names and colours (checked by onchain-nft/test.mjs).
const N=globalThis.NFT&&globalThis.NFT.reef!==undefined?globalThis.NFT:null;
export const REEFS=[
 {n:['Twilight Reef','Alacakaranlık Resifi'],fog:0x2f1c92,sky:[[.036,.015,.32],[.09,.04,.52],[.62,.36,1.1]],hemi:[0xb9a4ff,0x4a2f80],sun:0xffe6cc,sand:0xc9a27c,rock:[0x5d4a94,0x4c3d82,0x6d5aa6],coral:[0xf0688c,0xf59052,0xd45fd0,0x58c8d8,0xf2c050],ray:[.62,.5,1]},
 {n:['Sunlit Lagoon','Güneşli Lagün'],fog:0x0f6f9e,sky:[[.01,.13,.3],[.03,.3,.5],[.4,.95,1.1]],hemi:[0xa8f0ff,0x2f6a80],sun:0xfff2d0,sand:0xead3a0,rock:[0x4d8296,0x3d6c82,0x6a9aa6],coral:[0xff7f6a,0xffb84a,0xff8fc0,0xfff0c0,0x9a7af0],ray:[.6,1,1]},
 {n:['Ember Vents','Kor Bacaları'],fog:0x5a1a3a,sky:[[.12,.015,.06],[.28,.04,.09],[1,.42,.25]],hemi:[0xffb09a,0x6a2438],sun:0xffd0a0,sand:0x9c6a62,rock:[0x4a2a3a,0x3a2030,0x6a3a42],coral:[0xff5a3c,0xffa030,0xffd050,0xd03a5a,0xf08a6a],ray:[1,.5,.35]},
 {n:['Midnight Abyss','Gece Uçurumu'],fog:0x0c1c58,sky:[[.006,.012,.12],[.015,.04,.24],[.16,.32,.75]],hemi:[0x86a4ff,0x1c2a66],sun:0xc4d8ff,sand:0x7f8bb0,rock:[0x2e3c78,0x243066,0x42528e],coral:[0x40f0e0,0x6a9aff,0xb06aff,0x50ffa0,0xff70d0],ray:[.35,.55,1]},
 {n:['Blossom Garden','Çiçek Bahçesi'],fog:0x9a3f8a,sky:[[.22,.04,.24],[.42,.1,.4],[1.1,.6,.9]],hemi:[0xffc4ee,0x7a3a72],sun:0xffeedd,sand:0xe8bfae,rock:[0x94548e,0x7e447c,0xaa6aa2],coral:[0xff8fb8,0xffc0d8,0xffe08a,0xc88aff,0xff6a8a],ray:[1,.65,.95]},
 {n:['Kelp Forest','Yosun Ormanı'],fog:0x135848,sky:[[.01,.1,.09],[.03,.22,.17],[.45,.9,.5]],hemi:[0xb4f5c4,0x245040],sun:0xfdf6c0,sand:0xb0a070,rock:[0x3f6a5c,0x32574c,0x568070],coral:[0xf2c050,0xe07a40,0xa0e060,0x50c8a0,0xe86a80],ray:[.6,1,.6]}];
export const TERRAINS=[{n:['Flats','Düzlük'],k:.45},{n:['Rolling hills','Tepeler'],k:1},{n:['High ridges','Sarp sırtlar'],k:2.1}];
export const FARMERS=[{n:['Violet','Mor'],c:[0x9a55e0,0x7a3cc4,0xc48bf5]},{n:['Coral','Mercan'],c:[0xf0705a,0xc84c44,0xffa890]},{n:['Mint','Nane'],c:[0x46c89a,0x2f9c7c,0x96f0cc]},{n:['Azure','Gök'],c:[0x4a90e8,0x3268c0,0x98c8ff]},{n:['Golden','Altın'],c:[0xf0b030,0xc88420,0xffe08a]},{n:['Pearl','İnci'],c:[0xe6dcf0,0xb8a8cc,0xffffff]}];
export const CAPS=[{n:['Teal','Turkuaz'],c:[0x2f9c95,0x227a78]},{n:['Red','Kırmızı'],c:[0xd8485a,0xa83248]},{n:['Yellow','Sarı'],c:[0xf5c23c,0xc8922a]},{n:['Navy','Lacivert'],c:[0x34488c,0x24346c]},{n:['White','Beyaz'],c:[0xf4f0ea,0xc4bccc]}];
export const CROPS=['Kelp','Sea Lettuce','Coral Berry','Glow Vine','Moon Algae','Ink Truffle','Ruby Fern','Star Lotus'];
export const GIFTS=[{n:['None','Yok'],d:['','']},{n:['Green Thumb','Bereketli El'],d:['crops grow 20% faster','ürünler %20 hızlı büyür']},{n:['Deep Basket','Derin Sepet'],d:['+25% cargo','+%25 kargo']},{n:['Swift Current','Hızlı Akıntı'],d:['+15% speed','+%15 hız']},{n:['Silver Tongue','Tatlı Dil'],d:['+15% crop prices','+%15 ürün fiyatı']},{n:['Crab Friend','Yengeç Dostu'],d:['crab crew +25%','yengeç ekibi +%25']}];
const at=(a,i)=>a[i]||a[0];
export const ID=N&&String(N.tokenId),SEED=N?1+Number(BigInt(N.seed)%2147483646n):7,GIFT=N?N.gift|0:0,
 reef=at(REEFS,N?.reef),terrain=N?at(TERRAINS,N.terrain):TERRAINS[1],farmer=at(FARMERS,N?.farmer).c,cap=at(CAPS,N?.cap).c;
// the first crop is the token's own; the others follow in the usual order and every crop still comes up once per round
const off=N?N.crop|0:0;export const cropLook=i=>i-i%8+(i+off)%8;
export const label=l=>{const k=l=='tr'?1:0,g=GIFTS[GIFT];return`${k?'Çiftlik':'Farm'} #${ID}  ·  ${reef.n[k]}`+(GIFT?`  ·  ${g.n[k]}: ${g.d[k]}`:'')};
