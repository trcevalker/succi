import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {mergeGeometries,mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {SEED} from './nft.js';
export const U={uT:{value:0}};
let seed=SEED;export const R=(a=1,b)=>{seed=(seed*16807)%2147483647;const r=seed/2147483647;return b===undefined?r*a:a+r*(b-a)};
const g=new T.DataTexture(new Uint8Array([95,150,215,255]),4,1,T.RedFormat);g.minFilter=g.magFilter=T.NearestFilter;g.needsUpdate=true;
const CA=`uniform float uT;varying vec3 vW;
vec2 h2(vec2 p){return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453);}
float vor(vec2 p){vec2 i=floor(p),f=fract(p);float a=9.,b=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 o=vec2(x,y);vec2 q=h2(i+o);q=.5+.42*sin(uT*.9+6.28*q);float d=length(o+q-f);if(d<a){b=a;a=d;}else if(d<b)b=d;}return b-a;}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i).x,h2(i+vec2(1,0)).x,f.x),mix(h2(i+vec2(0,1)).x,h2(i+vec2(1,1)).x,f.x),f.y);}
float caus(vec2 p){p+=.35*vec2(sin(p.y*1.3+uT*.6),cos(p.x*1.1+uT*.5));return pow(1.-smoothstep(0.,.2,vor(p*.42)),2.)*(.35+.65*vn(p*.2+uT*.08));}
`;
export function fx(m,o={}){m.onBeforeCompile=s=>{s.uniforms.uT=U.uT;Object.assign(s.uniforms,o.un||{});
 s.vertexShader='uniform float uT;varying vec3 vW;\n'+s.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
 ${o.out?'transformed+=normalize(normal)*'+o.out.toFixed(4)+';':''}
 ${o.sway?`#ifdef USE_INSTANCING
 vec3 ip=instanceMatrix[3].xyz;float hh=transformed.y;transformed.x+=sin(uT*1.6+ip.x*.6+ip.z*.4+hh*1.3)*.075*hh;transformed.z+=cos(uT*1.25+ip.z*.7+hh)*.05*hh;
 #endif`:''}`).replace('#include <project_vertex>',`#include <project_vertex>
 vec4 w4=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 w4=instanceMatrix*w4;
 #endif
 vW=(modelMatrix*w4).xyz;`);
 if(!o.out&&!o.plain)s.fragmentShader=(o.pre||'')+CA+s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+(o.col||'')).replace('#include <opaque_fragment>',`
 vec3 nW=inverseTransformDirection(normal,viewMatrix);
 outgoingLight+=diffuseColor.rgb*vec3(.75,.85,1.25)*caus(vW.xz)*max(nW.y,0.)*${(o.c??.55).toFixed(2)};
 float rim=pow(1.-max(dot(normal,normalize(vViewPosition)),0.),3.);outgoingLight+=vec3(.42,.3,.95)*rim*${(o.rim??.45).toFixed(2)};
 #include <opaque_fragment>`)};
 m.customProgramCacheKey=()=>JSON.stringify({...o,un:0});return m}
const mc={};
export function mat(c,o={}){const k=c+JSON.stringify({...o,un:0});if(mc[k])return mc[k];const {fxo,...r}=o;return mc[k]=fx(new T.MeshToonMaterial({color:c,gradientMap:g,...r}),fxo)}
const om={};export const outM=(t,sway)=>om[t+''+sway]??=fx(new T.MeshBasicMaterial({color:0x140b30,side:T.BackSide}),{out:t,sway});
export function smooth(geo){let q=geo.clone();for(const k of Object.keys(q.attributes))if(k!='position')q.deleteAttribute(k);q=mergeVertices(q,1e-3);q.computeVertexNormals();return q}
export const G={
 box:(x,y,z,r=.05)=>new RoundedBoxGeometry(x,y,z,2,Math.min(r,x/2.01,y/2.01,z/2.01)),
 cyl:(a,b,h,s=18)=>new T.CylinderGeometry(a,b,h,s),sph:(r,a=20,b=14)=>new T.SphereGeometry(r,a,b),tor:(r,t,a=Math.PI*2)=>new T.TorusGeometry(r,t,8,24,a),
 cap:(r,l)=>new T.CapsuleGeometry(r,l,5,10)};
export function M(geo,m,p=[0,0,0],r=[0,0,0],s){const o=new T.Mesh(geo,m);o.position.set(...p);o.rotation.set(...r);if(s)Array.isArray(s)?o.scale.set(...s):o.scale.setScalar(s);return o}
// Merge a group of static meshes by material and add an ink outline
export function bake(grp,t=.022){grp.updateMatrixWorld(true);const inv=grp.matrixWorld.clone().invert(),by=new Map(),all=[];
 grp.traverse(o=>{if(!o.isMesh)return;let q=(o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone());for(const k of Object.keys(q.attributes))if(!['position','normal'].includes(k))q.deleteAttribute(k);
  const mw=inv.clone().multiply(o.matrixWorld);q.applyMatrix4(mw);if(!by.has(o.material))by.set(o.material,[]);by.get(o.material).push(q);
  if(!o.material.transparent&&!o.userData.noOut)all.push(smooth(q).toNonIndexed())});
 const r=new T.Group();for(const [m,l] of by){const q=new T.Mesh(mergeGeometries(l),m);q.castShadow=!m.transparent;q.receiveShadow=true;r.add(q)}
 if(t&&all.length)r.add(new T.Mesh(mergeGeometries(all),outM(t)));r.position.copy(grp.position);r.rotation.copy(grp.rotation);r.scale.copy(grp.scale);return r}
// Soft-body style tapered tube, rebuilt each frame from control points
export class Tentacle{constructor(par,m,sm,r0=.2,r1=.035,n=26){this.n=n;this.k=9;this.r0=r0;this.r1=r1;const g=this.g=new T.BufferGeometry(),c=(n+1)*this.k;
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(c*3),3));g.setAttribute('normal',new T.BufferAttribute(new Float32Array(c*3),3));
  const ix=[];for(let i=0;i<n;i++)for(let j=0;j<this.k;j++){const a=i*this.k+j,b=i*this.k+(j+1)%this.k;ix.push(a,b,a+this.k,b,b+this.k,a+this.k)}g.setIndex(ix);
  const a=new T.Mesh(g,m),o=new T.Mesh(g,outM(.022));a.castShadow=true;a.frustumCulled=o.frustumCulled=false;par.add(a,o);
  this.s=new T.InstancedMesh(new T.SphereGeometry(1,8,6),sm,(n-4)*2);this.s.frustumCulled=false;par.add(this.s);this.tip=new T.Object3D();par.add(this.tip)}
 set(pts,side){const cv=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)),false,'centripetal'),n=this.n,k=this.k,P=this.g.attributes.position,N=this.g.attributes.normal,v=new T.Vector3(),nn=new T.Vector3(...side),b=new T.Vector3(),m=new T.Matrix4(),q=new T.Vector3();let si=0;
  for(let i=0;i<=n;i++){const u=i/n,t=cv.getTangent(u);cv.getPoint(u,v);nn.addScaledVector(t,-nn.dot(t)).normalize();b.crossVectors(t,nn);const r=i==n?.004:this.r1+(this.r0-this.r1)*Math.pow(1-u,.85);
   for(let j=0;j<k;j++){const a=j/k*6.2832;q.copy(nn).multiplyScalar(Math.cos(a)).addScaledVector(b,Math.sin(a));N.setXYZ(i*k+j,q.x,q.y,q.z);P.setXYZ(i*k+j,v.x+q.x*r,v.y+q.y*r,v.z+q.z*r)}
   if(i>1&&i<n-1&&si<this.s.count)for(const e of[-1,1]){q.copy(nn).multiplyScalar(.86).addScaledVector(b,.5*e);const z=r*.36;m.makeScale(z,z,z).setPosition(v.x+q.x*r,v.y+q.y*r,v.z+q.z*r);this.s.setMatrixAt(si++,m)}}
  P.needsUpdate=N.needsUpdate=true;this.s.instanceMatrix.needsUpdate=true;this.tip.position.copy(v)}}
