import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { ContractFactory } from 'ethers';
import solc from 'solc';

const require = createRequire(import.meta.url);
const CHUNK = 24000; // a contract's code may be at most 24,576 bytes
const MARK = '<!--NFT-->';

/** The games that can be deployed. */
export const GAMES = {
  farmink: { contract: 'Farmink', file: new URL('../index.html', import.meta.url), name: 'FARMINK', symbol: 'FARMINK' },
  orbits: { contract: 'TwoOrbits', file: new URL('./game.html', import.meta.url), name: 'Two Orbits', symbol: 'ORBIT' },
};

export function compile(name) {
  const input = {
    language: 'Solidity',
    sources: Object.fromEntries(['OnchainGame', name].map(n => [`${n}.sol`, { content: readFileSync(new URL(`./${n}.sol`, import.meta.url), 'utf8') }])),
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', viaIR: true, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input), { import: p => ({ contents: readFileSync(require.resolve(p), 'utf8') }) }));
  const problems = (out.errors || []).filter(e => e.severity === 'error');
  if (problems.length) throw new Error(problems.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts[`${name}.sol`][name];
  return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}

/** Turns a self-contained HTML file into the pieces the contract stores. */
export function pack(file) {
  let html = readFileSync(file, 'utf8');
  // the token's data has to be there before the game's own scripts run
  if (!html.includes(MARK)) {
    if (!/<head[^>]*>/i.test(html)) throw new Error(`${file}: needs a <head> or a ${MARK} marker`);
    html = html.replace(/<head[^>]*>/i, m => m + MARK);
  }
  const gz = gzipSync(html, { level: 9 });
  // the contract writes window.NFT first; this unpacks the game, hands it over and replaces the page
  const tail = `</head><body><script>(async()=>{const n=window.NFT,b=Uint8Array.from(atob("${gz.toString('base64')}"),c=>c.charCodeAt(0)),`
    + `t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text(),`
    + `h=t.replace("${MARK}",()=>"<script>window.NFT="+JSON.stringify(n)+"<\\/script>");`
    + `document.open();document.write(h);document.close()})()</script></body></html>`;
  // encoded twice: once for the HTML data URI, once for the JSON data URI around it
  const stored = Buffer.from(Buffer.from(tail).toString('base64') + '"}').toString('base64');
  const chunks = [];
  for (let i = 0; i < stored.length; i += CHUNK) chunks.push(Buffer.from(stored.slice(i, i + CHUNK)));
  return { chunks, sizes: { html: Buffer.byteLength(html), gzip: gz.length, stored: stored.length } };
}

export async function deploy(signer, { contract: type, file, name, symbol, maxSupply, price, log = () => {} }) {
  const { abi, bytecode } = compile(type);
  const { chunks, sizes } = pack(file);
  log(`game: ${sizes.html} bytes, gzip ${sizes.gzip}, stored ${sizes.stored} in ${chunks.length} chunk(s)`);
  const contract = await new ContractFactory(abi, bytecode, signer).deploy(name, symbol, maxSupply, price);
  let gas = (await contract.deploymentTransaction().wait()).gasUsed;
  const address = await contract.getAddress();
  log(`contract: ${address}`);
  for (const [i, c] of chunks.entries()) {
    gas += (await (await contract.addChunk(c)).wait()).gasUsed;
    log(`chunk ${i + 1}/${chunks.length}`);
  }
  gas += (await (await contract.seal()).wait()).gasUsed;
  log(`sealed. total gas: ${gas}`);
  return { contract, address, gas, sizes, chunks };
}

export function decode(uri) {
  const json = JSON.parse(Buffer.from(uri.split(',')[1], 'base64').toString());
  const part = u => Buffer.from(u.split(',')[1], 'base64').toString();
  return { json, svg: part(json.image), html: part(json.animation_url) };
}
