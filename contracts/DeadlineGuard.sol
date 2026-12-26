// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Put first in an atomic wallet batch. The whole batch reverts after `deadline`,
/// or if the same wallet has already executed this `id`. Holds no funds and has no owner.
contract DeadlineGuard {
    error Expired(uint256 deadline, uint256 timestamp);
    error AlreadyUsed(bytes32 id);

    mapping(address => mapping(bytes32 => bool)) public used;

    function useOnce(bytes32 id, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired(deadline, block.timestamp);
        if (used[msg.sender][id]) revert AlreadyUsed(id);
        used[msg.sender][id] = true;
    }
}
