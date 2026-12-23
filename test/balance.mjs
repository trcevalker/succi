// Bot that plays the economy: harvests at a realistic rate and buys the best payback.
import * as E from '../src/econ.js';import assert from 'assert';
const s=E.fresh(),seen={};let t=0,last=0,gap=0;const mark=(k)=>{if(!(k in seen))seen[k]=t};
const active=s=>{const [c,r]=E.plots(s.lv.land),w=s.lv.vehicle?2.1:1.1;const pick=E.speed(s)*w/1.45*.6,grow=c*r/E.growTime(s),C=E.cap(s),rate=Math.min(pick,grow);const trip=(s.lv.vehicle?9:11)+C*.07/Math.max(1,C/40);return C/(C/rate+trip)*E.plant(s)};
const inc=s=>active(s)+E.passive(s);const H=+process.argv[2]||40;const rows=[];let nb=0,re=[];
while(t<H*3600){const i0=inc(s);let b=null,bp=1/0;for(const k of E.IDS){s.lv[k]++;const d=inc(s)-i0;s.lv[k]--;const c=E.cost(s,k),p=d>0?c/d+Math.max(0,c-s.coins)/i0*.5:1/0;if(p<bp){bp=p;b=k}}
 if(!b){console.log("STUCK",t/3600,s,i0);process.exit(1)}
 const c=E.cost(s,b),dt=Math.max(.5,(c-s.coins)/i0);t+=dt;gap=Math.max(gap,t-last);last=t;E.earn(s,i0*dt);assert(E.buy(s,b)||s.coins>=0);nb++;
 for(const k of['vehicle','crew','city','crop','tech'])if(s.lv[k])mark('first '+k);const r=E.cityAt(s.lv.city).r;if(r>=6)mark('apartments');if(r>=7)mark('residences');if(r>=9)mark('skyscrapers');
 if(rows.length<=Math.log2(t/60)){rows.push([(t/60).toFixed(0)+'min',E.fmt(i0)+'/s',JSON.stringify(s.lv)])}
 if(E.canRebirth(s)&&E.pearlsFor(s)>=Math.max(10,s.pearls*.6)){re.push((t/3600).toFixed(1)+'h+'+E.pearlsFor(s));E.rebirth(s)}
 assert(isFinite(s.coins)&&isFinite(i0)&&s.coins>=0)}
;for(const r of rows)console.log(...r);for(const k in seen)console.log(k.padEnd(16),(seen[k]/60).toFixed(1)+' min');console.log('buys',nb,'longest wait',gap.toFixed(0)+'s','rebirths',re.length,re.slice(0,12).join(' '),'pearls',s.pearls);
