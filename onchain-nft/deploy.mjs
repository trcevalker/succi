// PRIVATE_KEY=0x... node deploy.mjs [farmink|orbits]
// Goes to the Ink Sepolia testnet unless RPC_URL names another network.
import { JsonRpcProvider, NonceManager, Wallet, formatEther, parseEther } from 'ethers';
import { GAMES, deploy } from './lib.mjs';

const game = GAMES[process.argv[2] || 'farmink'];
if (!game) { console.error(`Unknown game. Choose one of: ${Object.keys(GAMES).join(', ')}`); process.exit(1); }
const { PRIVATE_KEY, RPC_URL = 'https://rpc-gel-sepolia.inkonchain.com', NAME = game.name, SYMBOL = game.symbol, SUPPLY = '100', PRICE = '0' } = process.env;
if (!PRIVATE_KEY) { console.error('Set PRIVATE_KEY to the key of a wallet that holds only test funds.'); process.exit(1); }

const provider = new JsonRpcProvider(RPC_URL);
const wallet = new Wallet(PRIVATE_KEY, provider);
const { chainId } = await provider.getNetwork();
console.log(`chain ${chainId}, wallet ${wallet.address}, balance ${formatEther(await provider.getBalance(wallet.address))} ETH`);
const { contract } = await deploy(new NonceManager(wallet), { ...game, name: NAME, symbol: SYMBOL, maxSupply: BigInt(SUPPLY), price: parseEther(PRICE), log: console.log });
const tx = await contract.mint({ value: parseEther(PRICE) });
await tx.wait();
console.log('minted token #1');
provider.destroy();
