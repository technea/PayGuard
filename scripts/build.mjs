import { copyFile, mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const distDir = new URL('../dist/', import.meta.url);
const srcFile = new URL('../src/plugin.mjs', import.meta.url);
const srcCalldataFile = new URL('../src/calldata-inspector.mjs', import.meta.url);
const srcTokenSecurityFile = new URL('../src/token-security.mjs', import.meta.url);
const srcAddressSecurityFile = new URL('../src/address-security.mjs', import.meta.url);
const srcWalletScannerFile = new URL('../src/wallet-token-scanner.mjs', import.meta.url);
const srcNearSecurityFile = new URL('../src/near-security.mjs', import.meta.url);
const srcZeroExDecoderFile = new URL('../src/zeroex-decoder.mjs', import.meta.url);
const srcZeroExSwapFile = new URL('../src/zeroex-swap.mjs', import.meta.url);
const srcZeroExSettlerAbiFile = new URL('../src/zeroex-settler-abi.mjs', import.meta.url);
const srcZeroExSettlerRegistryFile = new URL('../src/zeroex-settler-registry.mjs', import.meta.url);
const srcStockShieldSecurityGateFile = new URL('../src/stockshield-security-gate.mjs', import.meta.url);
const srcStockShieldLiquidityPolicyFile = new URL('../src/stockshield-liquidity-policy.mjs', import.meta.url);
const srcStockShieldMarketClosedBuyFile = new URL('../src/stockshield-market-closed-buy.mjs', import.meta.url);
const srcUrlhausFile = new URL('../src/urlhaus-reputation.mjs', import.meta.url);
const srcNearDir = new URL('../src/near/', import.meta.url);
const destNearDir = new URL('../dist/near/', import.meta.url);
const srcCoreDir = new URL('../src/core/', import.meta.url);
const destCoreDir = new URL('../dist/core/', import.meta.url);
const srcMcpDir = new URL('../src/mcp/', import.meta.url);
const destMcpDir = new URL('../dist/mcp/', import.meta.url);
const destPluginMjs = new URL('../dist/plugin.mjs', import.meta.url);
const destIndexMjs = new URL('../dist/index.mjs', import.meta.url);
const destIndexJs = new URL('../dist/index.js', import.meta.url);
const destPluginJs = new URL('../dist/plugin.js', import.meta.url);
const destIndexCjs = new URL('../dist/index.cjs', import.meta.url);
const destPluginCjs = new URL('../dist/plugin.cjs', import.meta.url);
const destCalldataMjs = new URL('../dist/calldata-inspector.mjs', import.meta.url);
const destCalldataCjs = new URL('../dist/calldata-inspector.cjs', import.meta.url);
const destTokenSecurityMjs = new URL('../dist/token-security.mjs', import.meta.url);
const destTokenSecurityCjs = new URL('../dist/token-security.cjs', import.meta.url);
const destAddressSecurityMjs = new URL('../dist/address-security.mjs', import.meta.url);
const destAddressSecurityCjs = new URL('../dist/address-security.cjs', import.meta.url);
const destWalletScannerMjs = new URL('../dist/wallet-token-scanner.mjs', import.meta.url);
const destWalletScannerCjs = new URL('../dist/wallet-token-scanner.cjs', import.meta.url);
const destNearSecurityMjs = new URL('../dist/near-security.mjs', import.meta.url);
const destNearSecurityCjs = new URL('../dist/near-security.cjs', import.meta.url);
const destZeroExDecoderMjs = new URL('../dist/zeroex-decoder.mjs', import.meta.url);
const destZeroExDecoderCjs = new URL('../dist/zeroex-decoder.cjs', import.meta.url);
const destZeroExSwapMjs = new URL('../dist/zeroex-swap.mjs', import.meta.url);
const destZeroExSwapCjs = new URL('../dist/zeroex-swap.cjs', import.meta.url);
const destZeroExSettlerAbiMjs = new URL('../dist/zeroex-settler-abi.mjs', import.meta.url);
const destZeroExSettlerAbiCjs = new URL('../dist/zeroex-settler-abi.cjs', import.meta.url);
const destZeroExSettlerRegistryMjs = new URL('../dist/zeroex-settler-registry.mjs', import.meta.url);
const destZeroExSettlerRegistryCjs = new URL('../dist/zeroex-settler-registry.cjs', import.meta.url);
const destStockShieldSecurityGateMjs = new URL('../dist/stockshield-security-gate.mjs', import.meta.url);
const destStockShieldSecurityGateCjs = new URL('../dist/stockshield-security-gate.cjs', import.meta.url);
const destStockShieldLiquidityPolicyMjs = new URL('../dist/stockshield-liquidity-policy.mjs', import.meta.url);
const destStockShieldLiquidityPolicyCjs = new URL('../dist/stockshield-liquidity-policy.cjs', import.meta.url);
const destStockShieldMarketClosedBuyMjs = new URL('../dist/stockshield-market-closed-buy.mjs', import.meta.url);
const destStockShieldMarketClosedBuyCjs = new URL('../dist/stockshield-market-closed-buy.cjs', import.meta.url);
const destUrlhausMjs = new URL('../dist/urlhaus-reputation.mjs', import.meta.url);
const destUrlhausCjs = new URL('../dist/urlhaus-reputation.cjs', import.meta.url);
const destDts = new URL('../dist/index.d.ts', import.meta.url);
const rootIndexJs = new URL('../index.js', import.meta.url);
const rootIndexCjs = new URL('../index.cjs', import.meta.url);

await mkdir(distDir, { recursive: true });

// 1. Read source
const srcContent = await readFile(srcFile, 'utf8');
const calldataContent = await readFile(srcCalldataFile, 'utf8');
const tokenSecurityContent = await readFile(srcTokenSecurityFile, 'utf8');
const addressSecurityContent = await readFile(srcAddressSecurityFile, 'utf8');
const walletScannerContent = await readFile(srcWalletScannerFile, 'utf8');
const nearSecurityContent = await readFile(srcNearSecurityFile, 'utf8');
const zeroExDecoderContent = await readFile(srcZeroExDecoderFile, 'utf8');
const zeroExSwapContent = await readFile(srcZeroExSwapFile, 'utf8');
const zeroExSettlerAbiContent = await readFile(srcZeroExSettlerAbiFile, 'utf8');
const zeroExSettlerRegistryContent = await readFile(srcZeroExSettlerRegistryFile, 'utf8');
const stockShieldSecurityGateContent = await readFile(srcStockShieldSecurityGateFile, 'utf8');
const stockShieldLiquidityPolicyContent = await readFile(srcStockShieldLiquidityPolicyFile, 'utf8');
const stockShieldMarketClosedBuyContent = await readFile(srcStockShieldMarketClosedBuyFile, 'utf8');
const urlhausContent = await readFile(srcUrlhausFile, 'utf8');

// Verify that the source is self-contained with no external npm imports
const importMatches = [...srcContent.matchAll(/^(?:import|export)\s+.*?\s+from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
const unbundledImports = importMatches.filter(spec => !spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('node:'));

if (unbundledImports.length > 0) {
  console.error('Build verification failed! Found unbundled external dependencies:', unbundledImports);
  process.exit(1);
}

// 2. Write ESM bundles (plugin.mjs, index.mjs, index.js, plugin.js, calldata-inspector.mjs, token-security.mjs, address-security.mjs)
const esmShebangContent = srcContent.startsWith('#!') ? srcContent : `#!/usr/bin/env node\n${srcContent}`;
await writeFile(destPluginMjs, esmShebangContent, 'utf8');
await writeFile(destIndexMjs, esmShebangContent, 'utf8');
await writeFile(destIndexJs, esmShebangContent, 'utf8');
await writeFile(destPluginJs, esmShebangContent, 'utf8');
await writeFile(destCalldataMjs, calldataContent, 'utf8');
await writeFile(destTokenSecurityMjs, tokenSecurityContent, 'utf8');
await writeFile(destAddressSecurityMjs, addressSecurityContent, 'utf8');
await writeFile(destWalletScannerMjs, walletScannerContent, 'utf8');
await writeFile(destNearSecurityMjs, nearSecurityContent, 'utf8');
await writeFile(destZeroExDecoderMjs, zeroExDecoderContent, 'utf8');
await writeFile(destZeroExSwapMjs, zeroExSwapContent, 'utf8');
await writeFile(destZeroExSettlerAbiMjs, zeroExSettlerAbiContent, 'utf8');
await writeFile(destZeroExSettlerRegistryMjs, zeroExSettlerRegistryContent, 'utf8');
await writeFile(destStockShieldSecurityGateMjs, stockShieldSecurityGateContent, 'utf8');
await writeFile(destStockShieldLiquidityPolicyMjs, stockShieldLiquidityPolicyContent, 'utf8');
await writeFile(destStockShieldMarketClosedBuyMjs, stockShieldMarketClosedBuyContent, 'utf8');
await writeFile(destUrlhausMjs, urlhausContent, 'utf8');
await cp(srcNearDir, destNearDir, { recursive: true });
await cp(srcCoreDir, destCoreDir, { recursive: true });
await cp(srcMcpDir, destMcpDir, { recursive: true });

// 3. Generate CommonJS bundles (index.cjs, plugin.cjs, calldata-inspector.cjs, token-security.cjs, address-security.cjs, near-security.cjs)
function toCommonJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s+.*?\s+from\s+['"]\.\/calldata-inspector\.mjs['"];?/gm, "const { inspectCalldata } = require('./calldata-inspector.cjs');")
    .replace(/^import\s+.*?\s+from\s+['"]\.\/token-security\.mjs['"];?/gm, "const { checkTokenSecurity } = require('./token-security.cjs');")
    .replace(/^import\s+.*?\s+from\s+['"]\.\/address-security\.mjs['"];?/gm, "const { checkAddressSecurity } = require('./address-security.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/wallet-token-scanner\.mjs['"];?/gm, "const { scanBaseWalletTokens, getWalletTokenBalance, getWalletPortfolio, verifyWalletScan } = require('./wallet-token-scanner.cjs');")
    .replace(/^import\s+.*?\s+from\s+['"]\.\/wallet-token-scanner\.mjs['"];?/gm, "const { scanBaseWalletTokens, getWalletTokenBalance, getWalletPortfolio, verifyWalletScan } = require('./wallet-token-scanner.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/near-security\.mjs['"];?/gm, "const { analyzeNearSecurity, NEAR_AGENT_TOOL_NAME, NEAR_AGENT_TOOL_DESCRIPTION, NEAR_AGENT_INPUT_SCHEMA, payGuardNearSecurityTool } = require('./near-security.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/zeroex-swap\.mjs['"];?/gm, "const { inspectZeroExPrice, inspectZeroExQuote, getZeroExConfigStatus, sanitizeZeroExSwapInput } = require('./zeroex-swap.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/zeroex-decoder\.mjs['"];?/gm, "const { decodeZeroExTransaction, ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } = require('./zeroex-decoder.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/urlhaus-reputation\.mjs['"];?/gm, "const { queryUrlhaus } = require('./urlhaus-reputation.cjs');")
    .replace(/^export\s*\{[\s\S]*?\};?/gm, '')
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');

  cjs = `#!/usr/bin/env node\n/**\n * PayGuard PayBox Plugin - Standalone CJS Bundle\n */\n` + cjs;
  cjs += `\n
const cjsExport = Object.assign({}, plugin, {
  default: plugin,
  plugin: plugin,
  tools: tools,
  payGuardTool: payGuardTool,
  payGuardUrlSentinelTool: payGuardUrlSentinelTool,
  payGuardThreatReportTool: payGuardThreatReportTool,
  payGuardCalldataInspectorTool: payGuardCalldataInspectorTool,
  payGuardTokenSecurityTool: payGuardTokenSecurityTool,
  payGuardAddressSecurityTool: payGuardAddressSecurityTool,
  payGuardWalletScannerTool: payGuardWalletScannerTool,
  payGuardNearSecurityTool: payGuardNearSecurityTool,
  payGuardScanWalletHoldingsTool: payGuardScanWalletHoldingsTool,
  payGuardGetTokenBalanceTool: payGuardGetTokenBalanceTool,
  payGuardGetWalletPortfolioTool: payGuardGetWalletPortfolioTool,
  payGuardVerifyWalletScanTool: payGuardVerifyWalletScanTool,
  evaluatePaymentIntent: evaluatePaymentIntent,
  createPayGuardX402Hook: createPayGuardX402Hook,
  registerPayGuardX402: registerPayGuardX402,
  analyzeUrlSecurity: analyzeUrlSecurity,
  prepareThreatReport: prepareThreatReport,
  payGuardInspectCalldata: payGuardInspectCalldata,
  payGuardCheckTokenSecurity: payGuardCheckTokenSecurity,
  payGuardCheckAddressSecurity: payGuardCheckAddressSecurity,
  payGuardScanWalletTokens: payGuardScanWalletTokens,
  payGuardScanWalletHoldings: payGuardScanWalletHoldings,
  payGuardGetTokenBalance: payGuardGetTokenBalance,
  payGuardGetWalletPortfolio: payGuardGetWalletPortfolio,
  payGuardVerifyWalletScan: payGuardVerifyWalletScan,
  payGuardAnalyzeNearSecurity: payGuardAnalyzeNearSecurity,
  payGuardInspectZeroExPrice: payGuardInspectZeroExPrice,
  payGuardInspectZeroExQuote: payGuardInspectZeroExQuote,
  payGuardDecodeZeroExTx: payGuardDecodeZeroExTx,
  getZeroExConfigStatus: getZeroExConfigStatus,
  ZEROEX_ALLOWANCE_HOLDER_BASE: ZEROEX_ALLOWANCE_HOLDER_BASE,
  ZEROEX_SELECTORS: ZEROEX_SELECTORS,
  startMcpServer: startMcpServer
});
module.exports = cjsExport;
`;
  return cjs;
}

function toCalldataCJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/core\/erc8021-decoder\.mjs['"];?/gm, "const { extractERC8021Suffix, ERC8021_MAGIC_MARKER, ERC8021_MAGIC_MARKER_BYTES, ERC8021_MIN_SUFFIX_BYTES } = require('./core/erc8021-decoder.mjs');")
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');
  cjs += `\nmodule.exports = { inspectCalldata, UINT256_MAX, SELECTORS, default: inspectCalldata };\n`;
  return cjs;
}

function toTokenSecurityCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');
  cjs += `\nmodule.exports = { checkTokenSecurity, evaluateTokenSecurityData, clearTokenCache, getTokenCacheSize, isValidEvmAddress, normalizeChainId, SUPPORTED_CHAIN_ID, default: checkTokenSecurity };\n`;
  return cjs;
}

function toWalletScannerCJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s+.*?\s+from\s+['"]\.\/token-security\.mjs['"];?/gm, "const { checkTokenSecurity, isValidEvmAddress } = require('./token-security.cjs');")
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');
  cjs += `\nmodule.exports = { BASE_CHAIN_ID, BASE_RPC_URL, BLOCKSCOUT_BASE_API, ALCHEMY_BASE_RPC, OFFICIAL_BASE_TOKENS, DEFAULT_MAX_PAGES, MAX_ALLOWED_PAGES, normalizeMaxPages, checkTokenImpersonation, formatTokenUnits, fetchNativeEthBalance, fetchAlchemyTokenBalances, fetchTokenMetadata, getErc20Balance, getErc20Metadata, fetchBlockscoutTokens, evaluateWalletToken, scanBaseWalletTokens, readBasePreTransactionState, getWalletTokenBalance, getWalletPortfolio, verifyWalletScan, default: scanBaseWalletTokens };\n`;
  return cjs;
}

function toAddressSecurityCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');
  cjs += `\nmodule.exports = { checkAddressSecurity, evaluateAddressSecurityData, clearAddressCache, getAddressCacheSize, isValidEvmAddress, normalizeChainId, SUPPORTED_CHAIN_ID, GOPLUS_ADDRESS_SECURITY_ENDPOINT, default: checkAddressSecurity };\n`;
  return cjs;
}

function toNearSecurityCJS(esmCode) {
  return `/**
 * PayGuard NEAR Security CommonJS Bridge
 */
let nearModule = null;
async function getNearModule() {
  if (!nearModule) {
    nearModule = await import('./near/index.mjs');
  }
  return nearModule;
}

const payGuardNearSecurityTool = Object.freeze({
  id: "payguard_near_security_intelligence",
  name: "payguard_near_security_intelligence",
  title: "payguard_near_security_intelligence",
  description: "Investigate NEAR accounts and smart contracts using FastNear RPC. Evaluates account existence, code hash, access keys, and impersonation risks. Read-only and non-custodial.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["accountId"],
    properties: {
      accountId: {
        type: "string",
        description: "NEAR account identifier (e.g. 'alice.near', 'wrap.near', or 64-char implicit address)"
      }
    }
  },
  handler: async (input, options) => {
    const mod = await getNearModule();
    return mod.runNearSecurityAgent(input, options);
  },
  execute: async (input, options) => {
    const mod = await getNearModule();
    return mod.runNearSecurityAgent(input, options);
  },
  run: async (input, options) => {
    const mod = await getNearModule();
    return mod.runNearSecurityAgent(input, options);
  }
});

async function analyzeNearSecurity(input, options) {
  const mod = await getNearModule();
  return mod.runNearSecurityAgent(input, options);
}

module.exports = {
  payGuardNearSecurityTool,
  analyzeNearSecurity,
  NEAR_AGENT_TOOL_NAME: "payguard_near_security_intelligence",
  NEAR_AGENT_TOOL_DESCRIPTION: "Investigate NEAR accounts and smart contracts using FastNear RPC. Evaluates account existence, code hash, access keys, and impersonation risks. Read-only and non-custodial.",
  NEAR_AGENT_INPUT_SCHEMA: payGuardNearSecurityTool.inputSchema,
  default: analyzeNearSecurity
};
`;
}

function toZeroExDecoderCJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/calldata-inspector\.mjs['"];?/gm, "const { inspectCalldata, SELECTORS: ERC20_SELECTORS } = require('./calldata-inspector.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/core\/erc8021-decoder\.mjs['"];?/gm, "const { extractERC8021Suffix } = require('./core/erc8021-decoder.mjs');")
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+([a-zA-Z0-9_$]+);?/gm, '');
  cjs += `\nmodule.exports = { SUPPORTED_CHAIN_ID, ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS, decodeZeroExTransaction, default: decodeZeroExTransaction };\n`;
  return cjs;
}

function toUrlhausCJS(esmCode) {
  let cjs = esmCode
    .replace('import { URL } from "node:url";', 'const { URL } = require("node:url");')
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1');
  cjs += "\nmodule.exports = { queryUrlhaus, clearUrlhausCache };\n";
  return cjs;
}

function toZeroExSettlerAbiCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1');
  cjs += `\nmodule.exports = { ZEROEX_SETTLER_EXECUTE_SELECTOR, decodeZeroExSettlerExecute };\n`;
  return cjs;
}

function toZeroExSettlerRegistryCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1');
  cjs += "\nmodule.exports = { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR, verifyZeroExSettlerTarget, fetchBaseTransactionReceipt };\n";
  return cjs;
}

function toStockShieldLiquidityPolicyCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1');
  cjs += "\nmodule.exports = { readLiquidityPolicy, quoteSlippageBps, minAmountIsLocked, classifyLiquidity, appendLiquidityTierChecks, liquidityDisplayLabel, LIQUIDITY_LABEL_LOW_MIN_USD };\n";
  return cjs;
}

function toStockShieldSecurityGateCJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/stockshield-liquidity-policy\.mjs['"];?/gm, "const { classifyLiquidity } = require('./stockshield-liquidity-policy.cjs');")
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1');
  cjs += "\nmodule.exports = { evaluateStockShieldSecurityGate };\n";
  return cjs;
}

function toStockShieldMarketClosedBuyCJS(esmCode) {
  let cjs = esmCode
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1');
  cjs += "\nmodule.exports = { isHeldMarketClosedNav, getMarketClosedMaxPriceDiffPct, evaluateMarketClosedBuyPrice };\n";
  return cjs;
}

function toZeroExSwapCJS(esmCode) {
  let cjs = esmCode
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/zeroex-decoder\.mjs['"];?/gm, "const { decodeZeroExTransaction, ZEROEX_ALLOWANCE_HOLDER_BASE } = require('./zeroex-decoder.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/zeroex-settler-abi\.mjs['"];?/gm, "const { decodeZeroExSettlerExecute } = require('./zeroex-settler-abi.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/zeroex-settler-registry\.mjs['"];?/gm, "const { verifyZeroExSettlerTarget } = require('./zeroex-settler-registry.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/stockshield-security-gate\.mjs['"];?/gm, "const { evaluateStockShieldSecurityGate } = require('./stockshield-security-gate.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/stockshield-liquidity-policy\.mjs['"];?/gm, "const { appendLiquidityTierChecks, quoteSlippageBps, readLiquidityPolicy, liquidityDisplayLabel } = require('./stockshield-liquidity-policy.cjs');")
    .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/stockshield-market-closed-buy\.mjs['"];?/gm, "const { evaluateMarketClosedBuyPrice } = require('./stockshield-market-closed-buy.cjs');")
    .replace(/^export\s+async\s+function\s+([a-zA-Z0-9_$]+)/gm, 'async function $1')
    .replace(/^export\s+function\s+([a-zA-Z0-9_$]+)/gm, 'function $1')
    .replace(/^export\s+const\s+([a-zA-Z0-9_$]+)/gm, 'const $1')
    .replace(/^export\s+default\s+\{[\s\S]*?\};?/gm, '');
  cjs += "\nmodule.exports = { ZEROEX_API_BASE_URL, ZEROEX_API_VERSION, SUPPORTED_CHAIN_ID, DEFAULT_TIMEOUT_MS, MAX_RESPONSE_BYTES, DEFAULT_MAX_RETRIES, getZeroExConfigStatus, sanitizeZeroExSwapInput, normalizeChainId, normalizeZeroExPriceResponse, normalizeZeroExQuoteResponse, inspectZeroExPrice, inspectZeroExQuote, default: { getZeroExConfigStatus, sanitizeZeroExSwapInput, inspectZeroExPrice, inspectZeroExQuote, normalizeZeroExPriceResponse, normalizeZeroExQuoteResponse } };\n";
  return cjs;
}

const cjsContent = toCommonJS(srcContent);
await writeFile(destIndexCjs, cjsContent, 'utf8');
await writeFile(destPluginCjs, cjsContent, 'utf8');
await writeFile(destCalldataCjs, toCalldataCJS(calldataContent), 'utf8');
await writeFile(destTokenSecurityCjs, toTokenSecurityCJS(tokenSecurityContent), 'utf8');
await writeFile(destAddressSecurityCjs, toAddressSecurityCJS(addressSecurityContent), 'utf8');
await writeFile(destWalletScannerCjs, toWalletScannerCJS(walletScannerContent), 'utf8');
await writeFile(destNearSecurityCjs, toNearSecurityCJS(nearSecurityContent), 'utf8');
await writeFile(destZeroExDecoderCjs, toZeroExDecoderCJS(zeroExDecoderContent), 'utf8');
await writeFile(destZeroExSwapCjs, toZeroExSwapCJS(zeroExSwapContent), 'utf8');
await writeFile(destZeroExSettlerAbiCjs, toZeroExSettlerAbiCJS(zeroExSettlerAbiContent), 'utf8');
await writeFile(destZeroExSettlerRegistryCjs, toZeroExSettlerRegistryCJS(zeroExSettlerRegistryContent), 'utf8');
await writeFile(destStockShieldSecurityGateCjs, toStockShieldSecurityGateCJS(stockShieldSecurityGateContent), 'utf8');
await writeFile(destStockShieldLiquidityPolicyCjs, toStockShieldLiquidityPolicyCJS(stockShieldLiquidityPolicyContent), 'utf8');
await writeFile(destStockShieldMarketClosedBuyCjs, toStockShieldMarketClosedBuyCJS(stockShieldMarketClosedBuyContent), 'utf8');
await writeFile(destUrlhausCjs, toUrlhausCJS(urlhausContent), 'utf8');

// 4. Generate TypeScript declaration
const dtsContent = `export interface PayGuardPlugin {
  id: string;
  name: string;
  version: string;
  category: string;
  protocol: string;
  description: string;
  tools: readonly any[];
  invokeTool(name: string, input: any): Promise<any> | any;
  execute(name: string, input: any): Promise<any> | any;
  run(name: string, input: any): Promise<any> | any;
}
export declare const plugin: PayGuardPlugin;
export default plugin;
export declare const tools: readonly any[];
export declare const payGuardTool: any;
export declare const payGuardUrlSentinelTool: any;
export declare const payGuardThreatReportTool: any;
export declare const payGuardCalldataInspectorTool: any;
export declare const payGuardTokenSecurityTool: any;
export declare const payGuardAddressSecurityTool: any;
export declare const payGuardWalletScannerTool: any;
export declare const payGuardNearSecurityTool: any;
export declare const payGuardScanWalletHoldingsTool: any;
export declare const payGuardGetTokenBalanceTool: any;
export declare const payGuardGetWalletPortfolioTool: any;
export declare const payGuardVerifyWalletScanTool: any;
export declare function evaluatePaymentIntent(input: any): any;
export declare function createPayGuardX402Hook(options: { intent: Record<string, unknown>; onDecision?: (result: any, context: any) => void | Promise<void> }): (context: { paymentRequired?: any; selectedRequirements?: any }) => Promise<void | { abort: true; reason: string }>;
export declare function registerPayGuardX402(client: { onBeforePaymentCreation(hook: (context: any) => Promise<any>): any }, options: { intent: Record<string, unknown>; onDecision?: (result: any, context: any) => void | Promise<void> }): any;
export declare function analyzeUrlSecurity(input: any, options?: any): Promise<any>;
export declare function prepareThreatReport(input: any, options?: any): Promise<any>;
export declare function payGuardInspectCalldata(input: any): Promise<any>;
export declare function payGuardCheckTokenSecurity(input: any, options?: any): Promise<any>;
export declare function payGuardCheckAddressSecurity(input: any, options?: any): Promise<any>;
export declare function payGuardScanWalletTokens(input: any, options?: any): Promise<any>;
export declare function payGuardScanWalletHoldings(input: any, options?: any): Promise<any>;
export declare function payGuardGetTokenBalance(input: any, options?: any): Promise<any>;
export declare function payGuardGetWalletPortfolio(input: any, options?: any): Promise<any>;
export declare function payGuardVerifyWalletScan(input: any, options?: any): Promise<any>;
export declare function payGuardAnalyzeNearSecurity(input: any, options?: any): Promise<any>;
export declare function payGuardInspectZeroExPrice(input: any, options?: any): Promise<any>;
export declare function payGuardInspectZeroExQuote(input: any, options?: any): Promise<any>;
export declare function payGuardDecodeZeroExTx(tx: any, options?: any): any;
export declare function getZeroExConfigStatus(options?: any): any;
export declare const ZEROEX_ALLOWANCE_HOLDER_BASE: string;
export declare const ZEROEX_SELECTORS: { readonly ALLOWANCE_HOLDER_EXEC: string };
export declare function startMcpServer(targetPlugin?: any): void;
`;
await writeFile(destDts, dtsContent, 'utf8');

// 5. Generate root forwarders
await writeFile(rootIndexJs, `#!/usr/bin/env node\nexport * from "./dist/index.mjs";\nexport { default } from "./dist/index.mjs";\n`, 'utf8');
await writeFile(rootIndexCjs, `#!/usr/bin/env node\nmodule.exports = require("./dist/index.cjs");\n`, 'utf8');

// 6. Dynamic-import smoke test
try {
  const modEsm = await import(destPluginMjs.href);
  if (!modEsm.default || !Array.isArray(modEsm.default.tools)) {
    throw new Error("ESM default export is missing or does not contain a tools array.");
  }
  console.log(`Verified dist/plugin.mjs (${modEsm.default.tools.length} tools exposed).`);
} catch (err) {
  console.error('Dynamic import verification failed on dist/plugin.mjs:', err);
  process.exit(1);
}

console.log('Build completed successfully: bundled ESM, CJS, DTS, and stdio MCP server.');
