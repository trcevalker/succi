// PRIVATE_KEY=0x... node deploy.mjs [game.html]
// Goes to the Ink Sepolia testnet unless RPC_URL names another network.
import { JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } from 'ethers';
import { deploy } from './lib.mjs';

const { PRIVATE_KEY, RPC_URL = 'https://rpc-gel-sepolia.inkonchain.com', NAME = 'Two Orbits', SYMBOL = 'ORBIT', SUPPLY = '100', PRICE = '0' } = process.env;
if (!PRIVATE_KEY) { console.error('Set PRIVATE_KEY to the key of a wallet that holds only test funds.'); process.exit(1); }

const provider = new JsonRpcProvider(RPC_URL);
const wallet = new Wallet(PRIVATE_KEY, provider);
const { chainId } = await provider.getNetwork();
console.log(`chain ${chainId}, wallet ${wallet.address}, balance ${formatEther(await provider.getBalance(wallet.address))} ETH`);
const file = process.argv[2] || new URL('./game.html', import.meta.url);
const { contract } = await deploy(new NonceManager(wallet), { file, name: NAME, symbol: SYMBOL, maxSupply: BigInt(SUPPLY), price: parseEther(PRICE), log: console.log });
const tx = await contract.mint({ value: parseEther(PRICE) });
await tx.wait();
console.log('minted token #1');
provider.destroy();
