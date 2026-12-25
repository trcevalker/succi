// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// An ERC-721 whose game lives entirely on chain.
/// The game is uploaded once, in chunks, and shared by every token. tokenURI puts the token's own
/// seed and traits in front of it, so each token opens a different level of the same game.
contract OnchainGame is ERC721, Ownable {
    using Strings for uint256;

    uint256 public immutable maxSupply;
    uint256 public immutable price;
    uint256 public totalSupply;
    bool public gameSealed;

    /// Each entry is a contract whose code is 0x00 followed by a piece of the game (SSTORE2).
    address[] public chunks;
    mapping(uint256 => uint256) public seedOf;

    error AlreadySealed();
    error NotSealed();
    error BadChunk();
    error SoldOut();
    error WrongPrice();
    error WithdrawFailed();

    constructor(string memory name_, string memory symbol_, uint256 maxSupply_, uint256 price_)
        ERC721(name_, symbol_)
        Ownable(msg.sender)
    {
        maxSupply = maxSupply_;
        price = price_;
    }

    // ---------- uploading the game ----------

    function addChunk(bytes calldata data) external onlyOwner {
        if (gameSealed) revert AlreadySealed();
        if (data.length == 0 || data.length > 24575) revert BadChunk();
        // init code: return everything after these 10 bytes as the contract's code
        bytes memory init = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df3", hex"00", data);
        address pointer;
        assembly {
            pointer := create(0, add(init, 32), mload(init))
        }
        if (pointer == address(0)) revert BadChunk();
        chunks.push(pointer);
    }

    /// After this nobody, the owner included, can change the game.
    function seal() external onlyOwner {
        if (gameSealed) revert AlreadySealed();
        if (chunks.length == 0) revert BadChunk();
        gameSealed = true;
    }

    function chunkCount() external view returns (uint256) {
        return chunks.length;
    }

    // ---------- minting ----------

    /// The seed is only pseudo-random: a determined minter can predict it. If rare traits
    /// will be worth money, use a randomness oracle (Pyth Entropy, Chainlink VRF) instead.
    function mint() external payable returns (uint256 id) {
        if (!gameSealed) revert NotSealed();
        if (totalSupply >= maxSupply) revert SoldOut();
        if (msg.value != price) revert WrongPrice();
        id = ++totalSupply;
        seedOf[id] = uint256(keccak256(abi.encode(block.prevrandao, blockhash(block.number - 1), msg.sender, id)));
        _safeMint(msg.sender, id);
    }

    function withdraw() external onlyOwner {
        (bool ok,) = msg.sender.call{value: address(this).balance}("");
        if (!ok) revert WithdrawFailed();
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

    // ---------- metadata ----------

    function image(uint256 id) public view returns (string memory) {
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

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        if (!gameSealed) revert NotSealed();
        Look memory l = _look(seedOf[id]);

        // The part of the page that differs per token. The stored game follows it.
        bytes memory head = abi.encodePacked(
            '<!DOCTYPE html><html><head><meta charset="utf-8"><script>window.NFT={tokenId:"', id.toString(),
            '",seed:"', uint256(uint64(seedOf[id])).toString(),
            '",world:"', l.world, '",sky:"', l.sky, '",planet:"', l.planet, '",accent:"', l.accent
        );
        head = abi.encodePacked(
            head, '",moons:', l.moons.toString(), ",ring:", l.ring ? "true" : "false", ",speed:", l.speed.toString(), "}</script>"
        );

        bytes memory json = abi.encodePacked(
            '{"name":"', name(), " #", id.toString(),
            '","description":"A small game stored entirely on chain. Every token is its own level.","attributes":[{"trait_type":"World","value":"',
            l.world, '"},{"trait_type":"Moons","value":"', l.moons.toString(),
            '"},{"trait_type":"Ring","value":"', l.ring ? "Yes" : "No"
        );
        json = abi.encodePacked(
            json, '"},{"trait_type":"Speed","value":"', _speedName(l.speed), '"}],"image":"', image(id),
            '","animation_url":"data:text/html;base64,', Base64.encode(_pad(head))
        );

        // Base64 works on groups of 3 bytes. With both prefixes padded to a multiple of 3, the game
        // can be stored already encoded and simply appended, which keeps this call cheap.
        return string(_join(abi.encodePacked("data:application/json;base64,", Base64.encode(_pad(json)))));
    }

    /// Pads with spaces up to a multiple of 3: at the front, where both HTML and JSON ignore them.
    function _pad(bytes memory b) internal pure returns (bytes memory) {
        uint256 m = b.length % 3;
        if (m == 0) return b;
        return abi.encodePacked(m == 1 ? bytes("  ") : bytes(" "), b);
    }

    function _join(bytes memory prefix) internal view returns (bytes memory out) {
        uint256 n = chunks.length;
        uint256 total = prefix.length;
        for (uint256 i; i < n; ++i) total += chunks[i].code.length - 1;
        out = new bytes(total);
        uint256 at;
        assembly {
            at := add(out, 32)
            mcopy(at, add(prefix, 32), mload(prefix))
            at := add(at, mload(prefix))
        }
        for (uint256 i; i < n; ++i) {
            address p = chunks[i];
            assembly {
                let size := sub(extcodesize(p), 1)
                extcodecopy(p, at, 1, size)
                at := add(at, size)
            }
        }
    }
}
