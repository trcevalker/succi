// Bundles everything into one self-contained index.html
import {build} from 'esbuild';import fs from 'fs';
const r=await build({entryPoints:['src/main.js'],bundle:true,minify:true,write:false,format:'iife'});
const b=f=>fs.readFileSync('src/'+f).toString('base64');
let h=fs.readFileSync('src/index.html','utf8').replace('%LILITA%',()=>b('lilita.woff2')).replaceAll('%NUNEXT%',()=>b('nunito-ext.woff2')).replaceAll('%NUNITO%',()=>b('nunito.woff2'));
h=h.replace('%JS%',()=>r.outputFiles[0].text.replace(/<\/script/g,'<\\/script'));
fs.writeFileSync('index.html',h);console.log('index.html',(h.length/1024|0)+'KB');
