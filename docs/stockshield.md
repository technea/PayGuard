# StockShield (Base Mainnet)

StockShield is PayGuard's read-only security layer for Coinbase tokenized stocks on Base. It reuses the existing PayGuard token-security checks, calldata inspector, and Evidence Core. It does not custody assets, sign approvals, build transactions, or submit transactions.

## Four capabilities

1. **Authenticity** — exact contract-address match against the official Base assets snapshot; B20 factory recognition and initialization; on-chain metadata and supply; multiplier; role-admin configuration; pause features; and transfer-policy references.
2. **Oracle and price risk** — Coinbase NAV feed discovery, Chainlink AggregatorV3 round validation, Coinbase OracleRegistry pause/multiplier checks, and comparison against liquid Base DEX spot prices.
3. **Liquidity risk** — DEX pool depth, 24-hour volume and concentration, plus quote-only buy/sell route probes through KyberSwap.
4. **AI security agent** — runs the deterministic checks and existing PayGuard token/calldata checks. An optional model explains the evidence but cannot call tools or change the deterministic status.

## HTTP API

All routes accept JSON via POST and require a contract address.

| Endpoint | Purpose |
| --- | --- |
| `/api/stockshield/inspect` | Official identity and B20 configuration |
| `/api/stockshield/oracle-risk` | Chainlink NAV vs DEX price |
| `/api/stockshield/liquidity-risk` | Pool depth and buy/sell route probes |
| `/api/stockshield/agent` | Combined assessment and optional AI explanation |

Example:

```bash
curl -X POST https://YOUR_PAYGUARD_HOST/api/stockshield/agent \
  -H 'content-type: application/json' \
  -d '{"contractAddress":"0xb20000000000000000000078ee7ce2fE4908108C","chainId":8453}'
```

To inspect a proposed transaction without executing it, add a `transaction` object with `to`, `value`, and/or `data`. Calldata is sent only to PayGuard's existing read-only inspector.

## Providers and configuration

| Provider | Use | Credentials |
| --- | --- | --- |
| Base JSON-RPC (`https://mainnet.base.org`) | B20 and Chainlink read calls | Public endpoint; optional `STOCKSHIELD_BASE_RPC_URL` or `BASE_RPC_URL` |
| Coinbase Tokenized Stocks API | NAV feed address mapping | Public read-only endpoint |
| Chainlink AggregatorV3Interface | NAV reference rounds | Read through Base RPC |
| Coinbase OracleRegistry (`0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD`) | Corporate-action pause and multiplier cross-check | Read through Base RPC |
| DEX Screener | Base token pool prices/liquidity | Public API |
| KyberSwap Aggregator | Quote-only buy/sell route availability | `X-Client-Id` header; no transaction build call |
| OpenAI Responses API | Optional explanation only | `STOCKSHIELD_AI_API_KEY` or `OPENAI_API_KEY`; optional `STOCKSHIELD_AI_MODEL` |

The default AI model is `gpt-4o-mini`. Without an AI key, the agent still returns the deterministic assessment and fallback explanation.

## Status semantics

- `VERIFIED`: exact official contract address, initialized B20 and matching on-chain metadata; not a guarantee of safety.
- `UNVERIFIED`: unknown address, missing provider data, unsupported chain, incomplete metadata, or an official zero-supply token that has not been issued.
- `SUSPICIOUS`: official ticker/name mismatch or an official registry entry that fails B20 checks.
- `PRICE_ORACLE_RISK`: liquid DEX market data materially diverges from the Chainlink NAV reference.
- `LOW_LIQUIDITY`: observed depth or route impact is weak. This does not mean the token is fake.
- `NO_MATERIAL_DIVERGENCE` / `NO_MATERIAL_LIQUIDITY_RISK`: no issue was detected at the configured probe sizes; not a safety guarantee.

Unknown or unavailable data must never be silently converted into a clean result.

## Initial thresholds and limitations

- Oracle divergence starts at 3%.
- Liquidity thresholds start at $50,000 total observed pool liquidity and $25,000 in the top pool.
- Route probes are 100 USDC to stock and 1 stock token to USDC. A quote at this size does not guarantee a larger order will fill.
- The Coinbase OracleRegistry pause flag suspends price comparison during corporate actions; its multiplier is cross-checked against the B20 token multiplier.
- Feed ages beyond 26 hours are treated as requiring market-calendar context; the system does not automatically call a weekend/holiday feed stale.
- The official Base assets registry is currently a versioned snapshot. Automated refresh and issuer-creator verification are follow-up hardening; unknown addresses remain UNVERIFIED.
- Current DEX data is a snapshot. Sudden liquidity-removal alerts require scheduled snapshots and shared persistence, which are not included in this first implementation.
- Live provider smoke tests and threshold calibration are required before production claims.

## Security model

- All RPC calls are read-only `eth_chainId` / `eth_call`.
- KyberSwap is called only for route quotes; the route-build endpoint is not used.
- The model receives deterministic evidence only. It has no tools and cannot override the verdict.
- No wallet connection, key custody, signing, approvals, or transaction submission.
