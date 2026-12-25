// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {OnchainGame} from "./OnchainGame.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// FARMINK: every token is its own farm. The page gets trait numbers; the lists behind them, with the same
/// names and colours as here, are in ../src/nft.js. test.mjs fails if the two drift apart.
contract Farmink is OnchainGame {
    using Strings for uint256;

    struct Farm {
        uint256 reef;
        uint256 terrain;
        uint256 farmer;
        uint256 cap;
        uint256 crop;
        uint256 gift;
    }

    constructor(string memory n, string memory s, uint256 supply, uint256 cost) OnchainGame(n, s, supply, cost) {}

    function _description() internal pure override returns (string memory) {
        return "An underwater farm that lives on chain: plant, sell, and grow from a basket to a city. "
            "The whole game is stored in the contract, and every token is its own reef.";
    }

    /// Each trait reads its own bits of the seed. Chances are in percent.
    function farmOf(uint256 seed) public pure returns (Farm memory f) {
        f.reef = _pick(seed, [uint8(24), 22, 18, 14, 10, 12]);
        f.terrain = _pick(seed >> 32, [uint8(35), 45, 20, 0, 0, 0]);
        f.farmer = _pick(seed >> 64, [uint8(30), 22, 20, 16, 8, 4]);
        f.cap = _pick(seed >> 96, [uint8(30), 25, 20, 15, 10, 0]);
        f.crop = (seed >> 128) % 8;
        f.gift = _pick(seed >> 160, [uint8(40), 14, 14, 12, 10, 10]);
    }

    function _pick(uint256 seed, uint8[6] memory chance) internal pure returns (uint256 i) {
        uint256 roll = uint32(seed) % 100;
        while (roll >= chance[i]) roll -= chance[i++];
    }

    function _names(Farm memory f) internal pure returns (string[6] memory) {
        return [
            ["Twilight Reef", "Sunlit Lagoon", "Ember Vents", "Midnight Abyss", "Blossom Garden", "Kelp Forest"][f.reef],
            ["Flats", "Rolling hills", "High ridges"][f.terrain],
            ["Violet", "Coral", "Mint", "Azure", "Golden", "Pearl"][f.farmer],
            ["Teal", "Red", "Yellow", "Navy", "White"][f.cap],
            ["Kelp", "Sea Lettuce", "Coral Berry", "Glow Vine", "Moon Algae", "Ink Truffle", "Ruby Fern", "Star Lotus"][f.crop],
            ["None", "Green Thumb", "Deep Basket", "Swift Current", "Silver Tongue", "Crab Friend"][f.gift]
        ];
    }

    function _attributes(uint256 seed) internal pure override returns (bytes memory) {
        string[6] memory n = _names(farmOf(seed));
        return abi.encodePacked(
            _trait("Reef", n[0]), ",", _trait("Terrain", n[1]), ",", _trait("Farmer", n[2]), ",",
            _trait("Cap", n[3]), ",", _trait("First crop", n[4]), ",", _trait("Gift", n[5])
        );
    }

    function _page(uint256 seed) internal pure override returns (bytes memory) {
        Farm memory f = farmOf(seed);
        return abi.encodePacked(
            ",reef:", f.reef.toString(), ",terrain:", f.terrain.toString(), ",farmer:", f.farmer.toString(),
            ",cap:", f.cap.toString(), ",crop:", f.crop.toString(), ",gift:", f.gift.toString()
        );
    }

    // ---------- the still picture ----------

    function image(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        uint256 seed = seedOf[id];
        Farm memory f = farmOf(seed);
        return string.concat(
            "data:image/svg+xml;base64,",
            Base64.encode(abi.encodePacked(_scene(seed, f), _field(f), _farmer(f), "</svg>"))
        );
    }

    function _scene(uint256 seed, Farm memory f) internal pure returns (bytes memory s) {
        string memory fog = ["#2f1c92", "#0f6f9e", "#5a1a3a", "#0c1c58", "#9a3f8a", "#135848"][f.reef];
        string memory light = ["#b9a4ff", "#a8f0ff", "#ffb09a", "#86a4ff", "#ffc4ee", "#b4f5c4"][f.reef];
        string memory sand = ["#c9a27c", "#ead3a0", "#9c6a62", "#7f8bb0", "#e8bfae", "#b0a070"][f.reef];
        string memory rock = ["#5d4a94", "#4d8296", "#4a2a3a", "#2e3c78", "#94548e", "#3f6a5c"][f.reef];
        s = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="w" x2="0" y2="1"><stop stop-color="',
            light, '"/><stop offset=".55" stop-color="', fog, '"/></linearGradient></defs><rect width="400" height="400" fill="url(#w)"/>',
            '<path d="M60 0h50L40 300h-70zM190 0h34L170 300h-60zM320 0h46L330 300h-70z" fill="', light, '" opacity=".16"/>'
        );
        s = abi.encodePacked(
            s, '<path d="',
            ["M0 262Q90 246 200 258T400 250V400H0z", "M0 250Q60 196 130 236T270 226T400 206V400H0z", "M0 236L50 150L104 226L160 176L214 236L290 130L350 214L400 160V400H0z"][f.terrain],
            '" fill="', rock, '"/>'
        );
        uint256 r = seed;
        for (uint256 i; i < 14; ++i) {
            r = uint256(keccak256(abi.encode(r)));
            s = abi.encodePacked(
                s, '<circle cx="', (r % 400).toString(), '" cy="', ((r >> 32) % 230).toString(), '" r="', (2 + (r >> 64) % 5).toString(),
                '" fill="none" stroke="#fff" stroke-width="1.5" opacity=".5"/>'
            );
        }
        s = abi.encodePacked(s, '<path d="M0 268Q200 250 400 268V400H0z" fill="', sand, '"/><path d="M0 306h400v60H0z" fill="#5a2f3a"/>');
    }

    function _field(Farm memory f) internal pure returns (bytes memory s) {
        string memory leaf = ["#86c832", "#4fd88a", "#b8d850", "#3fc8b8", "#b48cf5", "#8a62d8", "#f0605a", "#f07ad0"][f.crop];
        s = abi.encodePacked(
            '<defs><path id="k" d="M0 0C-20-12-20-34-10-50C-8-34-6-28-2-22C-8-44-4-62 2-76C8-60 8-42 4-22C8-28 10-34 12-48C22-32 20-12 0 0z" fill="',
            leaf, '" stroke="#140b30" stroke-width="3"/></defs>'
        );
        uint16[10] memory x = [uint16(24), 70, 116, 284, 330, 376, 46, 92, 308, 354];
        for (uint256 i; i < 10; ++i) {
            s = abi.encodePacked(s, '<use href="#k" x="', uint256(x[i]).toString(), i < 6 ? '" y="326"/>' : '" y="358"/>');
        }
    }

    function _farmer(Farm memory f) internal pure returns (bytes memory s) {
        string memory skin = ["#9a55e0", "#f0705a", "#46c89a", "#4a90e8", "#f0b030", "#e6dcf0"][f.farmer];
        string memory cap = ["#2f9c95", "#d8485a", "#f5c23c", "#34488c", "#f4f0ea"][f.cap];
        // tentacles: the same strokes twice, a wide dark one under a narrower one in the skin's colour
        s = abi.encodePacked(
            '<defs><path id="l" d="M176 312C160 330 166 356 138 372M192 316C186 340 192 360 178 384M208 316C214 340 208 360 222 384M224 312C240 330 234 356 262 372M164 284C130 280 116 300 112 326M236 284C270 280 284 300 288 326" fill="none" stroke-linecap="round"/></defs>',
            '<use href="#l" stroke="#140b30" stroke-width="28"/><use href="#l" stroke="', skin, '" stroke-width="18"/>'
        );
        s = abi.encodePacked(
            s, '<g stroke="#140b30" stroke-width="5" stroke-linejoin="round"><path d="M160 272h80l-4 52q-36 14-72 0z" fill="#4a6fb0"/><path d="M134 214C134 150 266 150 266 214C266 262 240 290 200 290C160 290 134 262 134 214z" fill="', skin
        );
        s = abi.encodePacked(
            s, '"/><path d="M134 196C130 128 270 128 266 196C226 182 174 182 134 196z" fill="', cap,
            '"/><circle cx="174" cy="222" r="24" fill="#d59a3c"/><circle cx="226" cy="222" r="24" fill="#d59a3c"/><g stroke-width="0"><circle cx="174" cy="222" r="16" fill="#cfefff"/><circle cx="226" cy="222" r="16" fill="#cfefff"/>',
            '<circle cx="177" cy="224" r="8" fill="#1a1238"/><circle cx="223" cy="224" r="8" fill="#1a1238"/></g></g>'
        );
        if (f.gift > 0) {
            // a gifted farm wears a star on its cap
            s = abi.encodePacked(
                s, '<path d="M200 146l7 14 15 2-11 10 3 15-14-7-14 7 3-15-11-10 15-2z" fill="#ffd75a" stroke="#140b30" stroke-width="3" stroke-linejoin="round"/>'
            );
        }
    }
}
