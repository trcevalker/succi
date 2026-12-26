// Sayfayi okur ve siradaki adimi secer: baglan -> formu doldur -> gorev -> mint.
import { hostMatches } from './policy.js'

const NEVER = /disconnect|log ?out|sign out|delete|remove|approve|\bsell\b|\bswap\b|bridge|deposit|\bbuy\b|\blist\b|cikis|çıkış/i
const CONNECT = /^(connect( your)?( wallet)?|sign[ -]?in( with (ethereum|wallet))?|log ?in( with wallet)?|sign message|verify wallet|c[uü]zdan(ı)? ba[gğ]la)$/i
const PICK = /^(mint bot|browser wallet|injected( wallet)?)( detected| installed)?$/i
const QUEST = /^((start|do|go|open|begin|verify|check|claim|complete|submit|confirm|follow|like|repost|retweet|join|visit|check[ -]?in|daily check[ -]?in|continue|next|done|g[oö]reve git|do[gğ]rula|tamamla)\b.{0,40})$/i
const MINT = /^((free |public |claim |start )?mint( now| free| nft| 1| for free)?|claim (your )?(free )?nft)( \(?free\)?)?$/i
const MAX_TRIES = 3
const COOLDOWN = 15_000
const MINT_COOLDOWN = 5_000

const FIELDS = [
  ['walletAddress', /wallet|0x|c[uü]zdan/i],
  ['discord', /discord/i],
  ['telegram', /telegram/i],
  ['postLink', /(tweet|post|quote|reply|repost|proof|status).{0,30}(url|link)|(url|link).{0,30}(tweet|post|quote|reply|repost|proof|status)|x\.com\/.+\/status/i],
  ['xUsername', /twitter|x (user|handle)|x\.com|@?(username|handle)/i],
  ['email', /e-?mail/i],
  ['referral', /referr|invite|ref code/i],
  ['postLink', /https?:|\burl\b|\blink\b/i],
]
export const fieldFor = (label) => FIELDS.find(([, re]) => re.test(label))?.[0]

export function classify(text) {
  if (!text || NEVER.test(text)) return null
  if (PICK.test(text)) return 'pick'
  if (CONNECT.test(text)) return 'connect'
  if (MINT.test(text)) return 'mint'
  if (QUEST.test(text)) return 'quest'
  return null
}

// Gorunen ve tiklanabilir ogeleri isaretleyip ozetini dondurur.
function scan() {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
  }
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
  let id = 0
  const mark = (el) => (el.setAttribute('data-mintbot', String(++id)), id)
  const buttons = [...document.querySelectorAll('button, a[href], [role=button], input[type=submit]')]
    .filter((el) => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true')
    .map((el) => ({
      id: mark(el),
      text: clean(el.innerText || el.value || el.getAttribute('aria-label')).slice(0, 80),
      row: clean((el.closest('li, tr, article, [class*=quest i], [class*=task i]') ?? el.parentElement)?.innerText).slice(0, 160),
      href: el.tagName === 'A' ? el.href : null,
    }))
  const inputs = [...document.querySelectorAll('input, textarea')]
    .filter((el) => visible(el) && !el.disabled && !el.readOnly && !el.value && /^(text|url|email|textarea|search)$/.test(el.type))
    .filter((el) => el.type !== 'search')
    .map((el) => ({
      id: mark(el),
      label: clean([el.labels?.[0]?.innerText, el.placeholder, el.name, el.getAttribute('aria-label')].filter(Boolean).join(' ')),
      row: clean(el.closest('li, tr, article, form, [class*=quest i], [class*=task i]')?.innerText).slice(0, 160),
    }))
  const captcha = [...document.querySelectorAll('iframe[src*="challenges.cloudflare"], iframe[src*="hcaptcha"][src*="challenge"], iframe[src*="recaptcha"][src*="bframe"]')]
    .some((el) => visible(el) && el.getBoundingClientRect().height > 50)
  return { buttons, inputs, captcha }
}

export function createAgent({ page, context, hosts, answers, wallet, log, askText, options = {} }) {
  const { step = 1500, userWait = 300_000, refresh = 20_000 } = options
  const tried = new Map()
  const asked = new Map()
  const key = (kind, b) => `${kind}|${b.text}|${b.row}`

  const ready = (k, cooldown, max) => {
    const t = tried.get(k)
    return !t || (t.count < max && Date.now() - t.at > cooldown)
  }
  const mark = (k) => tried.set(k, { count: (tried.get(k)?.count ?? 0) + 1, at: Date.now() })
  const external = (url) => {
    try {
      const u = new URL(url)
      return /^https?:$/.test(u.protocol) && !hostMatches(u.hostname, hosts)
    } catch {
      return false
    }
  }

  // X, Discord gibi siteler: gorevi sen yaparsin, sekmeyi kapatinca bot dogrulamaya gecer.
  async function handOver(tab, row) {
    log(`SIRA SENDE: "${row}"\n  Acilan sekmede gorevi yap ve SEKMEYI KAPAT, bot devam edecek: ${tab.url()}`)
    if (!tab.isClosed()) await tab.waitForEvent('close', { timeout: userWait }).catch(() => log('Sekme kapanmadi, devam ediliyor'))
    if (!page.isClosed()) await page.bringToFront()
  }

  async function click(b) {
    const popups = []
    const onPage = (p) => popups.push(p)
    context.on('page', onPage)
    try {
      if (b.href && external(b.href)) {
        const tab = await context.newPage()
        await tab.goto(b.href, { waitUntil: 'commit', timeout: 20_000 }).catch(() => {})
      } else {
        await page.locator(`[data-mintbot="${b.id}"]`).first().click({ timeout: 5000 })
        await page.waitForTimeout(800)
      }
    } finally {
      context.off('page', onPage)
    }
    for (const p of popups) {
      if (p.isClosed()) continue
      await p.waitForLoadState('commit', { timeout: 10_000 }).catch(() => {})
      if (external(p.url())) await handOver(p, b.row || b.text)
      else await p.close()
    }
  }

  async function answerFor(field, input) {
    if (field === 'walletAddress') return wallet.address
    if (answers[field]) return answers[field]
    const k = `${field}|${input.label}|${input.row}`
    if (!asked.has(k)) asked.set(k, await askText(`Site bilgi istiyor: ${input.label}\n  (${input.row})\n  Cevap (bos = atla): `))
    return asked.get(k)
  }

  async function tick() {
    const s = await page.evaluate(scan)
    if (s.captcha) {
      log('Captcha cikti: pencerede sen coz, bot bekliyor')
      await page.waitForTimeout(5000)
      return true
    }
    const found = s.buttons.map((b) => ({ ...b, kind: classify(b.text) })).filter((b) => b.kind)

    for (const kind of ['pick', 'connect']) {
      const b = found.find((x) => x.kind === kind && ready(key(kind, x), COOLDOWN, MAX_TRIES))
      if (b) {
        mark(key(kind, b))
        log(`Cuzdan: ${b.text}`)
        await click(b)
        return true
      }
    }
    for (const input of s.inputs) {
      const field = fieldFor(input.label)
      const k = `input|${input.label}|${input.row}`
      if (!field || !ready(k, COOLDOWN, MAX_TRIES)) continue
      mark(k)
      const value = await answerFor(field, input)
      if (!value) continue
      log(`Dolduruluyor: ${input.label}`)
      await page.locator(`[data-mintbot="${input.id}"]`).fill(value, { timeout: 5000 })
      return true
    }
    // Mint acilinca kalan gorevleri beklemeden once onu dene.
    for (const [kind, cooldown, max] of [['mint', MINT_COOLDOWN, Infinity], ['quest', COOLDOWN, MAX_TRIES]]) {
      const b = found.find((x) => x.kind === kind && ready(key(kind, x), cooldown, max))
      if (b) {
        mark(key(kind, b))
        log(`${kind === 'mint' ? 'Mint' : 'Gorev'}: ${b.row && b.row !== b.text ? b.row : b.text}`)
        await click(b)
        return true
      }
    }
    return false
  }

  async function run({ deadline = Infinity } = {}) {
    let idleSince = Date.now()
    while (Date.now() < deadline && !page.isClosed()) {
      await Promise.all(wallet.state.pending)
      if (wallet.state.mints.length) return 'minted'
      if (wallet.state.sent >= wallet.maxTx) return 'tx-limit'
      try {
        if (await tick()) idleSince = Date.now()
        else if (Date.now() - idleSince > refresh) {
          log('Yapilacak adim yok, sayfa yenilenip mint acilmasi bekleniyor')
          await page.reload({ waitUntil: 'domcontentloaded' })
          tried.clear()
          idleSince = Date.now()
        }
      } catch (e) {
        if (page.isClosed()) break
        log(`Adim atlandi: ${e.message.split('\n')[0]}`)
      }
      if (!page.isClosed()) await page.waitForTimeout(step).catch(() => {})
    }
    return page.isClosed() ? 'closed' : 'timeout'
  }

  return { run }
}
