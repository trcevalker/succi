import { chromium } from 'playwright'
import { numberToHex } from 'viem'
import { createAgent } from './agent.js'
import { injectProvider } from './inject.js'
import { hostMatches } from './policy.js'
import { createWallet } from './wallet.js'

const siteHost = (url) => new URL(url).hostname.replace(/^www\./, '')

export async function runBot({ url, config, log, confirm, askText, profileDir, headless = false, deadline, options }) {
  const hosts = [siteHost(url)]
  const wallet = createWallet({ config, hosts, log, confirm })
  wallet.maxTx = config.maxTx

  const context = await chromium.launchPersistentContext(profileDir, { headless, viewport: null })
  try {
    // Cuzdan sadece verdigin sitede calisir; gorev icin acilan diger siteler erisemez.
    await context.exposeBinding('__mintBotRequest', async ({ page, frame }, raw) => {
      try {
        const own = [page.mainFrame(), frame].every((f) => hostMatches(new URL(f.url()).hostname, hosts))
        if (!own) throw Object.assign(new Error('Bu site yetkili degil'), { code: 4100 })
        const { method, params } = JSON.parse(raw)
        return { result: await wallet.request(method, params) }
      } catch (e) {
        return { error: { code: e.code ?? -32603, message: e.shortMessage ?? e.message } }
      }
    })
    await context.addInitScript(injectProvider, { chainId: numberToHex(config.chain.id), address: wallet.address })

    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const landed = siteHost(page.url())
    if (!hostMatches(landed, hosts)) {
      if (!(await confirm(`Link baska bir siteye yonlendirdi: ${landed}\nBu siteye guveniyor musun?`)))
        return { status: 'redirect-rejected', wallet }
      hosts.push(landed)
      await page.reload({ waitUntil: 'domcontentloaded' })
    }
    const agent = createAgent({ page, context, hosts, answers: config.answers, wallet, log, askText, options })
    return { status: await agent.run({ deadline }), wallet }
  } finally {
    await context.close().catch(() => {})
  }
}
