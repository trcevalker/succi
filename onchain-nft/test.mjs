// node test.mjs [farmink|orbits]   runs everything on a local in-memory chain and writes the results to out/<game>/
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { BrowserProvider } from 'ethers';
import { GAMES, decode, deploy } from './lib.mjs';
import * as lists from '../src/nft.js';

process.chdir(new URL('.', import.meta.url).pathname);
const { network } = createRequire(import.meta.url)('hardhat');
const provider = new BrowserProvider(network.provider, undefined, { cacheTimeout: -1 });
const [owner, alice] = [await provider.getSigner(0), await provider.getSigner(1)];
const which = process.argv[2] || 'farmink', game = GAMES[which], price = 1000n, SUPPLY = 24;
assert.ok(game, `unknown game ${which}`);
const file = game.file, out = `out/${which}`;

const { contract, gas, sizes, chunks } = await deploy(owner, { ...game, maxSupply: BigInt(SUPPLY), price });
console.log({ ...sizes, chunks: chunks.length, totalGas: gas.toString() });
const reverts = (p, name) => assert.rejects(p, e => (e.revert?.name ?? contract.interface.parseError(e.data ?? e.info?.error?.data?.data ?? e.info?.error?.data)?.name) === name, `expected ${name}`);

await reverts(contract.addChunk.staticCall('0x01'), 'AlreadySealed');
await reverts(contract.connect(alice).withdraw.staticCall(), 'OwnableUnauthorizedAccount');
await reverts(contract.mint.staticCall({ value: 1n }), 'WrongPrice');
await reverts(contract.tokenURI(1), 'ERC721NonexistentToken');
for (let i = 0; i < SUPPLY; i++) await (await contract.connect(alice).mint({ value: price })).wait();
await reverts(contract.mint.staticCall({ value: price }), 'SoldOut');
assert.equal(await contract.ownerOf(SUPPLY), alice.address);

mkdirSync(out, { recursive: true });
// The contract's trait names and colours have to match the lists the game itself uses.
function checkFarm({ attributes }, svg, html) {
  const n = Object.fromEntries([...html.matchAll(/(reef|terrain|farmer|cap|crop|gift):(\d+)/g)].map(m => [m[1], +m[2]]));
  const has = c => assert.ok(svg.includes('#' + c.toString(16).padStart(6, '0')), `picture lacks colour ${c.toString(16)}`);
  const reef = lists.REEFS[n.reef], farmer = lists.FARMERS[n.farmer], cap = lists.CAPS[n.cap];
  assert.deepEqual(attributes.map(a => a.value), [reef.n[0], lists.TERRAINS[n.terrain].n[0], farmer.n[0], cap.n[0], lists.CROPS[n.crop], lists.GIFTS[n.gift].n[0]]);
  for (const c of [reef.fog, reef.hemi[0], reef.sand, reef.rock[0], farmer.c[0], cap.c[0]]) has(c);
}
const seen = new Set(), source = readFileSync(file, 'utf8');
for (let id = 1; id <= SUPPLY; id++) {
  const { json, svg, html } = decode(await contract.tokenURI(id));
  assert.equal(json.name, `${game.name} #${id}`);
  if (which === 'farmink') checkFarm(json, svg, html);
  assert.match(html.trimStart(), /^<!DOCTYPE html>/);
  assert.ok(html.includes(`tokenId:"${id}"`));
  const stored = gunzipSync(Buffer.from(html.match(/atob\("([^"]+)"/)[1], 'base64')).toString();
  assert.equal(stored.replace('<!--NFT-->', ''), source.replace('<!--NFT-->', ''), 'the game read back from the chain is the source');
  seen.add(html.match(/seed:"(\d+)"/)[1]);
  writeFileSync(`${out}/${id}.html`, html); writeFileSync(`${out}/${id}.svg`, svg);
  if (id === 1) writeFileSync(`${out}/1.json`, JSON.stringify(json, null, 1));
}
assert.equal(seen.size, SUPPLY);
console.log('tokenURI gas:', (await contract.tokenURI.estimateGas(1)).toString());
await (await contract.withdraw()).wait();
assert.equal(await provider.getBalance(await contract.getAddress()), 0n);
console.log('all checks passed; open ' + out + '/1.html');
process.exit(0);
