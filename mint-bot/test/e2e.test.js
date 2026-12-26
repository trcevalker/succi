// Gercek Chromium + yerel zincir: baglan, imzala, gorevleri yap, link gonder, mint et.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import ganache from 'ganache'
import { createPublicClient, createWalletClient, defineChain, http as viemHttp, parseEther, verifyMessage } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { runBot } from '../src/bot.js'
import { writeReport } from '../src/report.js'

const KEY = '0x' + '11'.repeat(32)
const account = privateKeyToAccount(KEY)
// Her cagrida Transfer(0, msg.sender, 1) yayan en kucuk kontrat.
const RUNTIME = '60013360007fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef60006000a400'
const BYTECODE = '0x602c600c600039602c6000f3' + RUNTIME

let rpc, site, social, dir, chain, contract
const seen = {}
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)))

const html = (socialUrl) => `<!doctype html><body>
<button id=c>Connect Wallet</button><div id=m></div>
<ul id=q hidden>
 <li>Daily visit <button id=v>Verify</button></li>
 <li>Follow us <a id=f href="${socialUrl}">Follow</a></li>
 <li>Share <input id=l placeholder="Paste your tweet link"><button id=s>Submit</button></li>
</ul><button id=mint disabled>Free Mint</button>
<script>
const $=(i)=>document.getElementById(i), done=new Set(); let w, me
const ok=(k)=>{done.add(k); if(done.size===3) $('mint').disabled=false}
addEventListener('eip6963:announceProvider',e=>w=e.detail); dispatchEvent(new Event('eip6963:requestProvider'))
$('c').onclick=()=>{ $('m').innerHTML='<button id=p>'+w.info.name+'</button>'; $('p').onclick=async()=>{
  $('m').innerHTML=''; [me]=await w.provider.request({method:'eth_requestAccounts'})
  const text=location.hostname+' wants you to sign in with your Ethereum account:\\n'+me+'\\n\\nNonce: 7'
  const sig=await w.provider.request({method:'personal_sign',params:[text,me]})
  const bad=await w.provider.request({method:'eth_sendTransaction',params:[{from:me,to:'${contract}',data:'0xa22cb465'+'0'.repeat(128)}]}).then(()=>'signed',e=>e.code)
  await fetch('/log',{method:'POST',body:JSON.stringify({text,sig,bad})})
  $('c').remove(); $('q').hidden=false }}
$('v').onclick=e=>{e.target.remove();ok('v')}
$('f').addEventListener('click',()=>{})
addEventListener('focus',()=>{}); setInterval(async()=>{ if($('f')&&(await (await fetch('/followed')).text())==='1'){$('f').remove();ok('f')}},200)
$('s').onclick=async e=>{const link=$('l').value;if(!link)return;await fetch('/log',{method:'POST',body:JSON.stringify({link})});e.target.parentElement.remove();ok('s')}
$('mint').onclick=()=>w.provider.request({method:'eth_sendTransaction',params:[{from:me,to:'${contract}',data:'0x1249c58b'}]})
</script>`

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'mintbot-'))
  rpc = ganache.server({
    logging: { quiet: true }, chain: { chainId: 1337 },
    wallet: { accounts: [{ secretKey: KEY, balance: '0x' + parseEther('1').toString(16) }] },
  })
  await rpc.listen(0, '127.0.0.1')
  const url = `http://127.0.0.1:${rpc.address().port}`
  chain = defineChain({ id: 1337, name: 'Test', nativeCurrency: { name: 'E', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [url] } } })
  const client = createPublicClient({ chain, transport: viemHttp() })
  const hash = await createWalletClient({ account, chain, transport: viemHttp() }).deployContract({ abi: [], bytecode: BYTECODE })
  contract = (await client.waitForTransactionReceipt({ hash })).contractAddress

  // "Sosyal" site farkli host: cuzdana erisemedigini raporlar, sonra kullanici gibi sekmeyi kapatir.
  social = http.createServer((req, res) => {
    if (req.url.startsWith('/r')) { seen.socialAccess = decodeURIComponent(req.url.split('=')[1]); seen.followed = true; return res.end() }
    res.setHeader('content-type', 'text/html')
    res.end(`<script>ethereum.request({method:'eth_accounts'}).then(()=>'open',e=>String(e.code)).then(async r=>{await fetch('/r?x='+r);setTimeout(()=>window.close(),300)})</script>`)
  })
  const socialPort = await listen(social)
  site = http.createServer((req, res) => {
    if (req.url === '/followed') return res.end(seen.followed ? '1' : '0')
    if (req.url === '/log') {
      let body = ''
      req.on('data', (d) => (body += d)).on('end', () => { Object.assign(seen, JSON.parse(body)); res.end() })
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(html(`http://127.0.0.1:${socialPort}/`))
  })
  await listen(site)
})

after(async () => {
  site?.closeAllConnections(); site?.close()
  social?.closeAllConnections(); social?.close()
  await rpc?.close()
  if (dir) await rm(dir, { recursive: true, force: true })
})

test('linkten minte kadar tam akis', { timeout: 60_000 }, async () => {
  const logs = []
  const url = `http://localhost:${site.address().port}/`
  const { status, wallet } = await runBot({
    url, headless: true, profileDir: path.join(dir, 'profile'), deadline: Date.now() + 45_000,
    log: (m) => logs.push(m), confirm: async () => false,
    askText: async () => 'https://x.com/me/status/1',
    options: { step: 100, userWait: 5000 },
    config: { privateKey: KEY, chain, rpcUrl: undefined, contract: null, maxTx: 5, maxPrice: 0n, maxGas: parseEther('0.01'), answers: {} },
  })
  assert.equal(status, 'minted', logs.join('\n'))
  assert.equal(wallet.state.mints[0].tokenId, '1')
  assert.equal(wallet.state.sent, 1)
  assert.equal(seen.bad, 4001, 'setApprovalForAll reddedilmeli')
  assert.equal(seen.socialAccess, '4100', 'baska site cuzdana erisememeli')
  assert.equal(seen.link, 'https://x.com/me/status/1')
  assert.ok(await verifyMessage({ address: account.address, message: seen.text, signature: seen.sig }))

  const report = await readFile(await writeReport({ wallet, chain, url, dir }), 'utf8')
  assert.match(report, /Token 1</)
})
