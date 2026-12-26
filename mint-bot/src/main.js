import { existsSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { formatEther } from 'viem'
import { runBot } from './bot.js'
import { loadConfig } from './config.js'
import { writeReport } from './report.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const log = (m) => console.log(`[${new Date().toLocaleTimeString('tr-TR')}] ${m}`)

async function main() {
  const url = process.argv[2]
  if (!url || !/^https:\/\//.test(url)) throw new Error('Kullanim: npm start -- https://site-linki')
  const envFile = path.join(root, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const config = loadConfig(process.env)

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    log(`Site: ${new URL(url).hostname} | Ag: ${config.chain.name}`)
    log(`Sinirlar: fiyat ${formatEther(config.maxPrice)} ETH, islem basi gas ${formatEther(config.maxGas)} ETH, ${config.maxTx} islem`)
    const { status, wallet } = await runBot({
      url, config, log, profileDir: path.join(root, 'profile'),
      askText: async (q) => (await rl.question(q)).trim(),
      confirm: async (q) => /^(e|evet|y|yes)$/i.test((await rl.question(`${q} (e/h) `)).trim()),
    })
    const messages = {
      minted: 'Mint tamamlandi', closed: 'Pencere kapatildi',
      'tx-limit': 'MAX_TX sinirina ulasildi, mint gorulmedi', 'redirect-rejected': 'Yonlendirme reddedildi',
    }
    log(messages[status] ?? status)
    log(`Sonuc: ${await writeReport({ wallet, chain: config.chain, url, dir: path.join(root, 'results') })}`)
  } finally {
    rl.close()
  }
}

main().catch((e) => {
  console.error(`Hata: ${e.shortMessage ?? e.message}`)
  process.exitCode = 1
})
