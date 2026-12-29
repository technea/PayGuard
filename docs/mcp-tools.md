# PayGuard MCP Tools Reference

Use PayGuard from an AI agent. The tools research and check; they never sign or send a transaction.

## Connect

```text
https://pay-guard-orcin.vercel.app/mcp
```

Add it as a remote MCP server or custom connector. See the [setup guide](/agentic).

## Websites

| Tool | What it does |
|---|---|
| `payguard_analyze_url` | Check a website address for phishing and impersonation |
| `payguard_analyze_stock_url` | Compare a company website with tokenized-stock records |
| `payguard_scan_website_snapshot` | Analyze page content you supply, without visiting the site |
| `payguard_prepare_threat_report` | Draft a redacted report about a suspicious address |
| `payguard_get_threat_intelligence_status` | Show how fresh the threat feeds are |

## Tokens, addresses and wallets

| Tool | What it does |
|---|---|
| `payguard_check_token_security` | Screen a Base token contract |
| `payguard_check_address_security` | Screen an address |
| `payguard_check_threat_intelligence_address` | Look up an address in threat feeds |
| `payguard_scan_wallet_tokens` | Scan a wallet’s tokens for risks |
| `scan_wallet_holdings` | Scan all tokens and ETH in a wallet |
| `get_wallet_portfolio` | List a wallet’s balances |
| `get_token_balance` | Get one balance |
| `verify_wallet_scan` | Verify a wallet scan result |

## Stock research

| Tool | What it does |
|---|---|
| `search_stocks` | Find a stock by ticker, name or address |
| `get_stock_details` | Identity evidence for a stock token |
| `get_stock_price` | Latest Base market price |
| `get_stock_liquidity` | Pool liquidity |
| `get_stock_nav` | Compare the market price with the reference price |
| `get_stock_market_overview` | Market-wide view |
| `compare_stock_markets` | Compare 2 to 5 stocks |
| `verify_stock_contract` | Check a stock token contract |
| `get_stock_risk_report` | Full StockShield inspection |

## Risk calculators

| Tool | What it does |
|---|---|
| `calculate_position` | Size a position from your stop-loss |
| `calculate_risk` | Measure the risk of a position |
| `analyze_stock_quantitative_risk` | Risk from real pool price history |
| `analyze_stock_portfolio_risk` | Portfolio volatility and concentration |
| `calculate_stock_position_with_atr` | Size a position using average price range |
| `calculate_stock_position_with_historical_risk` | Size a position using past losses |
| `calculate_pre_transaction_safety` | One safety report before a trade |

## Trading and transactions

| Tool | What it does |
|---|---|
| `prepare_stock_buy_intent` | Prepare a purchase and return a PayGuard link to approve |
| `prepare_stock_sell_quote` | Prepare a sale quote |
| `get_buy_status` | Check whether a purchase was confirmed |
| `payguard_inspect_calldata` | Explain transaction data before you sign |
| `simulate_base_transaction` | Test a transaction without sending it |
| `payguard_inspect_zeroex_price` | Indicative 0x price |
| `payguard_inspect_zeroex_quote` | Inspect a 0x quote |
| `payguard_decode_zeroex_tx` | Decode 0x transaction data |
| `payguard_check_payment_intent` | Compare a payment request with your limits |

## Reading results

- `PASS` means the checks that ran found no problem. It is not a guarantee.
- `REVIEW` or `BLOCK` means stop and look at the findings.
- `UNVERIFIED` means the answer is unknown. It does not mean safe.

See also: [API Reference](api-reference.md) and [Security Model](security-model.md).
