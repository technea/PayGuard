# PayGuard · StockShield MVP Setup

PayGuard is a read-only security and policy dashboard for AI agents researching tokenized stocks on Base. It produces a deterministic paper-portfolio proposal and blocks unsafe or unsupported assets. It does not sign, build, or broadcast transactions.

## Requirements

Use Node.js 22 or newer and pnpm 10.18.0. The project is a React/Vite application with TypeScript and Vitest.

## Install

From the project root:

```bash
pnpm install
```

## Run locally

Start the static development server:

```bash
pnpm dev:static
```

Open `http://localhost:3000`.

The dashboard is a single-page console at `/`. The route manifest is stored at `client/public/manus-routes.json`.

## Validate the project

Run the full acceptance checks:

```bash
pnpm test
pnpm check
pnpm build:static
```

`pnpm test` runs both the starter server tests and the StockShield policy tests. The policy tests live at `client/src/lib/guardedPortfolio.test.ts`.

## Project structure

- `client/src/pages/Home.tsx` contains the dashboard composition and local mandate controls.
- `client/src/lib/guardedPortfolio.ts` contains mandate validation, deterministic eligibility checks, allocation, evidence, and error codes.
- `client/src/index.css` contains the PayGuard visual system, motion tokens, responsive rules, and reduced-motion fallback.
- `client/src/lib/guardedPortfolio.test.ts` covers valid proposals, blocked contracts, stale data, invalid mandates, liquidity, and allocation caps.
- `sdk/src/index.ts` contains the Base/x402 payment preflight SDK.
- `sdk/src/index.test.ts` covers network, asset, payee, payment-cap, cumulative-spend, and approval-threshold checks.
- `requirements.md` records the product requirements and acceptance criteria.
- `architecture.md` records the architecture, design system, reference notes, and code organization.

## How the policy engine works

The dashboard starts with `defaultMandate` and `demoDiscovery` in `guardedPortfolio.ts`. `buildGuardedPortfolio(discovery, mandate)` evaluates every asset in a fixed order:

1. Exact issuer contract match.
2. Base mainnet chain ID `8453`.
3. Positive and fresh price/NAV data.
4. Minimum eligible liquidity.
5. User exclusions.
6. Oracle health.
7. Maximum single-asset weight.

Eligible assets receive deterministic equal weights capped by `maxSingleWeightPct`. Any unallocated amount remains in the cash reserve. Blocked assets receive a machine-readable `blockReason`, such as `CONTRACT_NOT_IN_ISSUER_DIRECTORY`, `PRICE_DATA_STALE`, or `LIQUIDITY_BELOW_POLICY_MINIMUM`.

## Adding real market data later

Replace `demoDiscovery` with an adapter that returns the `DiscoveryAsset` shape. Keep the policy engine pure and keep provider text untrusted. Missing or malformed evidence must produce a blocked or unverified result, never a positive safety verdict.

Do not let an LLM calculate prices, change a block, or authorize execution. An agent may summarize the deterministic response only after the policy engine has finished.

## x402 payment protection

The SDK protects users before a payment client is invoked:

```ts
import { checkX402Payment, createBaseX402Policy } from "./sdk/src/index";

const decision = checkX402Payment(intent, createBaseX402Policy({
  allowedPayees: ["0xApprovedPayee"],
}));

if (decision.status === "BLOCKED") {
  throw new Error(decision.code);
}
```

The SDK supports Base mainnet (`eip155:8453`) and Base Sepolia (`eip155:84532`) by default, with allowlists and spend caps. A payment above the approval threshold returns `REVIEW`; unsafe network, asset, payee, or amount inputs return `BLOCKED`.

## Safety boundary

The MVP is advisory-only:

```text
approvalRequired: true
executionEnabled: false
advisoryOnly: true
```

Keep these values true/false as shown until a separately reviewed execution-preflight feature exists. Do not add a signer or transaction broadcast path while extending the first MVP.

Live x402 settlement is intentionally not enabled in the browser. A future server-backed integration may use the official Coinbase CDP x402 client and facilitator, but CDP credentials and wallet secrets must remain server-side and every payment must pass the SDK preflight first.

## Next agent handoff

Read `requirements.md`, `architecture.md`, and this file first. Run `pnpm test && pnpm check && pnpm build:static` before changing behavior. Keep policy logic in `client/src/lib/guardedPortfolio.ts`; keep page composition in `client/src/pages/Home.tsx`; avoid collapsing the project into one file.
