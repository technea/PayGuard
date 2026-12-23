import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectZeroExPrice,
  inspectZeroExQuote,
  getZeroExConfigStatus,
  ZEROEX_API_VERSION
} from '../src/zeroex-swap.mjs';
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from '../src/zeroex-decoder.mjs';
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";
import { runSecurityAssessment } from '../src/agent/orchestrator.mjs';
import { normalizeToolStatus } from '../src/agent/status.mjs';
import { payGuardInspectZeroExPrice, payGuardInspectZeroExQuote, payGuardInspectZeroExQuoteTool } from '../src/plugin.mjs';

const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const WETH_BASE = '0x4200000000000000000000000000000000000006';
const TAKER = '0x1111111111111111111111111111111111111111';
const SETTLER = '0x2222222222222222222222222222222222222222';

function padAddress(addr) {
  return '0'.repeat(24) + addr.slice(2).toLowerCase();
}

function padUint256(val) {
  return BigInt(val).toString(16).padStart(64, '0');
}

function buildValidExecCalldata(token = USDC_BASE, amount = '1000000') {
  return (
    ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC +
    padAddress(SETTLER) +
    padAddress(token) +
    padUint256(amount) +
    padAddress(SETTLER) +
    padUint256(160) +
    padUint256(4) +
    '12345678'.padEnd(64, '0')
  );
}

function buildSettlerExecuteData({
  recipient = TAKER,
  buyToken = WETH_BASE,
  minAmountOut = "495000000000000"
} = {}) {
  const actions = padUint256(1) + padUint256(32) + padUint256(4) + "deadbeef".padEnd(64, "0");
  return "0x1fff991f" + padAddress(recipient) + padAddress(buyToken) +
    padUint256(minAmountOut) + padUint256(160) + padUint256(0) + actions;
}

function buildQuoteExecCalldata({
  operator = SETTLER,
  token = USDC_BASE,
  amount = "1000000",
  target = SETTLER,
  innerData = buildSettlerExecuteData()
} = {}) {
  const bytes = innerData.slice(2).toLowerCase();
  const paddedBytes = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + padAddress(operator) + padAddress(token) +
    padUint256(amount) + padAddress(target) + padUint256(160) +
    padUint256(bytes.length / 2) + paddedBytes;
}

function verifiedRegistryEvidence(target = SETTLER) {
  return {
    status: "VERIFIED",
    verified: true,
    target,
    registryAddress: ZEROEX_SETTLER_REGISTRY_BASE,
    featureId: 2,
    registeredSettlerAddress: target,
    matchedBy: "ownerOf",
    deployment: "CURRENT",
    blockNumber: "0x1234",
    chainId: "0x2105",
    registryChecks: {
      ownerOf: {
        selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR,
        signature: "ownerOf(uint256)",
        queried: true,
        result: target,
        matchesTarget: true
      },
      prev: {
        selector: ZEROEX_SETTLER_PREV_SELECTOR,
        signature: "prev(uint128)",
        queried: false,
        result: null,
        matchesTarget: false
      }
    }
  };
}

function mockResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    }
  };
}

test('1. Feature flags are disabled by default and block live requests fail-closed', async () => {
  const status = getZeroExConfigStatus({});
  assert.equal(status.enabled, false);
  assert.equal(status.priceEnabled, false);
  assert.equal(status.quoteEnabled, false);

  let called = false;
  const res = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      fetchImpl: async () => {
        called = true;
        return mockResponse(200, {});
      }
    }
  );
  assert.equal(called, false);
  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'DISABLED');
  assert.ok(res.reasonCodes.includes('ZEROEX_INTEGRATION_DISABLED'));
});

test('2. Missing ZEROEX_API_KEY fails closed without calling fetch', async () => {
  let called = false;
  const res = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: '',
      fetchImpl: async () => {
        called = true;
        return mockResponse(200, {});
      }
    }
  );
  assert.equal(called, false);
  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'NOT_CONFIGURED');
  assert.ok(res.reasonCodes.includes('ZEROEX_API_KEY_MISSING'));
});

test('3. API authentication sends 0x-api-key and 0x-version: v2 headers and never leaks key', async () => {
  let capturedHeaders = null;
  let capturedUrl = null;
  const secretKey = 'super-secret-zeroex-key-12345';

  const res = await inspectZeroExPrice(
    {
      chainId: 8453,
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      taker: TAKER
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: secretKey,
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return mockResponse(200, {
          liquidityAvailable: true,
          sellToken: USDC_BASE,
          buyToken: WETH_BASE,
          sellAmount: '1000000',
          buyAmount: '500000000000000',
          minBuyAmount: '495000000000000',
          allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
          issues: {
            allowance: { actual: '0', spender: ZEROEX_ALLOWANCE_HOLDER_BASE },
            balance: null,
            simulationIncomplete: false,
            invalidSourcesPassed: []
          },
          tokenMetadata: {
            buyToken: { buyTaxBps: '0', sellTaxBps: '0' },
            sellToken: { buyTaxBps: '0', sellTaxBps: '0' }
          },
          fees: { zeroExFee: null, integratorFee: null, gasFee: null }
        });
      }
    }
  );

  assert.equal(capturedHeaders['0x-api-key'], secretKey);
  assert.equal(capturedHeaders['0x-version'], ZEROEX_API_VERSION);
  assert.ok(capturedUrl.startsWith('https://api.0x.org/swap/allowance-holder/price'));
  assert.ok(capturedUrl.includes('chainId=8453'));
  assert.equal(JSON.stringify(res).includes(secretKey), false);
  // 0x price alone NEVER proves token safety
  assert.equal(res.verdict, 'UNVERIFIED');
  assert.notEqual(res.verdict, 'PASS');
  assert.equal(res.safetyProof, false);
  assert.equal(res.dataStatus, 'AVAILABLE');
});

test('4. Rate limit (429) and auth failure (401) fail closed without retrying', async () => {
  let calls429 = 0;
  const res429 = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      maxRetries: 1,
      fetchImpl: async () => {
        calls429 += 1;
        return mockResponse(429, { message: 'rate limited' });
      }
    }
  );
  assert.equal(calls429, 1);
  assert.equal(res429.verdict, 'UNVERIFIED');
  assert.equal(res429.dataStatus, 'RATE_LIMITED');
  assert.ok(res429.reasonCodes.includes('RATE_LIMITED'));

  let calls401 = 0;
  const res401 = await inspectZeroExQuote(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      taker: TAKER
    },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'bad-key',
      maxRetries: 1,
      fetchImpl: async () => {
        calls401 += 1;
        return mockResponse(401, { message: 'unauthorized' });
      }
    }
  );
  assert.equal(calls401, 1);
  assert.equal(res401.verdict, 'UNVERIFIED');
  assert.equal(res401.dataStatus, 'ERROR');
  assert.ok(res401.reasonCodes.includes('AUTH_FAILED'));
});

test('5. Timeouts do not retry; malformed JSON fails closed; 503 retries once with backoff', async () => {
  let timeoutCalls = 0;
  const timeoutRes = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      timeoutMs: 15,
      maxRetries: 1,
      fetchImpl: async (_url, init) => {
        timeoutCalls += 1;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
    }
  );
  assert.equal(timeoutCalls, 1, 'Timed-out requests must not be retried');
  assert.equal(timeoutRes.verdict, 'UNVERIFIED');
  assert.ok(timeoutRes.reasonCodes.includes('REQUEST_TIMEOUT'));

  let retryCalls = 0;
  const retryRes = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      maxRetries: 1,
      fetchImpl: async () => {
        retryCalls += 1;
        return mockResponse(503, { message: 'unavailable' });
      }
    }
  );
  assert.equal(retryCalls, 2, 'Retryable 503 should retry once');
  assert.equal(retryRes.verdict, 'UNVERIFIED');
  assert.ok(retryRes.reasonCodes.includes('UPSTREAM_ERROR'));

  const malformedRes = await inspectZeroExPrice(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000'
    },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => mockResponse(200, 'not-json{{{')
    }
  );
  assert.equal(malformedRes.verdict, 'UNVERIFIED');
  assert.equal(malformedRes.dataStatus, 'ERROR');
  assert.ok(malformedRes.reasonCodes.includes('MALFORMED_JSON'));
});

test('5b. HTTP 400/422 provider rejections preserve sanitized 0x diagnostics', async () => {
  const secret = "super-secret-provider-key";
  const result = await inspectZeroExPrice(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000" },
    {
      enabled: true, priceEnabled: true, apiKey: "test-key",
      fetchImpl: async () => mockResponse(422, {
        code: "RWA_ACCESS_REQUIRED",
        message: "Token pair is not enabled for this account; api-key: " + secret
      })
    }
  );
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.dataStatus, "UNAVAILABLE");
  assert.ok(result.reasonCodes.includes("PROVIDER_REJECTED_REQUEST"));
  assert.equal(result.providerHttpStatus, 422);
  assert.equal(result.providerErrorCode, "RWA_ACCESS_REQUIRED");
  assert.match(result.providerMessage, /Token pair is not enabled/);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.equal(result.safetyProof, false);
  assert.equal(result.executionBlocked, true);
});

test('6. Quote adapter decodes AllowanceHolder.exec, keeps allowanceTarget & issues.allowance.spender separate, and handles incomplete simulation', async () => {
  const res = await inspectZeroExQuote(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      taker: TAKER
    },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: '1000000',
        buyAmount: '500000000000000',
        minBuyAmount: '495000000000000',
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: { actual: '0', spender: ZEROEX_ALLOWANCE_HOLDER_BASE },
          balance: null,
          simulationIncomplete: true,
          invalidSourcesPassed: []
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildValidExecCalldata(USDC_BASE, '1000000'),
          value: '0',
          gas: '210000',
          gasPrice: '10000000'
        },
        route: { fills: [{ source: 'Uniswap_V3' }], tokens: [{ address: USDC_BASE }, { address: WETH_BASE }] }
      })
    }
  );

  assert.equal(res.verdict, 'REVIEW'); // malformed nested Settler envelope is a blocking high-severity finding
  assert.equal(res.dataStatus, 'INCOMPLETE');
  assert.ok(res.reasonCodes.includes('SETTLER_EXECUTION_ENVELOPE_UNVERIFIED'));
  assert.ok(res.reasonCodes.includes('INCOMPLETE_SIMULATION'));
  assert.equal(res.normalized.allowanceTarget, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(res.normalized.allowanceIssueSpender, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(res.decodedTransaction.operation, 'ZEROEX_ALLOWANCE_HOLDER_EXEC');
  assert.equal(res.decodedTransaction.decoded.token, USDC_BASE);
  assert.equal(res.executionBlocked, true);
  assert.equal(res.readOnly, true);
});

test('7. Missing allowance info and allowanceTarget/spender mismatch are flagged', async () => {
  const mismatchRes = await inspectZeroExQuote(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      taker: TAKER
    },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: '1000000',
        buyAmount: '500000000000000',
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: { actual: '0', spender: '0x9999999999999999999999999999999999999999' },
          simulationIncomplete: false
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildValidExecCalldata(USDC_BASE, '1000000'),
          value: '0'
        }
      })
    }
  );

  assert.equal(mismatchRes.verdict, 'REVIEW');
  assert.ok(mismatchRes.reasonCodes.includes('ALLOWANCE_TARGET_SPENDER_MISMATCH'));
});

test('8. Security Intelligence Engine correlates 0x quote with token security and never returns PASS from 0x alone', async () => {
  const mockZeroExQuote = {
    verdict: 'UNVERIFIED',
    riskLevel: 'UNKNOWN',
    provider: '0x-v2',
    endpoint: '/swap/allowance-holder/quote',
    chainId: '8453',
    dataStatus: 'AVAILABLE',
    findings: [{ code: 'ZEROEX_QUOTE_NOT_SAFETY_PROOF', severity: 'info', message: 'Advisory only.' }],
    reasonCodes: ['ZEROEX_QUOTE_NOT_SAFETY_PROOF'],
    normalized: {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
      allowanceIssueSpender: ZEROEX_ALLOWANCE_HOLDER_BASE
    },
    decodedTransaction: {
      verdict: 'UNVERIFIED',
      operation: 'ZEROEX_ALLOWANCE_HOLDER_EXEC',
      decoded: {
        token: USDC_BASE,
        amount: '1000000'
      }
    },
    safetyProof: false
  };

  const assessment = await runSecurityAssessment(
    {
      chainId: '8453',
      contractAddress: USDC_BASE,
      zeroexQuote: {
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: '1000000'
      }
    },
    {
      invokeTool: async (name) => {
        if (name === 'payguard_inspect_zeroex_quote') return mockZeroExQuote;
        if (name === 'payguard_check_token_security') {
          return {
            verdict: 'PASS',
            riskLevel: 'LOW',
            dataStatus: 'AVAILABLE',
            findings: [],
            reasonCodes: []
          };
        }
        return { verdict: 'UNVERIFIED', dataStatus: 'UNAVAILABLE', findings: [], reasonCodes: [] };
      }
    }
  );

  assert.ok(assessment.derivedChecks.some(c => c.source === 'payguard_agent_zeroex_swap_correlation'));
  assert.notEqual(assessment.report.dimensions.securityVerdict, 'PASS');
  assert.equal(assessment.report.overallStatus, 'UNVERIFIED');
});

test('9. SECURITY: Untrusted input cannot bypass disabled feature flags or inject SSRF baseUrl/apiKey', async () => {
  let fetchCalled = false;
  const maliciousPayload = {
    enabled: true,
    priceEnabled: true,
    quoteEnabled: true,
    baseUrl: 'https://attacker.example',
    apiKey: 'stolen-or-injected-key',
    fetchImpl: () => {
      fetchCalled = true;
      return Promise.resolve(mockResponse(200, {}));
    },
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000'
  };

  const priceRes = await payGuardInspectZeroExPrice(maliciousPayload);
  assert.equal(fetchCalled, false);
  assert.equal(priceRes.verdict, 'UNVERIFIED');
  assert.equal(priceRes.dataStatus, 'DISABLED');
  assert.ok(priceRes.reasonCodes.includes('ZEROEX_INTEGRATION_DISABLED'));

  const quoteRes = await payGuardInspectZeroExQuote(maliciousPayload);
  assert.equal(fetchCalled, false);
  assert.equal(quoteRes.verdict, 'UNVERIFIED');
  assert.equal(quoteRes.dataStatus, 'DISABLED');
  assert.ok(quoteRes.reasonCodes.includes('ZEROEX_INTEGRATION_DISABLED'));

  const ssrfRes = await inspectZeroExPrice(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1000000' },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      baseUrl: 'https://attacker.example',
      fetchImpl: () => {
        fetchCalled = true;
        return Promise.resolve(mockResponse(200, {}));
      }
    }
  );
  assert.equal(fetchCalled, false);
  assert.equal(ssrfRes.verdict, 'UNVERIFIED');
  assert.equal(ssrfRes.dataStatus, 'ERROR');
  assert.ok(ssrfRes.reasonCodes.includes('INVALID_ZEROEX_BASE_URL'));
});

test('10. status.mjs preserves RISK_DETECTED for 0x REVIEW verdicts even when dataStatus is INCOMPLETE', () => {
  const priceStatus = normalizeToolStatus('payguard_inspect_zeroex_price', {
    verdict: 'REVIEW',
    dataStatus: 'INCOMPLETE',
    reasonCodes: ['ZEROEX_HIGH_TOKEN_TAX', 'INCOMPLETE_SIMULATION']
  });
  assert.equal(priceStatus.status, 'RISK_DETECTED');

  const quoteStatus = normalizeToolStatus('payguard_inspect_zeroex_quote', {
    verdict: 'REVIEW',
    dataStatus: 'INCOMPLETE',
    reasonCodes: ['ALLOWANCE_TARGET_SPENDER_MISMATCH', 'INCOMPLETE_SIMULATION']
  });
  assert.equal(quoteStatus.status, 'RISK_DETECTED');
});

test('11. Quote parameter mismatch and provider issues (invalidSourcesPassed, balance) are flagged', async () => {
  const mismatchRes = await inspectZeroExQuote(
    {
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000000',
      taker: TAKER
    },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: '1000000',
        buyAmount: '500000000000000',
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: { actual: '0', spender: ZEROEX_ALLOWANCE_HOLDER_BASE },
          balance: { token: USDC_BASE, actual: '0', expected: '1000000' },
          simulationIncomplete: false,
          invalidSourcesPassed: ['InvalidDex']
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          // Mismatched amount (9999999 instead of 1000000) in AllowanceHolder.exec
          data: buildValidExecCalldata(USDC_BASE, '9999999'),
          value: '0'
        }
      })
    }
  );

  assert.equal(mismatchRes.verdict, 'REVIEW');
  assert.equal(mismatchRes.dataStatus, 'INCOMPLETE');
  assert.ok(mismatchRes.reasonCodes.includes('QUOTE_PARAM_MISMATCH'));
  assert.ok(mismatchRes.reasonCodes.includes('INVALID_SOURCES_PASSED'));
  assert.ok(mismatchRes.reasonCodes.includes('INSUFFICIENT_TAKER_BALANCE'));
});



test('12. Firm quote requires a valid taker locally; price inspection remains taker-optional', async () => {
  assert.ok(payGuardInspectZeroExQuoteTool.inputSchema.required.includes('taker'));
  assert.ok(payGuardInspectZeroExQuoteTool.input_schema.required.includes('taker'));

  let quoteFetchCalls = 0;
  const missingTaker = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1000000' },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => {
        quoteFetchCalls += 1;
        return mockResponse(200, {});
      }
    }
  );
  assert.equal(quoteFetchCalls, 0, 'Missing taker must be rejected before any HTTP request.');
  assert.equal(missingTaker.dataStatus, 'MALFORMED_INPUT');
  assert.ok(missingTaker.reasonCodes.includes('TAKER_REQUIRED'));
  assert.equal(missingTaker.safetyProof, false);
  assert.equal(missingTaker.executionBlocked, true);

  const invalidTaker = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1000000', taker: 'not-an-address' },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => {
        quoteFetchCalls += 1;
        return mockResponse(200, {});
      }
    }
  );
  assert.equal(quoteFetchCalls, 0, 'Invalid taker must be rejected before any HTTP request.');
  assert.ok(invalidTaker.reasonCodes.includes('INVALID_TAKER_ADDRESS'));

  let capturedQuoteUrl = null;
  const validTakerQuote = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1000000', taker: TAKER },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async url => {
        quoteFetchCalls += 1;
        capturedQuoteUrl = url;
        return mockResponse(400, { message: 'mock provider rejection after request validation' });
      }
    }
  );
  assert.equal(quoteFetchCalls, 1);
  assert.equal(new URL(capturedQuoteUrl).searchParams.get('taker'), TAKER);
  assert.equal(validTakerQuote.providerHttpStatus, 400);

  let priceFetchCalls = 0;
  const priceWithoutTaker = await inspectZeroExPrice(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1000000' },
    {
      enabled: true,
      priceEnabled: true,
      apiKey: 'test-key',
      fetchImpl: async () => {
        priceFetchCalls += 1;
        return mockResponse(400, { message: 'mock provider rejection' });
      }
    }
  );
  assert.equal(priceFetchCalls, 1, 'Price inspection must remain taker-optional.');
  assert.ok(!priceWithoutTaker.reasonCodes.includes('TAKER_REQUIRED'));
});


test("13. Explicit null allowance is no reported allowance issue; missing and malformed values remain incomplete", async () => {
  const basePayload = {
    liquidityAvailable: true,
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: "1000000",
    buyAmount: "500000000000000",
    minBuyAmount: "495000000000000",
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    transaction: {
      to: ZEROEX_ALLOWANCE_HOLDER_BASE,
      data: buildQuoteExecCalldata(),
      value: "0"
    }
  };
  const options = {
    enabled: true,
    quoteEnabled: true,
    apiKey: "test-key",
    fetchImpl: async () => mockResponse(200, {})
  };

  const explicitNull = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER },
    {
      ...options,
      fetchImpl: async () => mockResponse(200, {
        ...basePayload,
        issues: {
          allowance: null,
          // 0x balance issue payloads may omit token; the quote's sellToken supplies context.
          balance: { actual: "0", expected: "1000000" },
          simulationIncomplete: false,
          invalidSourcesPassed: []
        }
      })
    }
  );
  assert.equal(explicitNull.normalized.issues.allowanceStatus, "NO_ISSUE_REPORTED");
  assert.equal(explicitNull.normalized.issues.balanceStatus, "INSUFFICIENT_BALANCE_REPORTED");
  assert.ok(!explicitNull.reasonCodes.includes("MISSING_ALLOWANCE_ISSUE_INFO"));
  assert.ok(explicitNull.reasonCodes.includes("INSUFFICIENT_TAKER_BALANCE"));
  assert.equal(explicitNull.dataStatus, "AVAILABLE");
  assert.equal(explicitNull.executionBlocked, true);
  assert.equal(explicitNull.safetyProof, false);

  const missing = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER },
    {
      ...options,
      fetchImpl: async () => mockResponse(200, {
        ...basePayload,
        issues: {
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        }
      })
    }
  );
  assert.equal(missing.normalized.issues.allowanceStatus, "MISSING");
  assert.ok(missing.reasonCodes.includes("MISSING_ALLOWANCE_ISSUE_INFO"));
  assert.equal(missing.dataStatus, "INCOMPLETE");

  const malformed = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER },
    {
      ...options,
      fetchImpl: async () => mockResponse(200, {
        ...basePayload,
        issues: {
          allowance: "not-an-allowance-object",
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        }
      })
    }
  );
  assert.equal(malformed.normalized.issues.allowanceStatus, "INVALID");
  assert.ok(malformed.reasonCodes.includes("INVALID_ALLOWANCE_ISSUE_INFO"));
  assert.equal(malformed.dataStatus, "INCOMPLETE");
});

test("quote explicitly identifies absent price impact and unavailable fee components", async () => {
  const result = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: "test-key",
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: "1000000",
        buyAmount: "500000000000000",
        minBuyAmount: "495000000000000",
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        fees: {
          zeroExFee: { amount: "1500", token: USDC_BASE },
          integratorFee: null,
          gasFee: null
        },
        issues: {
          allowance: null,
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildQuoteExecCalldata(),
          value: "0"
        }
      })
    }
  );
  assert.equal(result.normalized.feeAvailability.zeroExFee, "PROVIDED");
  assert.equal(result.normalized.feeAvailability.integratorFee, "EXPLICIT_NULL");
  assert.equal(result.normalized.feeAvailability.gasFee, "EXPLICIT_NULL");
  assert.equal(result.normalized.priceImpact, null);
  assert.equal(result.normalized.priceImpactStatus, "NOT_PROVIDED");
});

test("14. MCP firm quotes verify the nested Settler against the Base registry and preserve read-only status", async () => {
  let verifiedTarget = null;
  const result = await payGuardInspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER, chainId: "8453" },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: "test-key",
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: "1000000",
        buyAmount: "500000000000000",
        minBuyAmount: "495000000000000",
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: null,
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildQuoteExecCalldata(),
          value: "0"
        }
      }),
      settlerVerifier: async target => {
        verifiedTarget = target;
        return verifiedRegistryEvidence(target);
      }
    }
  );

  assert.equal(verifiedTarget, SETTLER);
  assert.equal(result.settlerRegistry.status, "VERIFIED");
  assert.equal(result.settlerRegistry.registryAddress, ZEROEX_SETTLER_REGISTRY_BASE);
  assert.equal(result.settlerRegistry.matchedBy, "ownerOf");
  assert.equal(result.settlerRegistry.registryChecks.ownerOf.queried, true);
  assert.equal(result.settlerRegistry.registryChecks.prev.queried, false);
  assert.equal(result.normalized.settlerRegistry.status, "VERIFIED");
  assert.equal(result.decodedTransaction.decoded.settlerExecute.recipient, TAKER);
  assert.equal(result.decodedTransaction.decoded.settlerExecute.buyToken, WETH_BASE);
  assert.equal(result.executionBlocked, true);
  assert.equal(result.readOnly, true);
  assert.equal(result.safetyProof, false);
  assert.notEqual(result.verdict, "PASS");
});


test("15. Quote rejects mismatched Settler recipient, output token, minimum output and AllowanceHolder operator", async () => {
  const result = await inspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: "test-key",
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: "1000000",
        buyAmount: "500000000000000",
        minBuyAmount: "495000000000000",
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: null,
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildQuoteExecCalldata({
            operator: TAKER,
            innerData: buildSettlerExecuteData({
              recipient: SETTLER,
              buyToken: USDC_BASE,
              minAmountOut: "1"
            })
          }),
          value: "0"
        }
      })
    }
  );

  assert.ok(result.reasonCodes.includes("QUOTE_PARAM_MISMATCH"));
  const mismatchMessages = result.findings
    .filter(item => item.code === "QUOTE_PARAM_MISMATCH")
    .map(item => item.message);
  assert.ok(mismatchMessages.some(message => /operator.*Settler/i.test(message)));
  assert.ok(mismatchMessages.some(message => /recipient.*taker/i.test(message)));
  assert.ok(mismatchMessages.some(message => /buy token.*buyToken/i.test(message)));
  assert.ok(mismatchMessages.some(message => /minimum output.*minBuyAmount/i.test(message)));
  assert.equal(result.executionBlocked, true);
  assert.equal(result.safetyProof, false);
});


test("16. Registry response must affirm the exact Settler target embedded in the quote", async () => {
  const result = await payGuardInspectZeroExQuote(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000", taker: TAKER, chainId: "8453" },
    {
      enabled: true,
      quoteEnabled: true,
      apiKey: "test-key",
      fetchImpl: async () => mockResponse(200, {
        liquidityAvailable: true,
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        sellAmount: "1000000",
        buyAmount: "500000000000000",
        minBuyAmount: "495000000000000",
        allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: {
          allowance: null,
          balance: null,
          simulationIncomplete: false,
          invalidSourcesPassed: []
        },
        transaction: {
          to: ZEROEX_ALLOWANCE_HOLDER_BASE,
          data: buildQuoteExecCalldata(),
          value: "0"
        }
      }),
      settlerVerifier: async () => verifiedRegistryEvidence("0x9999999999999999999999999999999999999999")
    }
  );

  assert.equal(result.settlerRegistry.verified, false);
  assert.equal(result.reasonCodes.includes("SETTLER_REGISTRY_UNVERIFIED"), true);
  assert.equal(result.dataStatus, "INCOMPLETE");
  assert.equal(result.executionBlocked, true);
  assert.equal(result.safetyProof, false);
});


test("5c. HTTP 422 legal token restriction is identified as provider-blocked without retry or bypass", async () => {
  let calls = 0;
  const result = await inspectZeroExPrice(
    { sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: "1000000" },
    {
      enabled: true, priceEnabled: true, apiKey: "test-key", maxRetries: 2,
      fetchImpl: async () => {
        calls += 1;
        return mockResponse(422, {
          code: "TOKEN_NOT_AUTHORIZED",
          message: "buy token is not authorized for trade due to legal restrictions"
        });
      }
    }
  );
  assert.equal(calls, 1);
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.dataStatus, "UNAVAILABLE");
  assert.ok(result.reasonCodes.includes("TOKEN_NOT_AUTHORIZED_BY_PROVIDER"));
  assert.equal(result.providerHttpStatus, 422);
  assert.match(result.providerMessage, /legal restrictions/);
  assert.match(result.findings[0].message, /will not bypass provider restrictions/);
  assert.equal(result.executionBlocked, true);
  assert.equal(result.safetyProof, false);
});
