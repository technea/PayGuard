# PayGuard — Technical Whitepaper

**CHECKS AND WALLET-APPROVED TRADING FOR BASE**

*Check before you act. Sign only in your own wallet.*

**Version 2.0 · December 2026**

Repository: [github.com/technea/PayGuard](https://github.com/technea/PayGuard)

---

## 1. Summary

PayGuard helps people and AI agents check websites, tokens and Base tokenized stocks before they act. For supported tokenized stocks it also prepares a purchase or sale that the user approves in their own wallet.

PayGuard does not hold funds, private keys or seed phrases, and it cannot sign a transaction for anyone.

## 2. The problem

A familiar ticker can point to the wrong contract. A lookalike domain can imitate a real service. A stock token can have little liquidity, or trade far from its reference value while the stock market is closed. On-chain transfers cannot be reversed, so the useful moment to check is before signing.

## 3. Product

| Feature | What it does | Where |
| :--- | :--- | :--- |
| URL Analysis | Checks a website address for lookalike domains, phishing and malware signals | `/dashboard` |
| Stock URL Analysis | Checks a company or issuer website against official domains | `/stock-url-analysis` |
| StockShield | Lists Base tokenized stocks with price, reference NAV and pool liquidity, and verifies a contract | `/stockshield` |
| Buy and sell | Quote, checks and wallet approval for supported stocks | `/stock-pnl` |
| Stock P&L | Profit and loss from verified on-chain purchases and sales | `/stock-pnl` |
| Calculators | Position, liquidity pool and funding scenarios | `/calculators` |
| MCP server | The same checks and research for AI agents | `/agentic` |

## 4. Security checks

**Websites.** PayGuard analyzes the address text for lookalike and structural warning signs without opening the site. On request it adds phishing and malware reputation results and domain registration, DNS and certificate information.

**Tokens and addresses.** Provider-backed signals flag risks such as honeypots, high taxes, owner control over balances, impersonated symbols and reported malicious addresses on Base Mainnet.

**Transactions and payments.** PayGuard decodes common token approval and transfer calls, flags unlimited approvals, and compares an x402 payment request with the limits the caller sets.

**Tokenized stocks.** StockShield compares the exact contract address with issuer references and reviews price, liquidity, market state and contract security.

Every result shows what was checked and what is still unknown. Missing or unavailable evidence is reported as unverified, never as safe.

## 5. Buying and selling

1. Choose a supported stock and amount.
2. PayGuard requests a fresh quote and runs the security checks. A failed or unknown required check blocks the trade, and no transaction is returned.
3. When the stock market is closed, you see the reference NAV, the quote price and the difference, and must confirm them yourself.
4. Your wallet shows the transaction. Nothing happens unless you approve it.
5. PayGuard reports success only after the transaction is confirmed on Base.

A purchase prepared through the approval page carries an on-chain deadline check, so a stale quote cannot execute later. A single order is limited to 1,000 USDC. Some quote requests on the Stock P&L page use a small x402 payment for the quote service; the page shows the cost first.

## 6. Using PayGuard with an AI agent

The remote MCP endpoint is:

```text
https://pay-guard-orcin.vercel.app/mcp
```

It provides 43 tools for security checks, stock research, risk calculations and trade preparation. No login is needed. The server never signs or sends a transaction: for a purchase it returns a PayGuard link, and you approve it in your wallet. See [MCP Tools](mcp-tools.md) and the [setup guide](/agentic).

## 7. How it is built

The web app and API run on Node.js. Stock market data and security checks are served by a separate FastAPI service. Evidence comes from sources that include Base RPC, Coinbase, DexScreener, CoinMarketCap, GoPlus, Blockscout, 0x, and optional PhishTank and URLhaus reputation services.

## 8. Privacy and custody

- No private keys or seed phrases are requested or stored.
- A submitted website is not opened or fetched by URL Analysis.
- Checks send only what a provider needs, such as a contract address or domain name.
- Transaction history shown in the browser is stored in that browser.

## 9. Limits

- Trading and provider-backed token checks are for Base Mainnet.
- Prices and liquidity are observations, not guaranteed execution.
- A passed check does not guarantee that an asset or website is safe.
- A tokenized stock listing does not by itself prove share ownership, custody or redemption rights.
- Calculator results depend on the values you enter and are not investment advice.
- PayGuard has not had an independent security audit.
