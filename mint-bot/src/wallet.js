// Sitenin konustugu cuzdan. Private key bu surecte kalir, tarayiciya hic gecmez.
import { createPublicClient, createWalletClient, formatEther, http, numberToHex, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { checkMessage, checkTransaction, checkTypedData, decodeMessage } from './policy.js'

const READ_METHODS = new Set([
  'eth_blockNumber', 'eth_call', 'eth_estimateGas', 'eth_feeHistory', 'eth_gasPrice', 'eth_getBalance',
  'eth_getBlockByHash', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getLogs', 'eth_getStorageAt',
  'eth_getTransactionByHash', 'eth_getTransactionCount', 'eth_getTransactionReceipt',
  'eth_maxPriorityFeePerGas', 'net_version', 'web3_clientVersion',
])
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const TRANSFER_SINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62'
const topicAddress = (t) => '0x' + (t ?? '').slice(26)

export function findMints(receipt, address) {
  const me = address.toLowerCase()
  const mints = []
  for (const { address: contract, topics, data } of receipt.logs) {
    if (topics[0] === TRANSFER && topics.length === 4 && topicAddress(topics[1]) === zeroAddress && topicAddress(topics[2]) === me)
      mints.push({ contract, tokenId: BigInt(topics[3]).toString(), standard: 'erc721' })
    if (topics[0] === TRANSFER_SINGLE && topicAddress(topics[2]) === zeroAddress && topicAddress(topics[3]) === me)
      mints.push({ contract, tokenId: BigInt(data.slice(0, 66)).toString(), standard: 'erc1155' })
  }
  return mints
}

export function createWallet({ config, hosts, log, confirm }) {
  const account = privateKeyToAccount(config.privateKey)
  const { address } = account
  const { chain } = config
  const transport = http(config.rpcUrl)
  const client = createPublicClient({ chain, transport })
  const signer = createWalletClient({ account, chain, transport })
  const state = { sent: 0, gasSpent: 0n, mints: [], pending: new Set(), blocked: [] }

  const fail = (code, message) => Object.assign(new Error(message), { code })

  async function enforce(verdict, detail) {
    if (verdict.action === 'allow') return log(`Onaylandi: ${verdict.reason}`)
    if (verdict.action === 'ask' && (await confirm(`${verdict.reason}\n${detail}\nImzalansin mi?`))) return
    log(`REDDEDILDI: ${verdict.reason}`)
    state.blocked.push(verdict.reason)
    throw fail(4001, `Reddedildi: ${verdict.reason}`)
  }

  async function sendTransaction(tx) {
    await enforce(
      checkTransaction(tx, { address, maxPrice: config.maxPrice, contract: config.contract, sent: state.sent, maxTx: config.maxTx }),
      tx.to,
    )
    // Sadece bu uc alan alinir; sitenin verdigi gas, nonce ve yetki listeleri yok sayilir.
    const request = { to: tx.to, data: tx.data ?? tx.input, value: BigInt(tx.value ?? 0) }
    const code = await client.getCode({ address: tx.to })
    if (!code) throw fail(4001, 'Hedef adres bir kontrat degil')

    let gas
    try {
      gas = ((await client.estimateGas({ account: address, ...request })) * 12n) / 10n
    } catch (e) {
      log(`Simulasyon basarisiz, gonderilmedi: ${e.shortMessage ?? e.message}`)
      throw fail(-32000, 'execution reverted')
    }
    const fees = await client.estimateFeesPerGas()
    const cost = gas * fees.maxFeePerGas
    if (cost > config.maxGas) {
      log(`REDDEDILDI: gas ${formatEther(cost)} ETH, sinir ${formatEther(config.maxGas)} ETH`)
      throw fail(4001, 'Gas siniri asildi')
    }
    if (state.sent >= config.maxTx) throw fail(4001, 'MAX_TX sinirina ulasildi')
    state.sent++
    const hash = await signer.sendTransaction({ ...request, gas, ...fees })
    log(`Islem gonderildi: ${hash}`)
    const watch = client
      .waitForTransactionReceipt({ hash, timeout: 180_000 })
      .then((receipt) => {
        state.gasSpent += receipt.gasUsed * receipt.effectiveGasPrice
        if (receipt.status !== 'success') return log('Islem zincirde basarisiz oldu')
        const mints = findMints(receipt, address)
        for (const m of mints) state.mints.push({ ...m, hash })
        log(mints.length ? `MINT EDILDI: token ${mints.map((m) => m.tokenId).join(', ')}` : 'Islem basarili (mint degil)')
      })
      .catch((e) => log(`Islem sonucu alinamadi, tekrar gondermeden once kontrol et: ${e.shortMessage ?? e.message}`))
      .finally(() => state.pending.delete(watch))
    state.pending.add(watch)
    return hash
  }

  // Tek istek ayni anda islensin; site ayni mint'i iki kez isterse sirayla gider.
  let queue = Promise.resolve()
  const serial = (fn) => {
    const run = queue.then(fn)
    queue = run.catch(() => {})
    return run
  }

  async function request(method, params = []) {
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [address]
      case 'eth_coinbase':
        return address
      case 'eth_chainId':
        return numberToHex(chain.id)
      case 'net_version':
        return String(chain.id)
      case 'wallet_requestPermissions':
      case 'wallet_getPermissions':
        return [{ parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [address] }] }]
      case 'wallet_revokePermissions':
        return null
      case 'wallet_addEthereumChain':
      case 'wallet_switchEthereumChain':
        if (Number(params[0]?.chainId) === chain.id) return null
        log(`Site baska bir ag istedi (chain ${Number(params[0]?.chainId)}). Dogruysa .env icindeki CHAIN ayarini degistir.`)
        throw fail(4902, 'Bu ag ayarli degil')
      case 'personal_sign': {
        const data = String(params[0]).toLowerCase() === address.toLowerCase() ? params[1] : params[0]
        return serial(async () => {
          await enforce(checkMessage(data, { address, hosts }), decodeMessage(data) ?? data)
          return account.signMessage({ message: decodeMessage(data) })
        })
      }
      case 'eth_signTypedData_v4': {
        const typed = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1]
        return serial(async () => {
          await enforce(checkTypedData(typed, { chainId: chain.id }), JSON.stringify(typed.message, null, 2))
          return account.signTypedData(typed)
        })
      }
      case 'eth_sendTransaction':
        return serial(() => sendTransaction(params[0] ?? {}))
    }
    if (READ_METHODS.has(method)) return client.request({ method, params })
    throw fail(4200, `Desteklenmeyen istek: ${method}`)
  }

  return { address, client, state, request }
}
