# PayGuard · StockShield Security Console

## Product requirement
PayGuard is a read-only security and policy layer for AI agents researching tokenized stocks on Base. The first usable surface is an operational dashboard, not a marketing landing page.

## MVP behavior
- Accept a structured investment mandate with theme, maximum single-stock weight, minimum liquidity, maximum price age, excluded symbols, and cash reserve.
- Validate issuer identity, exact contract address, Base mainnet chain ID 8453, positive/fresh price or NAV, liquidity, oracle health, market response, exclusions, and concentration.
- Produce a deterministic guarded paper-portfolio proposal with explainable weights and evidence.
- Mark unsupported assets as blocked or unverified; missing evidence must never be treated as safe.
- Show at least one blocked asset with a machine-readable reason.
- Require user approval and make execution disabled/advisory-only visible.
- Never sign, construct, or broadcast a transaction.
- Render provider/agent values as text, not injected HTML.

## UI scope
- Security console with left navigation and a compact audit-style header.
- Mandate controls with editable numeric inputs and excluded-symbol chips.
- Policy health summary, allocation/reserve summary, eligible asset cards, blocked asset review, and evidence trail.
- Agent explanation layer may summarize deterministic results but cannot override blocks or authorize execution.
- Typography and motion should feel intentional and product-grade: clear numeric hierarchy, compact evidence labels, restrained transform-based depth, and a reduced-motion fallback. Avoid decorative 3D objects; use only a subtle signal animation to give the console a sense of live state.
- Provide a TypeScript SDK for Base/x402 payment preflight. It must verify network, asset, payee, amount, cumulative spend, and approval thresholds before a payment client is allowed to proceed. The first MVP does not settle payments or expose wallet secrets in the browser.
- Include a dedicated StockShield Agent section in the dashboard showing its allowed capabilities, latest policy event, advisory-only boundary, and an entry point to the deterministic explanation layer.
- Landing page work is deferred.

## Acceptance checks
- Valid mandate creates a deterministic proposal.
- Invalid mandate is rejected.
- Unknown contract, stale/missing price, low liquidity, excluded symbol, and chain mismatch are blocked.
- No proposed weight exceeds the mandate cap and cash reserve is preserved.
- Every proposal item includes evidence and reasons; every block includes a machine-readable reason.
- Response state includes approval_required=true, execution_enabled=false, and advisory_only=true.
