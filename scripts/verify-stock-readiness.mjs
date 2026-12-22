#!/usr/bin/env node
// Usage: node scripts/verify-stock-readiness.mjs --taker 0xYourBaseWallet [--symbols AAPLc,TSLAc] [--probe 1] [--out report]
// Needs live network access to Coinbase, StockShield backend and 0x. Read-only; never signs or spends.
import { writeFileSync } from "node:fs";
import { buildStockReadinessReport, renderStockReadinessMarkdown } from "../src/stockshield-readiness-report.mjs";

const arg = name => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : undefined; };
const report = await buildStockReadinessReport({
  taker: arg("taker"),
  probeUsdc: arg("probe") || "1",
  symbols: arg("symbols")?.split(",").filter(Boolean) || null
});
const out = arg("out");
if (out) {
  writeFileSync(out + ".json", JSON.stringify(report, null, 2));
  writeFileSync(out + ".md", renderStockReadinessMarkdown(report));
}
process.stdout.write(renderStockReadinessMarkdown(report));
process.exitCode = report.status === "COMPLETE" ? 0 : 2;
