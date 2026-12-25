import {farmer,cap as capC} from './nft.js';import * as T from 'three';import {G,M,mat,bake,Tentacle,outM,R} from './kit.js';
const S=Math.sin,C=Math.cos,PI=Math.PI;
const steel=mat(0x8391a8),dark=mat(0x3c4358),rub=mat(0x2b2c3e),wood=mat(0x9a6238),wood2=mat(0x7c4b2c),brass=mat(0xd59a3c),orange=mat(0xe0713a),paint=mat(0xb0603a,{name:'paint'}),paint2=mat(0xc87a50,{name:'paint2'}),leather=mat(0x8a5a34),
 lampM=new T.MeshBasicMaterial({color:new T.Color(2.6,2.2,1.3)}),glass=mat(0x9fdcf2,{emissive:0x2a6a8a});
export const mats={paint,paint2,steel,dark,rub,wood,wood2,brass,orange,leather,lampM,glass};
function track(par,z,L=2.5,rad=.42,n=30){const im=new T.InstancedMesh(G.box(.2,.09,.62,.03),rub,n),io=new T.InstancedMesh(im.geometry,outM(.02),n);im.castShadow=true;par.add(im,io);im.frustumCulled=io.frustumCulled=false;
 const s=L-2*rad,per=2*s+2*PI*rad,m=new T.Matrix4(),e=new T.Euler();
 return d=>{for(let i=0;i<n;i++){let u=(((i/n*per+d)%per)+per)%per,x,y,a;if(u<s){x=-s/2+u;y=rad;a=0}else if(u<s+PI*rad){a=(u-s)/rad;x=s/2+S(a)*rad;y=C(a)*rad}else if(u<2*s+PI*rad){x=s/2-(u-s-PI*rad);y=-rad;a=PI}else{a=PI+(u-2*s-PI*rad)/rad;x=-s/2+S(a)*rad;y=C(a)*rad}
  m.makeRotationFromEuler(e.set(0,0,-a)).setPosition(x,y+rad+.05,z);im.setMatrixAt(i,m);io.setMatrixAt(i,m)}im.instanceMatrix.needsUpdate=io.instanceMatrix.needsUpdate=true}}
const wheel=(r,w=.36)=>{const g=new T.Group();g.add(M(G.cyl(r,r,w,20),dark,[0,0,0],[PI/2,0,0]),M(G.cyl(r*.62,r*.62,w+.06,16),steel,[0,0,0],[PI/2,0,0]),M(G.cyl(r*.2,r*.2,w+.14,10),orange,[0,0,0],[PI/2,0,0]));for(let i=0;i<5;i++)g.add(M(G.cyl(.03,.03,w+.12,6),dark,[C(i*1.257)*r*.42,S(i*1.257)*r*.42,0],[PI/2,0,0]));return g};
export function rover(){const root=new T.Group(),body=new T.Group();root.add(body);const s=new T.Group();
 s.add(M(G.box(2.3,.34,1.15),dark,[0,.62,0]),M(G.box(1.15,.72,1.12,.14),paint,[.78,1.1,0]),M(G.box(.1,.5,.8),dark,[1.36,1.08,0]));
 for(let i=0;i<5;i++)s.add(M(G.box(.07,.05,.72,.02),steel,[1.42,.9+i*.09,0]));
 s.add(M(G.box(.85,.14,.6,.06),paint2,[.75,1.48,0]),M(G.cyl(.07,.07,.75,10),steel,[.55,1.75,-.42]),M(G.cyl(.1,.08,.14,10),dark,[.55,2.12,-.42]));
 for(const z of[-.46,.46])s.add(M(G.sph(.2),steel,[1.33,1.42,z]),M(G.cyl(.15,.15,.06,18),lampM,[1.52,1.42,z],[0,0,PI/2]));
 for(const z of[-.92,.92]){s.add(M(G.box(2.7,.1,.74,.04),steel,[0,1.02,z]),M(G.box(1.5,.3,.2),steel,[0,.5,z*1.08]))}
 s.add(M(G.box(.95,.5,1.05,.1),dark,[-.55,.98,0]),M(G.box(.25,.95,1,.12),leather,[-1.0,1.4,0]),M(G.cyl(.035,.035,.55,8),steel,[.1,1.5,0],[0,0,.5]),M(G.tor(.25,.035),dark,[-.03,1.75,0],[0,PI/2-.0,0]),M(G.cyl(.025,.025,.4,6),steel,[.05,1.45,.42]),M(G.sph(.07),mat(0xe84545),[.05,1.68,.42]));
 body.add(bake(s));const wh=[];for(const z of[-.92,.92])for(const [x,r]of[[-.83,.34],[.83,.34],[-.28,.2],[.28,.2]]){const w=bake(wheel(r,.44));w.position.set(x,r==.2?.27:.47,z);w.userData.r=r;root.add(w);wh.push(w)}
 const tr=[track(root,-.92),track(root,.92)];
 // front harvester: curved blade + spinning reel
 const bl=new T.Group(),b=new T.Group();const seg=7;for(let i=0;i<seg;i++){const a=-.85+i*.27;b.add(M(G.box(.09,.2,3.1,.03),i%6==0?dark:steel,[.42-C(a)*.5,.5+S(a)*.55,0],[0,0,-a*.9]))}
 for(const z of[-1.53,1.53])b.add(M(G.box(.8,.85,.09,.04),paint,[.2,.45,z]));for(let i=0;i<9;i++)b.add(M(new T.ConeGeometry(.08,.5,6),steel,[.55,.1,-1.36+i*.34],[0,0,-PI/2]));
 for(const z of[-.6,.6])b.add(M(G.cyl(.07,.07,.8,8),steel,[-.35,.55,z],[0,0,PI/2-.2]));bl.add(bake(b));
 const reel=new T.Group();reel.add(M(G.cyl(.06,.06,3,8),dark,[0,0,0],[PI/2,0,0]));for(let i=0;i<5;i++){const a=i/5*2*PI;reel.add(M(G.box(.1,.06,2.9,.02),mat(0xf0b04a),[C(a)*.34,S(a)*.34,0],[0,0,a]));for(const z of[-1.3,0,1.3])reel.add(M(G.box(.34,.04,.04,.01),steel,[C(a)*.17,S(a)*.17,z],[0,0,a]))}
 const rl=bake(reel);rl.position.set(.42,.72,0);bl.add(rl);bl.position.set(1.75,.05,0);root.add(bl);
 const oct=octo();oct.g.position.set(-.5,1.2,0);body.add(oct.g);
 const L=new T.SpotLight(0xffe0a0,38,15,.55,.8,1.2);L.position.set(.6,2.6,0);L.target.position.set(8,0,0);root.add(L,L.target);
 return{root,body,bl,rl,oct,update(d,t,dt,st){tr[0](d*1);tr[1](d*1);for(const w of wh)w.rotation.z=-d/w.userData.r;rl.rotation.z=-st.reel;body.position.y=S(t*17)*.008+S(d*3)*.02*Math.min(1,Math.abs(st.v));body.rotation.z=st.pitch;body.rotation.x=st.roll;oct.update(t,st)}}}
export function octo(){const g=new T.Group(),skin=mat(farmer[0]),skinD=mat(farmer[1]),pink=mat(0xf0a0d8,{fxo:{c:.2}});const s=new T.Group();
 const pr=[[0,1.02],[.3,1.0],[.52,.86],[.63,.6],[.62,.3],[.5,.02],[.42,-.2],[.44,-.45],[.5,-.7],[.46,-.95],[0,-1]].map(p=>new T.Vector2(p[0]||.001,p[1])).reverse();
 const cv=new T.SplineCurve(pr);const hg=new T.LatheGeometry(cv.getPoints(30),26);const head=new T.Group();
 head.add(M(hg,skin,[0,1.1,0]));for(let i=0;i<14;i++){const a=R(6.28),y=R(.1,.7),r=.61*(1-Math.max(0,y-.45)*.55);const q=M(G.sph(R(.03,.07),8,6),mat(farmer[2]),[C(a)*r,1.1+y,S(a)*r],[0,-a,0],[.35,1,1]);q.userData.noOut=1;head.add(q)}
 // snout drape
 for(const [z,l]of[[-.24,.42],[0,.55],[.24,.42]])head.add(M(G.cap(.13,l),skin,[.5,.95-l*.2,z],[z*.5,0,.2]));
 // goggles
 head.add(M(G.tor(.6,.06),leather,[0,1.42,0],[PI/2,0,0],[1,1,1.7]));
 for(const z of[-.27,.27]){head.add(M(G.cyl(.27,.24,.2,22),brass,[.58,1.42,z],[0,0,-PI/2]),M(G.tor(.25,.05),leather,[.69,1.42,z],[0,PI/2,0]),M(G.sph(.225),glass,[.62,1.42,z],[0,0,0],[.55,1,1]));
  const p=M(G.sph(.1),mat(0x1a1238,{fxo:{c:0,rim:0}}),[.735,1.41,z*.92],[0,0,0],[.3,1.15,1]),h=M(G.sph(.04),new T.MeshBasicMaterial({color:0xffffff}),[.765,1.48,z*.92+.05]);p.userData.noOut=h.userData.noOut=1;head.add(p,h)}
 // backwards cap
 const cap=mat(capC[0]),capD=mat(capC[1]);head.add(M(new T.SphereGeometry(.72,24,10,0,6.2832,0,PI*.5),cap,[-.04,1.62,0],[0,0,.12],[1,.86,1]),M(G.cyl(.73,.73,.09,24),capD,[-.04,1.62,0],[0,0,.12]),M(G.cyl(.42,.42,.06,20),capD,[-.72,1.52,0],[0,0,.3],[1.2,1,1.05]),M(G.sph(.07),orange,[-.1,2.21,0]));
 head.add(M(G.cyl(.17,.17,.03,18),mat(0xffcb45),[.52,2.0,0],[0,0,-.95]));
 const hb=bake(head);g.add(hb);
 s.add(M(G.cyl(.5,.6,.62,20),mat(0x4a6fb0),[0,.3,0]),M(G.box(.12,.42,.55,.05),mat(0x5a80c4),[.5,.42,0],[0,0,.12]));for(const z of[-.3,.3])s.add(M(G.box(1.02,.09,.13,.03),mat(0x5a80c4),[.02,.72,z]),M(G.cyl(.06,.06,.05,10),brass,[.54,.62,z*.75],[0,0,PI/2]));g.add(bake(s));
 const t=[];for(let i=0;i<7;i++)t.push(new Tentacle(g,i%2?skin:skin,pink,.19,.05));
 const sick=new T.Group();sick.add(M(G.cyl(.05,.06,.5,10),wood,[0,0,0]),M(G.cyl(.065,.065,.07,10),brass,[0,.25,0]));const sh=new T.Shape();sh.moveTo(-.05,.26);sh.bezierCurveTo(-.2,.95,.55,1.2,.88,.5);sh.bezierCurveTo(.5,.9,.1,.75,.07,.26);const am=M(new T.ExtrudeGeometry(sh,{depth:.035,bevelSize:.012,bevelThickness:.012,bevelSegments:1,curveSegments:14}),mat(0xd4e2f0));sick.add(am);const sk=bake(sick);sk.scale.setScalar(1.1);t[2].tip.add(sk);
 const lan=new T.Group();lan.add(M(G.cyl(.16,.16,.05,12),brass,[0,-.18,0]),M(G.cyl(.13,.13,.05,12),brass,[0,-.52,0]),M(G.sph(.15),new T.MeshBasicMaterial({color:new T.Color(.35,1.25,1.0)}),[0,-.35,0]),M(G.tor(.09,.018),brass,[0,-.1,0]));const ln=bake(lan);t[3].tip.add(ln);const pl=new T.PointLight(0x60ffd0,1.6,4,1.6);pl.position.y=-.35;t[3].tip.add(pl);
 return{g,walk(T0,d,o){this.update(T0,o);g.position.y=.72+Math.abs(S(d*3))*.09+o.hop*.5;const L=(k,x,z,ph)=>{const a=d*3+ph,f=C(a)*.42*Math.min(1,o.v),u=Math.max(0,S(a))*.32*Math.min(1,o.v),y=-g.position.y+.1;t[k].set([[x*.5,.2,z*.5],[x*.95,.12,z*.95],[x*1.35+f*.5,-.25+u*.5,z*1.3],[x*1.6+f,y+u,z*1.55],[x*1.95+f*1.1,y-.02+u*1.2,z*1.75]],[0,-1,0])};L(0,.55,.5,0);L(1,.55,-.5,PI);L(4,-.5,.6,PI);L(5,-.5,-.6,0);L(6,-.75,.05,PI/2)},update(T0,o){const w=a=>S(T0*2.1+a),v=o.v,st=o.steer,sw=o.swing;hb.rotation.z=-.02+S(T0*3.2)*.018-o.pitch*2;hb.rotation.x=-st*.1+S(T0*1.7)*.02;hb.rotation.y=-st*.22+o.look;const sq=1+S(T0*3.2)*.012+o.hop*.08;hb.scale.set(2-sq,sq,2-sq);g.position.y=1.2+o.hop*.35;
  t[0].set([[.2,.2,.35],[.35,.12,.66],[.62,.42,.5],[.52,.6+st*.12,.24],[.42,.72+st*.1,.12],[.44,.62,.02]],[0,-1,0]);
  t[1].set([[.2,.2,-.35],[.3,.1,-.7],[.6,.4,-.5],[.52,.6-st*.12,-.24],[.42,.72-st*.1,-.14],[.44,.62,-.04]],[0,-1,0]);
  t[2].set([[0,.3,.4],[-.05,.25,.95],[.15+sw*.3,.75-sw*.1,1.35],[.1+sw*.6,1.35+.05*w(0)-sw*.5,1.45],[.3+sw*.7,1.75+.08*w(1)-sw*.9,1.4],[.36+sw*.8,1.95+.08*w(1)-sw*1.1,1.38]],[1,0,0]);sk.rotation.set(.1,-.3,-.1+.1*w(1)-sw*1.7);
  t[3].set([[-.1,.3,-.4],[-.15,.3,-.95],[-.1,.85,-1.3],[-.05,1.4+.06*w(2),-1.3],[.12,1.72+.07*w(3),-1.22+.04*w(2)],[.3,1.6+.07*w(3),-1.2]],[1,0,0]);ln.rotation.z=.12*w(2.5)-v*.04;
  for(const [i,z]of[[4,1],[5,-1]])t[i].set([[-.2,.15,.4*z],[-.35,.2,.85*z],[-.5,-.15,1.2*z],[-.55-v*.03,-.55,1.42*z+.05*w(i)],[-.45,-.78+.05*w(i),1.62*z],[-.22,-.66+.05*w(i+1),1.68*z],[-.25,-.5,1.6*z]],[0,-.2,-z]);
  t[6].set([[-.35,.2,0],[-.75,.35,.1],[-.95,.75,.2+.08*w(1)],[-1.15-v*.03,1.1,.3+.12*w(1.5)],[-1.4-v*.05,1.2+.1*w(2),.3+.16*w(2)],[-1.52,1.02+.12*w(2.3),.25+.16*w(2.4)]],[-1,0,0])}}}
export function trailer(){const root=new T.Group(),s=new T.Group();s.add(M(G.box(2.5,.12,1.9),dark,[0,.72,0]),M(G.box(1.15,.1,.12),steel,[1.75,.66,0]));
 for(const z of[-.92,.92]){for(let i=0;i<3;i++)s.add(M(G.box(2.46,.25,.09,.03),i==2?paint:i%2?wood2:wood,[0,.93+i*.27,z]));for(const x of[-1.18,0,1.18])s.add(M(G.box(.12,.92,.16,.03),steel,[x,1.18,z*1.02]))}
 for(const x of[-1.2,1.2])for(let i=0;i<3;i++)s.add(M(G.box(.09,.25,1.8,.03),i%2?wood:wood2,[x,.93+i*.27,0]));root.add(bake(s));const wh=[];for(const z of[-1.08,1.08]){const w=bake(wheel(.5,.3));w.position.set(-.1,.5,z);root.add(w);wh.push(w)}
 return{root,wh}}
export function crab(){const root=new T.Group(),s=new T.Group(),red=mat(0xe0583c);s.add(M(G.sph(.42),red,[0,.38,0],[0,0,0],[1,.62,1.15]),M(G.sph(.4),brass,[.02,.78,0]),M(G.tor(.25,.06),brass,[.33,.8,0],[0,PI/2,0]),M(G.sph(.24),glass,[.3,.8,0],[0,0,0],[.5,1,1]),M(G.cyl(.08,.1,.14,8),brass,[0,1.2,0]));for(const z of[-1,1])s.add(M(G.cyl(.12,.12,.12,12),brass,[0,.8,.4*z],[PI/2,0,0]));root.add(bake(s));
 const legs=[],lm=G.cap(.045,.34);for(let i=0;i<6;i++){const z=i<3?1:-1,l=new T.Group();l.add(M(lm,red,[0,.05,.22*z],[1.1*z,0,0]),M(lm,red,[0,-.13,.46*z],[-.5*z,0,0]));const b=bake(l,.018);b.position.set((i%3-1)*.22,.32,.32*z);root.add(b);legs.push(b)}
 const cl=[];for(const z of[-1,1]){const l=new T.Group();l.add(M(lm,red,[.2,.05,0],[0,0,-1.2]),M(G.sph(.17),red,[.45,.12,0],[0,0,0],[1.2,.8,.7]),M(new T.ConeGeometry(.07,.25,8),red,[.65,.2,0],[0,0,-1.3]),M(new T.ConeGeometry(.06,.2,8),red,[.64,.06,0],[0,0,-1.8]));const b=bake(l,.018);b.position.set(.25,.4,.4*z);root.add(b);cl.push(b)}
 const c=bake((()=>{const q=new T.Group();q.add(M(G.cap(.14,.4),mat(0x5a3a6e),[0,1.45,0],[PI/2,0,0]));return q})());root.add(c);
 return{root,c,anim(d,t){legs.forEach((l,i)=>{l.rotation.x=S(d*9+i*2.1)*.22;l.rotation.y=C(d*9+i*2.1)*.3});cl.forEach((l,i)=>l.rotation.z=(c.visible?.9:.2)+S(t*5+i)*.08)}}}
export function puffer(){const s=new T.Group(),y=mat(0xf2b84a);s.add(M(G.sph(.5),y),M(G.sph(.46),mat(0xfff0d0),[.03,-.09,0]),M(new T.ConeGeometry(.25,.45,4),orange,[-.62,0,0],[0,0,-PI/2],[1,1,.3]),M(G.cyl(.62,.66,.05,20),mat(0xd9b060),[0,.4,0]),M(G.cyl(.32,.38,.28,16),mat(0xd9b060),[0,.54,0]),M(G.cyl(.375,.385,.08,16),mat(0xb04040),[0,.45,0]),M(G.sph(.07),orange,[.5,-.06,0]));
 for(const z of[-1,1])s.add(M(G.sph(.14),mat(0xffffff),[.36,.12,.25*z]),M(G.sph(.075),mat(0x1a1238),[.48,.12,.28*z]),M(new T.ConeGeometry(.16,.32,4),orange,[-.05,-.05,.58*z],[PI/2*z,0,0],[.9,1,.3]));
 for(let i=0;i<26;i++){const a=i*2.4,h=1-2*(i+.5)/26;if(h>.45)continue;const r=Math.sqrt(1-h*h),v=new T.Vector3(C(a)*r,h,S(a)*r);if(v.x>.6)continue;const q=M(new T.ConeGeometry(.035,.14,5),orange,v.clone().multiplyScalar(.53).toArray());q.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v);s.add(q)}return bake(s)}
export function drone(){const s=new T.Group();s.add(M(G.cap(.28,.5),mat(0xb8c8dc),[0,0,0],[0,0,PI/2]),M(G.cyl(.2,.24,.14,16),dark,[.52,0,0],[0,0,-PI/2]),M(G.sph(.15),new T.MeshBasicMaterial({color:new T.Color(.6,2.2,2.8)}),[.56,0,0]),M(G.box(.3,.34,.06),orange,[-.35,.32,0]));for(const z of[-1,1])s.add(M(G.cyl(.15,.15,.3,14),dark,[-.15,0,.42*z],[0,0,PI/2]),M(G.tor(.15,.035),orange,[.0,0,.42*z],[0,PI/2,0]));return bake(s)}

export function basket(){const s=new T.Group();s.add(M(G.cyl(.62,.48,.8,16),mats.wood,[0,.4,0]),M(G.tor(.62,.07),mats.wood2,[0,.8,0],[PI/2,0,0]),M(G.tor(.56,.05),mats.wood2,[0,.45,0],[PI/2,0,0]),M(G.cyl(.55,.55,.04,16),mats.dark,[0,.74,0]));return bake(s)}
