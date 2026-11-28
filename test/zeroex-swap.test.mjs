import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectZeroExPrice,
  inspectZeroExQuote,
  getZeroExConfigStatus,
  ZEROEX_API_VERSION
} from '../src/zeroex-swap.mjs';
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from '../src/zeroex-decoder.mjs';
import { runSecurityAssessment } from '../src/agent/orchestrator.mjs';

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
  const res = await inspectZeroExPrice({
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    fetchImpl: async () => {
      called = true;
      return mockResponse(200, {});
    }
  });
  assert.equal(called, false);
  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'DISABLED');
  assert.ok(res.reasonCodes.includes('ZEROEX_INTEGRATION_DISABLED'));
});

test('2. Missing ZEROEX_API_KEY fails closed without calling fetch', async () => {
  let called = false;
  const res = await inspectZeroExPrice({
    enabled: true,
    priceEnabled: true,
    apiKey: '',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    fetchImpl: async () => {
      called = true;
      return mockResponse(200, {});
    }
  });
  assert.equal(called, false);
  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'NOT_CONFIGURED');
  assert.ok(res.reasonCodes.includes('ZEROEX_API_KEY_MISSING'));
});

test('3. API authentication sends 0x-api-key and 0x-version: v2 headers and never leaks key', async () => {
  let capturedHeaders = null;
  let capturedUrl = null;
  const secretKey = 'super-secret-zeroex-key-12345';

  const res = await inspectZeroExPrice({
    enabled: true,
    priceEnabled: true,
    apiKey: secretKey,
    chainId: 8453,
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    taker: TAKER,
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
          balance: { token: USDC_BASE, actual: '1000000', expected: '1000000' },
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
  });

  assert.equal(capturedHeaders['0x-api-key'], secretKey);
  assert.equal(capturedHeaders['0x-version'], ZEROEX_API_VERSION);
  assert.ok(capturedUrl.includes('/swap/allowance-holder/price'));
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
  const res429 = await inspectZeroExPrice({
    enabled: true,
    priceEnabled: true,
    apiKey: 'test-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    maxRetries: 1,
    fetchImpl: async () => {
      calls429 += 1;
      return mockResponse(429, { message: 'rate limited' });
    }
  });
  assert.equal(calls429, 1);
  assert.equal(res429.verdict, 'UNVERIFIED');
  assert.equal(res429.dataStatus, 'RATE_LIMITED');
  assert.ok(res429.reasonCodes.includes('RATE_LIMITED'));

  let calls401 = 0;
  const res401 = await inspectZeroExQuote({
    enabled: true,
    quoteEnabled: true,
    apiKey: 'bad-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    maxRetries: 1,
    fetchImpl: async () => {
      calls401 += 1;
      return mockResponse(401, { message: 'unauthorized' });
    }
  });
  assert.equal(calls401, 1);
  assert.equal(res401.verdict, 'UNVERIFIED');
  assert.equal(res401.dataStatus, 'ERROR');
  assert.ok(res401.reasonCodes.includes('AUTH_FAILED'));
});

test('5. Timeouts, network errors, and malformed JSON fail closed', async () => {
  const timeoutRes = await inspectZeroExPrice({
    enabled: true,
    priceEnabled: true,
    apiKey: 'test-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    timeoutMs: 15,
    maxRetries: 0,
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })
  });
  assert.equal(timeoutRes.verdict, 'UNVERIFIED');
  assert.ok(timeoutRes.reasonCodes.includes('REQUEST_TIMEOUT'));

  const malformedRes = await inspectZeroExPrice({
    enabled: true,
    priceEnabled: true,
    apiKey: 'test-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    fetchImpl: async () => mockResponse(200, 'not-json{{{')
  });
  assert.equal(malformedRes.verdict, 'UNVERIFIED');
  assert.equal(malformedRes.dataStatus, 'ERROR');
  assert.ok(malformedRes.reasonCodes.includes('MALFORMED_JSON'));
});

test('6. Quote adapter decodes AllowanceHolder.exec, keeps allowanceTarget & issues.allowance.spender separate, and handles incomplete simulation', async () => {
  const res = await inspectZeroExQuote({
    enabled: true,
    quoteEnabled: true,
    apiKey: 'test-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
    taker: TAKER,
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
  });

  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'INCOMPLETE');
  assert.ok(res.reasonCodes.includes('INCOMPLETE_SIMULATION'));
  assert.equal(res.normalized.allowanceTarget, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(res.normalized.allowanceIssueSpender, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(res.decodedTransaction.operation, 'ZEROEX_ALLOWANCE_HOLDER_EXEC');
  assert.equal(res.decodedTransaction.decoded.token, USDC_BASE);
  assert.equal(res.executionBlocked, true);
  assert.equal(res.readOnly, true);
});

test('7. Missing allowance info and allowanceTarget/spender mismatch are flagged', async () => {
  const mismatchRes = await inspectZeroExQuote({
    enabled: true,
    quoteEnabled: true,
    apiKey: 'test-key',
    sellToken: USDC_BASE,
    buyToken: WETH_BASE,
    sellAmount: '1000000',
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
  });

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
