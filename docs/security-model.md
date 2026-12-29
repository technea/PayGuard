# PayGuard Security Model

**Verify before you trust.** This page says what PayGuard protects, and what it cannot.

## Core rules

| Rule | What it means |
|---|---|
| Your keys stay with you | PayGuard never asks for a private key or recovery phrase |
| You sign, not PayGuard | Every transaction needs your approval in your wallet |
| Unknown is not safe | A missing or failed check is reported as unverified |
| Submitted pages are not opened | URL Analysis reads the address text and never downloads the page |

## Trade protections

| Protection | Behavior |
|---|---|
| Fresh quote | Each trade starts from a new quote |
| Required checks | A failed or unknown required check blocks the trade |
| Closed stock market | You see the reference price, quote price and difference, then confirm |
| Order limit | A purchase is limited to 1,000 USDC |
| Confirmation | Success is shown only after the transaction is confirmed on Base |

## What PayGuard helps detect

| Risk | How it is checked |
|---|---|
| Lookalike and phishing websites | Address analysis and public threat feeds |
| Honeypot or high-tax tokens | Token security signals |
| Fake tokens with a familiar name | Exact contract address compared with known references |
| Reported malicious addresses | Address reputation feeds |
| Unlimited token approvals | Transaction data decoding |

## What it cannot do

- Catch every new or unreported scam.
- Stop you from signing in another app or wallet.
- Read every kind of signature request, such as Permit messages.
- Guarantee a price, or that an asset is safe.
- Replace a smart contract audit. PayGuard has not had an independent security audit.

## Your data

| Data | Where it goes |
|---|---|
| Website address | Checked by PayGuard. Optional lookups send the domain or a redacted address to reputation and registry providers |
| Token or wallet address | Sent to the providers needed for the check, which can see it |
| Stock transaction history in the browser | Stored in that browser |
| Private keys | Never requested |

See also: [Architecture](architecture.md) and [FAQ](/faq).
