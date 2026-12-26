import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeFunctionData, parseAbi, stringToHex } from 'viem'
import { classify, fieldFor } from '../src/agent.js'
import { loadConfig } from '../src/config.js'
import { checkMessage, checkTransaction, checkTypedData } from '../src/policy.js'

const me = '0x' + 'a1'.repeat(20)
const other = '0x' + 'b2'.repeat(20)
const abi = parseAbi([
  'function mint(uint256)', 'function setApprovalForAll(address,bool)', 'function multicall(bytes[])',
])
const enc = (functionName, args) => encodeFunctionData({ abi, functionName, args })
const msg = (m) => checkMessage(m, { address: me, hosts: ['castle.xyz'] }).action
const siwe = (d, a = me) => stringToHex(`${d} wants you to sign in with your Ethereum account:\n${a}\n\nNonce: 1`)
const tx = (t, o = {}) => checkTransaction({ from: me, to: other, ...t }, { address: me, maxPrice: 0n, sent: 0, maxTx: 5, ...o }).action

test('mesaj imzalari', () => {
  assert.equal(msg(siwe('castle.xyz')), 'allow')
  assert.equal(msg(siwe('app.castle.xyz')), 'allow')
  assert.equal(msg(siwe('opensea.io')), 'block')
  assert.equal(msg(siwe('evilcastle.xyz')), 'block')
  assert.equal(msg(siwe('castle.xyz', other)), 'block')
  assert.equal(msg('Welcome! Nonce 42'), 'allow')
  assert.equal(msg('0x' + 'fe'.repeat(32)), 'block')
})

test('typed data', () => {
  const typed = (primaryType, fields, domain = {}) =>
    checkTypedData({ primaryType, types: { [primaryType]: fields }, domain, message: {} }, { chainId: 4663 }).action
  assert.equal(typed('Permit', []), 'block')
  assert.equal(typed('OrderComponents', []), 'block')
  assert.equal(typed('Login', [{ name: 'spender', type: 'address' }]), 'block')
  assert.equal(typed('Login', [{ name: 'nonce', type: 'uint256' }]), 'allow')
  assert.equal(typed('Login', [], { chainId: 1 }), 'block')
  assert.equal(typed('Quest', [], { verifyingContract: other }), 'ask')
})

test('islemler', () => {
  const mint = enc('mint', [1n])
  const approval = enc('setApprovalForAll', [other, true])
  assert.equal(tx({ data: mint }), 'allow')
  assert.equal(tx({ data: mint, value: '0x1' }), 'block')
  assert.equal(tx({ data: mint }, { contract: me }), 'block')
  assert.equal(tx({ data: mint }, { sent: 5 }), 'block')
  assert.equal(tx({ data: approval }), 'block')
  assert.equal(tx({ data: enc('multicall', [[mint, approval]]) }), 'block')
  assert.equal(tx({ data: '0x' }), 'block')
})

test('dugme ve alan tanima', () => {
  const kinds = {
    'Connect Wallet': 'connect', 'Mint Bot': 'pick', 'Free Mint': 'mint', MINT: 'mint', Verify: 'quest',
    'Follow @castle': 'quest', Disconnect: null, Approve: null, 'Buy now': null, 'Minted 5/10': null, About: null,
  }
  for (const [text, kind] of Object.entries(kinds)) assert.equal(classify(text), kind, text)
  assert.equal(fieldFor('Paste your tweet link'), 'postLink')
  assert.equal(fieldFor('X username'), 'xUsername')
  assert.equal(fieldFor('Wallet address'), 'walletAddress')
  assert.equal(fieldFor('Search'), undefined)
})

test('ayarlar tek anahtar ister', () => {
  assert.throws(() => loadConfig({}), /PRIVATE_KEY/)
  assert.throws(() => loadConfig({ PRIVATE_KEY: 'a'.repeat(64) + ',' + 'b'.repeat(64) }), /PRIVATE_KEY/)
  assert.equal(loadConfig({ PRIVATE_KEY: 'a'.repeat(64) }).chain.id, 4663)
})
