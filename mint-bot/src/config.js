import { isAddress, parseEther } from 'viem'
import * as chains from 'viem/chains'

const CHAINS = {
  robinhood: chains.robinhood, robinhoodTestnet: chains.robinhoodTestnet, base: chains.base,
  ethereum: chains.mainnet, arbitrum: chains.arbitrum, optimism: chains.optimism,
  polygon: chains.polygon, bsc: chains.bsc,
}

export function loadConfig(env) {
  const get = (k, d = '') => (env[k] ?? '').trim() || d
  let privateKey = get('PRIVATE_KEY')
  if (privateKey && !privateKey.startsWith('0x')) privateKey = '0x' + privateKey
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error('.env icindeki PRIVATE_KEY bos ya da hatali (tek cuzdan, 64 karakter)')
  const chain = CHAINS[get('CHAIN', 'robinhood')]
  if (!chain) throw new Error(`CHAIN sunlardan biri olmali: ${Object.keys(CHAINS).join(', ')}`)
  const contract = get('CONTRACT') || null
  if (contract && !isAddress(contract)) throw new Error('CONTRACT gecerli bir adres degil')
  const maxTx = Number(get('MAX_TX', '5'))
  if (!Number.isInteger(maxTx) || maxTx < 1) throw new Error('MAX_TX 1 ya da daha buyuk tam sayi olmali')
  return {
    privateKey, chain, contract, maxTx,
    rpcUrl: get('RPC_URL') || undefined,
    maxPrice: parseEther(get('MAX_PRICE_ETH', '0')),
    maxGas: parseEther(get('MAX_GAS_ETH', '0.0005')),
    answers: {
      xUsername: get('X_USERNAME'), discord: get('DISCORD_USERNAME'), telegram: get('TELEGRAM_USERNAME'),
      email: get('EMAIL'), postLink: get('POST_LINK'), referral: get('REFERRAL_CODE'),
    },
  }
}
