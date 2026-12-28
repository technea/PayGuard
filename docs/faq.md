# PayGuard Frequently Asked Questions

## What is PayGuard?
PayGuard checks websites, tokens and Base tokenized stocks before you act. It also supports buying and selling supported stock tokens from your own wallet.

## Can PayGuard access or move my funds?
No. PayGuard never requests your private key or recovery phrase. Your wallet remains in your control, and you approve each transaction.

## How do I buy a tokenized stock?
Open Stock P&L or use a connected AI agent. PayGuard retrieves a quote and runs its required security checks. If the checks pass, your wallet presents the transaction for your approval.

## Why was my purchase blocked?
A required check failed or could not be verified. This can include insufficient liquidity, stale market data or a risk signal. PayGuard explains the blocking checks and does not submit the transaction.

## What happens when the stock market is closed?
PayGuard displays the reference NAV, quote price and price difference. Review the values and confirm before proceeding.

## Why is a stock's price or liquidity unavailable?
A trusted data source did not return a usable value. PayGuard shows it as unavailable rather than estimating.

## Does HTTPS prove a website is legitimate?
No. HTTPS encrypts the connection, but phishing websites can use HTTPS too.

## Does PayGuard open a URL I submit?
No. URL Analysis evaluates the address text. Optional checks query reputation, registration, DNS and certificate data.

## Does a token name or symbol prove it is authentic?
No. Names and symbols can be copied. Verify the exact token contract address on Base.

## Can PayGuard detect every scam?
No security service can guarantee that. New or unindexed threats may be missed, and an unverified result must not be treated as safe.

## How do I connect an AI agent?
Add `https://pay-guard-orcin.vercel.app/mcp` as a remote MCP server or custom connector. See the [setup guide](/agentic).

## Which network does PayGuard support?
Trading and provider-backed token checks use Base Mainnet (chain ID 8453).

---

See also: [Whitepaper](/whitepaper) · [Security Model](/docs/security-model)
