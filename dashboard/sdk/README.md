# PayGuard SDK

The PayGuard SDK is a small TypeScript policy layer for protecting users before an x402 payment is signed or settled. It is intentionally provider-neutral at the policy boundary and supports Base mainnet (`eip155:8453`) and Base Sepolia (`eip155:84532`) by default.

## Use it

```ts
import { checkX402Payment, createBaseX402Policy } from "./src/index";

const policy = createBaseX402Policy({
  allowedAssets: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
  allowedPayees: ["0xYourApprovedPayee"],
  maxAmountPerPaymentAtomic: 10_000n,
});

const decision = checkX402Payment({
  network: "eip155:8453",
  asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  amountAtomic: 1_000n,
  payTo: "0xYourApprovedPayee",
  resource: "/stock-report",
}, policy);

if (decision.status === "BLOCKED") {
  console.error(decision.code, decision.reasons);
}
```

Every decision is fail-closed and includes a machine-readable code. Even an `ALLOWED` preflight returns `executionEnabled: false`; the SDK does not sign or settle a payment.

## x402 integration boundary

For a real x402 buyer flow, the application can pass the payment requirements into this preflight before using `@x402/fetch` or the Coinbase CDP x402 client. The wallet and facilitator remain server-side concerns. Do not place CDP secrets or wallet secrets in the browser bundle.

The safe production sequence is:

1. Receive x402 payment requirements.
2. Convert the network, asset, amount, and payee into `X402PaymentIntent`.
3. Run `checkX402Payment` with a user policy.
4. Stop on `BLOCKED`.
5. Require explicit user approval on `REVIEW`.
6. Only then hand the approved intent to the configured x402 client.
7. Record the returned payment response and settlement status.

## Current limitation

The PayGuard MVP includes policy preflight, not live settlement. Live settlement requires a server capability and protected CDP credentials. This boundary prevents a frontend-only demo from silently charging a user.
