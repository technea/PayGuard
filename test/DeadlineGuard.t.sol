// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {DeadlineGuard} from "../contracts/DeadlineGuard.sol";

interface Vm {
    function warp(uint256 timestamp) external;
    function prank(address caller) external;
    function deal(address account, uint256 newBalance) external;
    function expectRevert(bytes calldata revertData) external;
}

contract MockApprovalToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address account, uint256 amount) external {
        balanceOf[account] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance too low");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract DeadlineGuardTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    DeadlineGuard private guard;

    function setUp() public {
        guard = new DeadlineGuard();
    }

    function testUseOnceSucceedsBeforeDeadline() public {
        bytes32 id = keccak256("approval");
        uint256 deadline = 1_800_000_000;
        vm.warp(deadline - 1);

        guard.useOnce(id, deadline);

        require(guard.used(address(this), id), "id should be marked used");
    }

    function testDeadlineIsInclusive() public {
        bytes32 id = keccak256("at-deadline");
        uint256 deadline = 1_800_000_000;
        vm.warp(deadline);

        guard.useOnce(id, deadline);

        require(guard.used(address(this), id), "id should be marked used at deadline");
    }

    function testExpiredCallRevertsWithDeadlineAndTimestamp() public {
        bytes32 id = keccak256("expired");
        uint256 deadline = 1_800_000_000;
        vm.warp(deadline + 1);
        vm.expectRevert(
            abi.encodeWithSelector(DeadlineGuard.Expired.selector, deadline, deadline + 1)
        );

        guard.useOnce(id, deadline);

        require(!guard.used(address(this), id), "expired id should remain unused");
    }

    function testZeroDeadlineIsExpiredAtNonzeroTimestamp() public {
        vm.warp(1);
        vm.expectRevert(abi.encodeWithSelector(DeadlineGuard.Expired.selector, 0, 1));

        guard.useOnce(keccak256("zero-deadline"), 0);
    }

    function testZeroDeadlineIsInclusiveAtTimestampZero() public {
        vm.warp(0);
        bytes32 id = keccak256("zero-deadline-at-zero");

        guard.useOnce(id, 0);

        require(guard.used(address(this), id), "zero deadline is valid at timestamp zero");
    }

    function testSameCallerCannotReuseId() public {
        bytes32 id = keccak256("single-use");
        uint256 deadline = 1_800_000_000;
        guard.useOnce(id, deadline);
        vm.expectRevert(abi.encodeWithSelector(DeadlineGuard.AlreadyUsed.selector, id));

        guard.useOnce(id, deadline);
    }

    function testUsageIsScopedByCallerAndId() public {
        address alice = address(0xA11CE);
        address bob = address(0xB0B);
        bytes32 sharedId = keccak256("shared");
        bytes32 anotherId = keccak256("another");
        uint256 deadline = 1_800_000_000;

        vm.prank(alice);
        guard.useOnce(sharedId, deadline);
        vm.prank(bob);
        guard.useOnce(sharedId, deadline);
        vm.prank(alice);
        guard.useOnce(anotherId, deadline);

        require(guard.used(alice, sharedId), "alice shared id should be used");
        require(guard.used(bob, sharedId), "bob shared id should be independent");
        require(guard.used(alice, anotherId), "alice another id should be independent");
        require(!guard.used(bob, anotherId), "unsubmitted id should remain unused");
    }

    function testStrangerCannotWithdrawFundsOrSpendGuardApproval() public {
        address stranger = address(0xBAD);
        MockApprovalToken token = new MockApprovalToken();
        token.mint(address(this), 10);
        token.approve(address(guard), 10);
        vm.deal(address(guard), 1 ether);

        vm.prank(stranger);
        (bool withdrew,) = address(guard).call(
            abi.encodeWithSignature("withdraw(address,uint256)", stranger, 1 ether)
        );
        vm.prank(stranger);
        (bool transferred,) = address(guard).call(
            abi.encodeWithSelector(
                MockApprovalToken.transferFrom.selector, address(this), stranger, 10
            )
        );

        require(!withdrew, "guard should not expose a withdrawal function");
        require(!transferred, "guard should not expose a token-call function");
        require(address(guard).balance == 1 ether, "stranger should not withdraw guard funds");
        require(token.balanceOf(address(this)) == 10, "token balance should remain with owner");
        require(token.balanceOf(stranger) == 0, "stranger should receive no tokens");
        require(token.allowance(address(this), address(guard)) == 10, "approval should remain unused");
    }
}
