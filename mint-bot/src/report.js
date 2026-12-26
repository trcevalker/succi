import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { formatEther, parseAbi } from 'viem'

const ABI = parseAbi([
  'function name() view returns (string)',
  'function tokenURI(uint256) view returns (string)',
  'function uri(uint256) view returns (string)',
])
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const gateway = (u) => (u ?? '').replace(/^ipfs:\/\/(ipfs\/)?/, 'https://ipfs.io/ipfs/')

async function metadata(client, mint) {
  const read = (functionName, args) => client.readContract({ address: mint.contract, abi: ABI, functionName, args })
  const collection = await read('name').catch(() => 'NFT')
  try {
    const id = BigInt(mint.tokenId)
    const raw = await read(mint.standard === 'erc1155' ? 'uri' : 'tokenURI', [id])
    const uri = gateway(raw.replace('{id}', id.toString(16).padStart(64, '0')))
    if (!/^(https:|data:)/.test(uri)) throw new Error('uri')
    const json = await (await fetch(uri, { signal: AbortSignal.timeout(10_000) })).json()
    const image = gateway(json.image)
    return { name: json.name ?? `${collection} #${mint.tokenId}`, image: /^(https:|data:image\/)/.test(image) ? image : null }
  } catch {
    return { name: `${collection} #${mint.tokenId}`, image: null }
  }
}

export async function writeReport({ wallet, chain, url, dir }) {
  const balance = await wallet.client.getBalance({ address: wallet.address })
  const explorer = chain.blockExplorers?.default.url
  const rows = await Promise.all(
    wallet.state.mints.map(async (m) => {
      const meta = await metadata(wallet.client, m)
      return `<li>${meta.image ? `<img src="${esc(meta.image)}" alt="">` : '<span class="ph">NFT</span>'}
<div><b>${esc(meta.name)}</b><small>Token ${esc(m.tokenId)}</small></div><em>MINTED</em>
${explorer ? `<a href="${esc(explorer)}/tx/${m.hash}">TX ↗</a>` : ''}</li>`
    }),
  )
  const html = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Mint sonucu</title><style>
body{background:#24303d;color:#fff;font:16px system-ui;max-width:640px;margin:32px auto;padding:0 16px}
small{display:block;color:#aeb9c4}.stats{display:flex;gap:10px;flex-wrap:wrap}.stats div{flex:1 1 150px;background:#1a222c;border-radius:12px;padding:12px}
ul{list-style:none;padding:0}li{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid #3b4a59}li div{flex:1}
img,.ph{width:48px;height:48px;border-radius:10px;object-fit:cover;background:#1a222c;display:grid;place-items:center;font-size:12px}
em{background:#0068d6;border-radius:99px;padding:4px 12px;font:600 13px system-ui}a{color:#6db3ff}</style>
<h1>Mint sonucu</h1><p><small>${esc(chain.name)} · ${esc(url)}</small></p>
<div class="stats"><div><b>${wallet.state.mints.length}</b><small>mint edilen</small></div>
<div><b>${formatEther(wallet.state.gasSpent)} ETH</b><small>kullanılan gas</small></div>
<div><b>${Number(formatEther(balance)).toFixed(6)} ETH</b><small>kalan bakiye</small></div></div>
<ul>${rows.join('') || '<li>Mint edilen NFT yok</li>'}</ul></html>`
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, `mint-${new Date().toISOString().replace(/[:.]/g, '-')}.html`)
  await writeFile(file, html)
  return file
}
