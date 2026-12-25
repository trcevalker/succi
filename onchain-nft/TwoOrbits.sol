// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {OnchainGame} from "./OnchainGame.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// The small sample game (game.html).
contract TwoOrbits is OnchainGame {
    using Strings for uint256;

    constructor(string memory n, string memory s, uint256 supply, uint256 cost) OnchainGame(n, s, supply, cost) {}

    function _description() internal pure override returns (string memory) {
        return "A small game stored entirely on chain. Every token is its own level.";
    }

    // ---------- traits ----------

    struct Look {
        string world;
        string sky;
        string planet;
        string accent;
        uint256 moons;
        bool ring;
        uint256 speed;
    }

    function _look(uint256 seed) internal pure returns (Look memory l) {
        uint256 w = seed % 6;
        if (w == 0) (l.world, l.sky, l.planet, l.accent) = ("Lava", "#1a0b14", "#e4572e", "#ffc857");
        else if (w == 1) (l.world, l.sky, l.planet, l.accent) = ("Ocean", "#07182b", "#2a9dcc", "#9ff3e4");
        else if (w == 2) (l.world, l.sky, l.planet, l.accent) = ("Forest", "#0b1a14", "#4f9d5d", "#f2e394");
        else if (w == 3) (l.world, l.sky, l.planet, l.accent) = ("Ice", "#101a33", "#b9dcf2", "#ff9ecb");
        else if (w == 4) (l.world, l.sky, l.planet, l.accent) = ("Desert", "#231329", "#dda15e", "#7fe0d0");
        else (l.world, l.sky, l.planet, l.accent) = ("Neon", "#0d0628", "#a23cf0", "#3cf0c5");
        l.moons = (seed >> 16) % 4;
        l.ring = (seed >> 32) % 5 == 0; // 20%
        l.speed = (seed >> 48) % 3;
    }

    function _speedName(uint256 s) internal pure returns (string memory) {
        return s == 0 ? "Calm" : s == 1 ? "Brisk" : "Wild";
    }

    function _page(uint256 seed) internal pure override returns (bytes memory) {
        Look memory l = _look(seed);
        return abi.encodePacked(
            ',world:"', l.world, '",sky:"', l.sky, '",planet:"', l.planet, '",accent:"', l.accent,
            '",moons:', l.moons.toString(), ",ring:", l.ring ? "true" : "false", ",speed:", l.speed.toString()
        );
    }

    function _attributes(uint256 seed) internal pure override returns (bytes memory) {
        Look memory l = _look(seed);
        return abi.encodePacked(
            _trait("World", l.world), ",", _trait("Moons", l.moons.toString()), ",",
            _trait("Ring", l.ring ? "Yes" : "No"), ",", _trait("Speed", _speedName(l.speed))
        );
    }

    function image(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        Look memory l = _look(seedOf[id]);
        bytes memory s = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="',
            l.sky,
            '"/>'
        );
        uint256 r = seedOf[id];
        for (uint256 i; i < 24; ++i) {
            r = uint256(keccak256(abi.encode(r)));
            s = abi.encodePacked(
                s, '<circle cx="', (r % 400).toString(), '" cy="', ((r >> 32) % 400).toString(), '" r="1.5" fill="#fff" opacity=".6"/>'
            );
        }
        s = abi.encodePacked(
            s,
            '<g fill="none" stroke="', l.accent, '" stroke-opacity=".35" stroke-width="2">',
            '<circle cx="200" cy="200" r="112"/><circle cx="200" cy="200" r="152"/></g>',
            '<circle cx="200" cy="200" r="70" fill="', l.planet, '"/>'
        );
        if (l.ring) {
            s = abi.encodePacked(
                s, '<ellipse cx="200" cy="200" rx="98" ry="20" fill="none" stroke="', l.accent, '" stroke-width="6" transform="rotate(-18 200 200)"/>'
            );
        }
        string[3] memory at = ['cx="60" cy="70" r="16"', 'cx="345" cy="110" r="11"', 'cx="330" cy="340" r="20"'];
        for (uint256 i; i < l.moons; ++i) {
            s = abi.encodePacked(s, "<circle ", at[i], ' fill="', l.planet, '" opacity=".7"/>');
        }
        s = abi.encodePacked(s, '<path d="M200 36l9 22-9-5-9 5z" fill="', l.accent, '" transform="rotate(90 200 48)"/></svg>');
        return string.concat("data:image/svg+xml;base64,", Base64.encode(s));
    }
}
