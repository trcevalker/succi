# FARMINK – underwater farming game (early prototype)

Open `index.html` in a browser (single file, no server needed).

- **WASD / arrows** (or drag on touch) move · **E** upgrades · **1-4** quick buy · mouse wheel zoom
- Start on foot with a sickle and basket, sell at the glowing ring, then grow without a level cap:
  land, seeds, fertilizer, crab crew, vehicles and trailers, market, research, and a city that
  rises from tents to residences and sky spires
- Rebirth resets the run for permanent pearls (+10% income each). Progress saves in the browser,
  and the farm and city earn while you are away (50%, up to 8 hours)

`src/econ.js` holds all balance numbers. `node test/balance.mjs [hours]` simulates pacing;
`node test/playthrough.cjs` plays the real build from zero (needs Playwright).

Build from `src/`: `npm install && npm run build`

`media/farmink-trailer.mp4` was captured from the earlier v0.1 build with scripted input.

`onchain-nft/` turns the game into an NFT stored entirely on chain. `src/nft.js` holds what differs per token
(reef, terrain, farmer, cap, first crop, gift); opened as a plain file, the game is unchanged.
