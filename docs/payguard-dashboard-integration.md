# PayGuard dashboard integration

This repository now includes the security-focused PayGuard / StockShield dashboard under [`dashboard/`](../dashboard/). It is a read-only MVP for tokenized-stock policy checks on Base, with deterministic blocked decisions, an inspectable StockShield Agent section, and a TypeScript SDK for fail-closed Base/x402 payment preflight.

## Run the dashboard

```bash
cd dashboard
pnpm install
pnpm dev:static
```

The dashboard setup, policy-engine notes, SDK usage, and x402 safety boundary are documented in [`dashboard/SETUP.md`](../dashboard/SETUP.md).

## Safety boundary

The SDK performs preflight checks only. It does not sign, settle, or execute payments, and the dashboard remains advisory-only with execution disabled. Live x402 settlement requires server-side wallet and CDP credential handling and is intentionally outside this MVP.

## Source checkpoint

This integration was generated from managed PayGuard checkpoint `2b9e0ea274b65b48b28caf1568d2dbc202fa2db4` and added on top of the existing public `main` history without force-pushing.
