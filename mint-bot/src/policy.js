// Sitenin istedigi her imza ve islem buradan gecer. Ag erisimi yok, sadece karar verir.
// Sonuc: { action: 'allow' | 'ask' | 'block', reason }
import { hexToBytes, isHex, toFunctionSelector } from 'viem'

const allow = (reason) => ({ action: 'allow', reason })
const ask = (reason) => ({ action: 'ask', reason })
const block = (reason) => ({ action: 'block', reason })

// Varligi baskasina devreden ya da harcama izni veren fonksiyonlar.
const DANGEROUS = Object.fromEntries(
  [
    'approve(address,uint256)',
    'setApprovalForAll(address,bool)',
    'increaseAllowance(address,uint256)',
    'increaseApproval(address,uint256)',
    'transfer(address,uint256)',
    'transferFrom(address,address,uint256)',
    'safeTransferFrom(address,address,uint256)',
    'safeTransferFrom(address,address,uint256,bytes)',
    'safeTransferFrom(address,address,uint256,uint256,bytes)',
    'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
    'transferOwnership(address)',
    'approve(address,address,uint160,uint48)',
    'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)',
  ].map((sig) => [toFunctionSelector(sig).slice(2), sig]),
)

export function hostMatches(host, allowedHosts) {
  return allowedHosts.some((h) => host === h || host.endsWith('.' + h))
}

export function decodeMessage(data) {
  if (!isHex(data)) return String(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(data))
  } catch {
    return null
  }
}

export function checkMessage(data, { address, hosts }) {
  const text = decodeMessage(data)
  if (text === null || /[\x00-\x08\x0e-\x1f\x7f]/.test(text))
    return block('Okunamayan ham veri imzalatilmak isteniyor')
  if (/^0x[0-9a-f]{64,}$/i.test(text.trim()))
    return block('Metin yerine bir hash imzalatilmak isteniyor')

  const siwe = text.match(/^(?:https?:\/\/)?(\S+) wants you to sign in with your Ethereum account:\r?\n(0x[0-9a-fA-F]{40})/)
  if (siwe) {
    if (!hostMatches(siwe[1].split(':')[0].toLowerCase(), hosts))
      return block(`Giris mesaji baska bir site icin: ${siwe[1]}`)
    if (siwe[2].toLowerCase() !== address.toLowerCase())
      return block('Giris mesaji baska bir cuzdan icin')
    return allow('Siteye giris imzasi')
  }
  return allow('Okunabilir metin imzasi')
}

export function checkTypedData(typed, { chainId }) {
  const names = [typed.primaryType, ...Object.keys(typed.types ?? {})].join(' ')
  if (/permit|order|approv|allowance|delegat|safetx|transfer|withdraw|metatransaction|forwardrequest|userop|execute|batch/i.test(names))
    return block(`Varlik devri ya da harcama izni olabilecek imza: ${typed.primaryType}`)
  const fields = Object.values(typed.types ?? {}).flat().map((f) => f?.name)
  if (fields.some((n) => /^(spender|operator|allowed|delegate)$/i.test(n)))
    return block('Imza baska bir adrese yetki veriyor')
  const { chainId: domainChain, verifyingContract } = typed.domain ?? {}
  if (domainChain != null && Number(domainChain) !== chainId) return block('Imza baska bir ag icin')
  if (verifyingContract) return ask(`Kontrata yonelik imza (${typed.primaryType}, ${verifyingContract})`)
  return allow(`Site imzasi: ${typed.primaryType}`)
}

export function checkTransaction(tx, { address, maxPrice, contract, sent, maxTx }) {
  if (tx.from && tx.from.toLowerCase() !== address.toLowerCase()) return block('Gonderen adres bu cuzdan degil')
  if (!tx.to) return block('Kontrat olusturma islemi')
  if (contract && tx.to.toLowerCase() !== contract.toLowerCase())
    return block(`Islem CONTRACT ayarindaki adrese gitmiyor: ${tx.to}`)
  if (BigInt(tx.value ?? 0) > maxPrice) return block('Fiyat MAX_PRICE_ETH sinirinin ustunde')
  if (sent >= maxTx) return block('MAX_TX sinirina ulasildi')

  const data = (tx.data ?? tx.input ?? '0x').slice(2).toLowerCase()
  if (data.length < 8) return block('Duz para transferi, mint degil')
  // Multicall icine gizlenmis izinleri de yakalamak icin tum veri taranir.
  for (let i = 0; i + 8 <= data.length; i += 2) {
    const sig = DANGEROUS[data.slice(i, i + 8)]
    if (sig) return block(`Varlik devri ya da harcama izni: ${sig}`)
  }
  return allow('Kontrat islemi')
}
