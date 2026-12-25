// Pure economy: no rendering, so it can be simulated in node (see test/balance.mjs)
export const UPS={land:[30,1.7],crop:[300,7.5],grow:[70,1.75],crew:[220,1.75],vehicle:[130,5],cargo:[45,1.75],market:[110,1.9],city:[900,1.215],tech:[2500,2.5]};
export const IDS=Object.keys(UPS);
export const fresh=()=>({coins:0,run:0,total:0,pearls:0,rebirths:0,qi:0,qn:0,lv:Object.fromEntries(IDS.map(k=>[k,0]))});
export const cost=(s,k)=>Math.floor(UPS[k][0]*Math.pow(UPS[k][1],s.lv[k]));
// field: 8x2 plots growing to 34x10, afterwards every level enriches the soil instead
export const MAXC=34,MAXR=10,LANDN=21;
export function plots(n){let c=8,r=2;for(let i=0;i<Math.min(n,LANDN);i++){if(i%5==1||i%5==3)r<MAXR?r++:c=Math.min(MAXC,c+2);else c<MAXC?c=Math.min(MAXC,c+2):r=Math.min(MAXR,r+1)}return[c,r]}
// s.gift: the NFT's perk, see GIFTS in nft.js (0 or missing: none)
export const growTime=s=>Math.max(4,24*Math.pow(.92,s.lv.grow))*(s.gift==1?.8:1);
export const all=s=>(1+.25*s.lv.tech)*Math.pow(1.04,s.lv.tech)*(1+.1*s.pearls);
export const plant=s=>4*Math.pow(2.2,s.lv.crop)*Math.pow(1.05,s.lv.land)*Math.pow(1.04,Math.max(0,s.lv.grow-22))*Math.pow(1.2,s.lv.vehicle)*Math.pow(1.08,s.lv.market)*(1+.02*s.lv.city)*all(s)*(s.gift==4?1.15:1);
export const cap=s=>Math.round(12*Math.pow(1.32,Math.min(s.lv.cargo,14))*(1+.15*Math.max(0,s.lv.cargo-14))*(s.gift==2?1.25:1));
export const crewRate=s=>s.lv.crew?.22*Math.pow(s.lv.crew,1.15)*(s.gift==5?1.25:1):0;               // plants per second
export const rent=s=>{const L=s.lv.city;return L?9*(Math.pow(1.16,L)-1)/.16*all(s):0};
export const passive=s=>crewRate(s)*plant(s)+rent(s);
export const pearlsFor=s=>Math.floor(5*Math.pow(Math.max(0,Math.log10(1+s.run)-8),1.7));
export const canRebirth=s=>s.run>=1e9;
export function earn(s,v){s.coins+=v;s.run+=v;s.total+=v}
export function buy(s,k){const c=cost(s,k);if(!(s.coins>=c))return false;s.coins-=c;s.lv[k]++;return true}
export function rebirth(s){if(!canRebirth(s))return 0;const p=pearlsFor(s),n=fresh();Object.assign(s,{...n,total:s.total,pearls:s.pearls+p,rebirths:s.rebirths+1,qi:s.qi,qn:0});return p}
export const speed=s=>(s.lv.vehicle?Math.min(8.5,4.6+.35*(s.lv.vehicle-1)):3.6)*(s.gift==3?1.15:1);
// city: each pass visits more lots and raises them to the next building type
export const LOTS=63;export const round=r=>Math.min(LOTS,4+4*r);
export function cityAt(L){let r=0;while(L>round(r)){L-=round(r);r++}return{r,k:L,n:r?Math.max(round(r-1),L):L}} // k lots already at tier r, the others at r-1
export const pop=s=>{const c=cityAt(s.lv.city);const p=t=>t<0?0:Math.round(3*Math.pow(2.1,t));return c.k*p(c.r)+Math.max(0,c.n-c.k)*p(c.r-1)};
export const rankOf=s=>Math.log10(1+s.total)/1.5;
const SU=['','K','M','B','T'];
export function fmt(n){if(!isFinite(n))return'∞';if(n<1000)return n<10&&n%1?n.toFixed(1):String(Math.floor(n));let e=Math.floor(Math.log10(n)/3);let v=n/Math.pow(1000,e);if(v>=999.5){v/=1000;e++}const x=e-5,u=e<5?SU[e]:String.fromCharCode(97+Math.floor(x/26))+String.fromCharCode(97+x%26);return(v<10?v.toFixed(2):v<100?v.toFixed(1):v.toFixed(0))+u}
// endless quests: a tutorial first, then generated goals that scale with progress
const TUT=[['harvest',8],['sell',12],['land',1],['cargo',1],['vehicle',1],['crop',1],['crew',1],['city',1],['tech',1],['city',4]];
export function quest(s){const i=s.qi;if(i<TUT.length)return{k:TUT[i][0],n:TUT[i][1],r:[25,30,40,60,120,150,200,300,600,1500][i]};const j=i-TUT.length,k=['harvest','city','sell','land','market','crop','city','vehicle'][j%8],n=k=='harvest'||k=='sell'?60+20*j:k=='city'?3:1;return{k,n,r:Math.floor(plant(s)*40+passive(s)*45)}}
