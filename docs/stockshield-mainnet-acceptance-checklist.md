# Controlled low-value Base Mainnet acceptance checklist

Owner-run only. Nothing here is performed by PayGuard code, MCP or CI. `productionReady` stays `false` until every box is ticked and the owner records the evidence.

## Preconditions
- [ ] Dedicated test wallet (owner-held; never share keys), funded with <= 5 USDC, a small amount of ETH for gas, and one tokenized stock worth <= 5 USD.
- [ ] Preview deployment only. Flags enabled on Preview, never Production: `STOCKSHIELD_BUY_EXECUTION_ENABLED`, `STOCKSHIELD_SELL_EXECUTION_ENABLED`, `STOCKSHIELD_WALLET_DASHBOARD_ENABLED`, and `PAYGUARD_ZEROEX_X402_CLIENT_ENABLED` for both buy and sell quote paths.
- [ ] 0x agent endpoints answer a browser preflight for `PAYMENT-SIGNATURE` and expose `PAYMENT-REQUIRED` / `PAYMENT-RESPONSE` (check in a browser; a failure means x402 stays disabled).

## Buy
- [ ] Gate shows every check PASS; recipient, token, exact USDC amount, minimum output, slippage and AllowanceHolder `0x0000000000001ff3684f28c67538d4d072c22734` match the review screen.
- [ ] Approval is for the exact USDC amount only; `eth_call` simulation passed; wallet shows the same values.
- [ ] Tx hash on BaseScan: success, sender = test wallet, `to` = AllowanceHolder; USDC out and stock in match the app's verified fill.

## Sell
- [ ] Exact stock-token approval (not unlimited, spender = AllowanceHolder) simulated and confirmed separately.
- [ ] Fresh quote after approval; sale simulated; wallet confirmation separate from approval.
- [ ] BaseScan receipt: stock out and USDC in equal the app's reconciled actual amounts; FIFO realized P&L equals (USDC received - FIFO cost basis).
- [ ] Reverted / rejected / timed-out paths show failure, no P&L change.

## x402 (required before any buy or sell wallet transaction)
- [ ] Review shows exactly 0.01 USDC per request, 0.02 total, Base, validated recipient.
- [ ] Buy direction (USDC → supported stock): one price + one quote pair settles; both settlement tx hashes verified on BaseScan (USDC `transferWithAuthorization`, 10000 units, payer = test wallet).
- [ ] Sell direction (supported stock → USDC): one price + one quote pair settles; both settlement tx hashes verified on BaseScan (USDC `transferWithAuthorization`, 10000 units, payer = test wallet).
- [ ] Reload mid-flow: the duplicate-payment lock blocks a second attempt until history is checked.
- [ ] Payments appear only as x402 service payments, never as stock trades.

## Sign-off
Record wallet address (public), tx hashes, date and reviewer. Only then may the owner decide on flags; this checklist does not change any flag.
