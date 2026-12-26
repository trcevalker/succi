// Sayfanin icinde calisir: window.ethereum ve EIP-6963 cuzdani. Sadece istekleri Node tarafina iletir.
export function injectProvider({ chainId, address }) {
  if (window.__mintBot) return
  window.__mintBot = true
  const listeners = {}
  const provider = {
    isMintBot: true,
    chainId,
    selectedAddress: address,
    isConnected: () => true,
    async request({ method, params }) {
      const res = await window.__mintBotRequest(JSON.stringify({ method, params: params ?? [] }))
      if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code })
      if (method === 'eth_requestAccounts') provider.emit('accountsChanged', res.result)
      return res.result
    },
    enable: () => provider.request({ method: 'eth_requestAccounts' }),
    send: (a, b) => provider.request(typeof a === 'string' ? { method: a, params: b } : a),
    sendAsync: (p, cb) =>
      provider.request(p).then((result) => cb(null, { id: p.id, jsonrpc: '2.0', result }), (e) => cb(e)),
    on: (n, f) => ((listeners[n] ??= []).push(f), provider),
    removeListener: (n, f) => ((listeners[n] = (listeners[n] ?? []).filter((x) => x !== f)), provider),
    emit: (n, v) => (listeners[n] ?? []).forEach((f) => f(v)),
  }
  provider.addListener = provider.on
  provider.off = provider.removeListener
  const info = {
    uuid: '6d1b7a52-3b0e-4c1c-9a55-6f0b1c0de001',
    name: 'Mint Bot',
    rdns: 'local.mintbot',
    icon: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#0a7cff"/></svg>'),
  }
  const announce = () =>
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }))
  window.ethereum = provider
  window.addEventListener('eip6963:requestProvider', announce)
  announce()
  window.dispatchEvent(new Event('ethereum#initialized'))
}
