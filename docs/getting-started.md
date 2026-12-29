# Getting Started with PayGuard

Pick the way you want to use PayGuard. No account or API key is needed.

## On the website

| I want to | Open |
|---|---|
| Check a website address | [URL Analysis](/dashboard) |
| Check a company or issuer website | [Stock URL Analysis](/stock-url-analysis) |
| Verify a Base stock token | [StockShield](/stockshield) |
| See my stock profit and loss | [Stock P&L](/stock-pnl) |
| Plan a position | [Calculators](/calculators) |

## With an AI agent

Add this address as a remote MCP server or custom connector:

```text
https://pay-guard-orcin.vercel.app/mcp
```

Then ask in plain language, for example: *"Is this website safe: base.org?"* The [setup guide](/agentic) shows each step.

## With the API

```bash
curl -X POST https://pay-guard-orcin.vercel.app/api/analyze-url \
  -H "Content-Type: application/json" \
  -d '{"url":"https://base.org"}'
```

All endpoints are listed in the [API Reference](api-reference.md).

## Run it yourself

You need Node.js 20 or later.

```bash
git clone https://github.com/technea/PayGuard.git
cd PayGuard
npm install
npm run build
npm start
```

Then open `http://localhost:8080`. Checks that depend on outside providers need their settings; without them the result is unverified.
