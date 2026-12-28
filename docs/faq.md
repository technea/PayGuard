# PayGuard — Frequently Asked Questions

---

## What is PayGuard?
PayGuard checks websites, tokens and Base tokenized stocks before you act, and lets you buy or sell supported stocks from your own wallet after reviewing the checks.

## Can PayGuard move my funds?
No. PayGuard never asks for a private key or seed phrase and cannot sign. Every transaction needs your approval in your wallet.

## How do I buy a tokenized stock?
Open Stock P&L, or ask your connected AI agent for a purchase. PayGuard gets a fresh quote and runs the security checks. If they pass, your wallet shows the transaction for you to approve or reject.

## Why is a purchase blocked?
A required check failed or could not be verified, for example low liquidity, stale market data or a manipulation signal. The page lists the checks that blocked it. Nothing is sent.

## What happens when the stock market is closed?
PayGuard shows the reference NAV, the quote price and the difference. You must confirm them yourself before continuing.

## Why does a stock show no price or liquidity?
No data was returned for it. PayGuard leaves it blank instead of estimating.

## Does HTTPS mean a website is legitimate?
No. HTTPS only encrypts the connection. Phishing sites use it too.

## Does PayGuard open the website I submit?
No. URL Analysis works on the address text, and optional checks query reputation, registration, DNS and certificate services.

## Does a token name or symbol prove it is real?
No. Anyone can reuse a name. Check the exact contract address on Base.

## Can PayGuard detect every scam?
No. New or unindexed threats can be missed. An unverified result does not mean safe.

## How do I connect an AI agent?
Add `https://pay-guard-orcin.vercel.app/mcp` as a remote MCP server or custom connector. No login is needed. See the [setup guide](/agentic).

## Which networks are supported?
Trading and provider-backed token checks are for Base Mainnet (chain ID 8453).

---

*See also the [Whitepaper](whitepaper.md) and [Security Model](security-model.md).*
