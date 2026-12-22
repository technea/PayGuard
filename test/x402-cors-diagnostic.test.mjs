import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../scripts/x402-cors-diagnostic.mjs", import.meta.url));
const source = readFileSync(scriptPath, "utf8");

test("0x x402 browser CORS diagnostic triggers preflight without signing or payment", () => {
  const syntax = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);

  assert.match(source, /"PAYMENT-SIGNATURE":\s*"invalid-cors-diagnostic-not-a-payment"/);
  assert.match(source, /Access-Control-Request-Headers:\s*payment-signature/);
  assert.match(source, /Inspect DevTools Network for the OPTIONS and its following GET/);
  assert.match(source, /No wallet, signing request, valid authorization, or payment was used/);
  assert.doesNotMatch(source, /eth_signTypedData|eth_sendTransaction|TransferWithAuthorization|privateKey/);
});
