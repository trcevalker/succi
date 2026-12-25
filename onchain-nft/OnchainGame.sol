// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// An ERC-721 whose game lives entirely on chain.
/// The game is uploaded once, in chunks, and shared by every token. tokenURI puts the token's own
/// seed and traits in front of it, so each token opens a different level of the same game.
abstract contract OnchainGame is ERC721, Ownable {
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

    // ---------- metadata: each game fills these in ----------

    /// The still picture, as a data URI.
    function image(uint256 id) public view virtual returns (string memory);

    /// The fields of the window.NFT object the game reads, after tokenId and seed. Starts with a comma.
    function _page(uint256 seed) internal view virtual returns (bytes memory);

    /// The JSON list of traits, without the brackets.
    function _attributes(uint256 seed) internal view virtual returns (bytes memory);

    function _description() internal view virtual returns (string memory);

    function _trait(string memory key, string memory value) internal pure returns (bytes memory) {
        return abi.encodePacked('{"trait_type":"', key, '","value":"', value, '"}');
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        if (!gameSealed) revert NotSealed();
        uint256 seed = seedOf[id];

        // The part of the page that differs per token. The stored game follows it.
        bytes memory head = abi.encodePacked(
            '<!DOCTYPE html><html><head><meta charset="utf-8"><script>window.NFT={tokenId:"', id.toString(),
            '",seed:"', uint256(uint64(seed)).toString(), '"', _page(seed), "}</script>"
        );
        bytes memory json = abi.encodePacked(
            '{"name":"', name(), " #", id.toString(), '","description":"', _description(),
            '","attributes":[', _attributes(seed), '],"image":"', image(id),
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
