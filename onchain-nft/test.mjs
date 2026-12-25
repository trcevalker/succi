// node test.mjs [game.html]   runs everything on a local in-memory chain and writes the results to out/
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { BrowserProvider } from 'ethers';
import { decode, deploy, pack } from './lib.mjs';

process.chdir(new URL('.', import.meta.url).pathname);
const { network } = createRequire(import.meta.url)('hardhat');
const provider = new BrowserProvider(network.provider, undefined, { cacheTimeout: -1 });
const [owner, alice] = [await provider.getSigner(0), await provider.getSigner(1)];
const file = process.argv[2] || 'game.html', price = 1000n;

const { contract, gas, sizes, chunks } = await deploy(owner, { file, name: 'Two Orbits', symbol: 'ORBIT', maxSupply: 12n, price });
console.log({ ...sizes, chunks: chunks.length, totalGas: gas.toString() });
const reverts = (p, name) => assert.rejects(p, e => (e.revert?.name ?? contract.interface.parseError(e.data ?? e.info?.error?.data?.data ?? e.info?.error?.data)?.name) === name, `expected ${name}`);

await reverts(contract.addChunk.staticCall('0x01'), 'AlreadySealed');
await reverts(contract.connect(alice).withdraw.staticCall(), 'OwnableUnauthorizedAccount');
await reverts(contract.mint.staticCall({ value: 1n }), 'WrongPrice');
await reverts(contract.tokenURI(1), 'ERC721NonexistentToken');
for (let i = 0; i < 12; i++) await (await contract.connect(alice).mint({ value: price })).wait();
await reverts(contract.mint.staticCall({ value: price }), 'SoldOut');
assert.equal(await contract.ownerOf(12), alice.address);

mkdirSync('out', { recursive: true });
const seen = new Set(), source = readFileSync(file, 'utf8');
for (let id = 1; id <= 12; id++) {
  const { json, svg, html } = decode(await contract.tokenURI(id));
  assert.equal(json.name, `Two Orbits #${id}`);
  assert.equal(json.attributes.length, 4);
  assert.match(html.trimStart(), /^<!DOCTYPE html>/);
  assert.ok(html.includes(`tokenId:"${id}"`));
  const game = gunzipSync(Buffer.from(html.match(/atob\("([^"]+)"/)[1], 'base64')).toString();
  assert.equal(game.replace('<!--NFT-->', ''), source.replace('<!--NFT-->', ''), 'the game read back from the chain is the source');
  seen.add(html.match(/seed:"(\d+)"/)[1]);
  writeFileSync(`out/${id}.html`, html); writeFileSync(`out/${id}.svg`, svg);
  if (id === 1) writeFileSync('out/1.json', JSON.stringify(json, null, 1));
}
assert.equal(seen.size, 12);
console.log('tokenURI gas:', (await contract.tokenURI.estimateGas(1)).toString());
await (await contract.withdraw()).wait();
assert.equal(await provider.getBalance(await contract.getAddress()), 0n);
console.log('all checks passed; open out/1.html');
process.exit(0);
