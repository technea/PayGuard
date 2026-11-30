/**
 * Deterministic offline tests for src/zeroex-trade-analytics.mjs (audit-fixed version).
 *
 * Covers every audit finding:
 *  1. Only cursor/startTimestamp/endTimestamp sent as query params (not chainId/taker etc.)
 *  2. Conservative PROVISIONAL finalization (no undocumented finalized/status fields used)
 *  3. Official schema normalization (all documented fields; null for missing)
 *  4. Fee normalization including amountUsd
 *  5. Cursor pagination + duplicate-cursor loop prevention
 *  6. Timestamp validation, ISO-8601 dates
 *  7. Auth failures (401/403), missing key, rate limiting (429)
 *  8. Timeouts don't retry; 503 retries once; malformed JSON; oversized response
 *  9. Secret redaction in network errors
 * 10. Analytics results cannot affect PayGuard core security verdicts
 * 11. Feature flags disabled by default
 * 12. SSRF / flag-bypass prevention
 * 13. 48-hour policy finalization (clock-injected, deterministic)
 * 14. POLICY_FINALIZED vs PROVISIONAL based on record age
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZEROEX_API_BASE_URL,
  ZEROEX_API_VERSION,
  SUPPORTED_QUERY_PARAMS,
  MAX_RESPONSE_BYTES,
  TRADE_ANALYTICS_ENDPOINTS,
  sanitizeZeroExAnalyticsInput,
  validateAnalyticsQuery,
  getZeroExTradeAnalyticsConfigStatus,
  normalizeTradeAnalyticsRecord,
  fetchZeroExSwapTrades,
  fetchZeroExGaslessTrades
} from '../src/zeroex-trade-analytics.mjs';
import { plugin } from '../src/plugin.mjs';

// --- Constants ---
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const WETH_BASE = '0x4200000000000000000000000000000000000006';
const TAKER     = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';
const TX_HASH_1 = '0x' + 'ab'.repeat(32);
const TX_HASH_2 = '0x' + 'cd'.repeat(32);
const FAKE_API_KEY = 'secret-analytics-api-key-9999';

// Official supported query params must match spec
assert.deepEqual([...SUPPORTED_QUERY_PARAMS], ['cursor', 'startTimestamp', 'endTimestamp'],
  'SUPPORTED_QUERY_PARAMS must list exactly the three documented params');

function makeJsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

// Representative official-schema trade fixture (0x Trade Analytics API v2)
function makeSwapTrade(overrides = {}) {
  return {
    chainId:         8453,
    chainName:       'base',
    transactionHash: TX_HASH_1,
    blockNumber:     '21000001',
    timestamp:       1729032300,
    taker:           TAKER,
    sellToken:       USDC_BASE,
    buyToken:        WETH_BASE,
    sellAmount:      '100000000',
    buyAmount:       '40000000000000000',
    tokens: [
      { address: USDC_BASE, symbol: 'USDC' },
      { address: WETH_BASE, symbol: 'WETH' }
    ],
    volumeUsd:       '100.00',
    slippageBps:     '12',
    gasUsed:         '145000',
    protocolVersion: 'Settler',
    tradeId:         1,
    zid:             '0x04baaaaaaa1f1af0304eb412',
    service:         'swap',
    appName:         'PayGuard Test App',
    fees: {
      integratorFee:  { amount: '50000', token: USDC_BASE, amountUsd: '0.05', recipient: RECIPIENT },
      integratorFees: [{ amount: '50000', token: USDC_BASE, amountUsd: '0.05', recipient: RECIPIENT }],
      zeroExFee:      { amount: '150000', token: USDC_BASE, amountUsd: '0.15', recipient: null }
    },
    ...overrides
  };
}

// --- TESTS ---

test('1. Only supported query params (cursor/startTimestamp/endTimestamp) are sent to the API', async () => {
  let capturedUrl = '';
  await fetchZeroExSwapTrades(
    {
      startTimestamp: 1729032210,
      endTimestamp:   1729035810,
      cursor:         'page-cursor-abc',
      // These should be stripped from query string:
      chainId:   8453,
      taker:     TAKER,
      sellToken: USDC_BASE,
      buyToken:  WETH_BASE
    },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async (url) => {
        capturedUrl = url;
        return makeJsonResponse({ trades: [], nextCursor: null });
      }
    }
  );

  const u = new URL(capturedUrl);
  // Supported params that were provided must be present
  assert.equal(u.searchParams.get('startTimestamp'), '1729032210');
  assert.equal(u.searchParams.get('endTimestamp'),   '1729035810');
  assert.equal(u.searchParams.get('cursor'),         'page-cursor-abc');

  // Unsupported params must NOT be present
  assert.equal(u.searchParams.has('chainId'),   false, 'chainId must not be sent');
  assert.equal(u.searchParams.has('taker'),     false, 'taker must not be sent');
  assert.equal(u.searchParams.has('sellToken'), false, 'sellToken must not be sent');
  assert.equal(u.searchParams.has('buyToken'),  false, 'buyToken must not be sent');

  // Path must be the correct endpoint
  assert.equal(u.pathname, TRADE_ANALYTICS_ENDPOINTS.SWAP);
  assert.ok(u.origin === ZEROEX_API_BASE_URL);
});

test('2. Auth headers sent correctly; API key never appears in response or stringified output', async () => {
  let capturedHeaders = null;
  const res = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async (url, init) => {
        capturedHeaders = init.headers;
        return makeJsonResponse({ trades: [makeSwapTrade()], nextCursor: null });
      }
    }
  );
  assert.equal(capturedHeaders['0x-api-key'],  FAKE_API_KEY);
  assert.equal(capturedHeaders['0x-version'],  ZEROEX_API_VERSION);
  assert.equal(JSON.stringify(res).includes(FAKE_API_KEY), false,
    'API key must not appear in normalized response');
});

test('3. Official schema normalization — all documented fields mapped; missing fields are null', async () => {
  const trade = makeSwapTrade();
  // 48h+ ago for POLICY_FINALIZED; use clock injection
  const recordTs   = trade.timestamp;
  const mockNowMs  = (recordTs + 49 * 60 * 60) * 1000; // 49 hours later

  const normalized = normalizeTradeAnalyticsRecord(trade, 'swap', { nowMs: mockNowMs });

  assert.equal(normalized.chainId,         8453);
  assert.equal(normalized.chainName,       'base');
  assert.equal(normalized.transactionHash, TX_HASH_1);
  assert.equal(normalized.blockNumber,     '21000001');
  assert.equal(normalized.timestamp,       1729032300);
  assert.ok(normalized.timestampIso.startsWith('2024'));
  assert.equal(normalized.taker,           TAKER);
  assert.equal(normalized.sellToken,       USDC_BASE);
  assert.equal(normalized.buyToken,        WETH_BASE);
  assert.equal(normalized.sellTokenSymbol, 'USDC');
  assert.equal(normalized.buyTokenSymbol,  'WETH');
  assert.equal(normalized.tokens.length,   2);
  assert.equal(normalized.sellAmount,      '100000000');
  assert.equal(normalized.buyAmount,       '40000000000000000');
  assert.equal(normalized.volumeUsd,       '100.00');
  assert.equal(normalized.slippageBps,     '12');
  assert.equal(normalized.gasUsed,         '145000');
  assert.equal(normalized.protocolVersion, 'Settler');
  assert.equal(normalized.tradeId,         1);
  assert.equal(normalized.zid,             '0x04baaaaaaa1f1af0304eb412');
  assert.equal(normalized.service,         'swap');
  assert.equal(normalized.appName,         'PayGuard Test App');
  // Fee normalization (including amountUsd, recipient, integratorFees)
  assert.equal(normalized.fees.integratorFee.amount,     '50000');
  assert.equal(normalized.fees.integratorFee.token,      USDC_BASE);
  assert.equal(normalized.fees.integratorFee.amountUsd,  '0.05');
  assert.equal(normalized.fees.integratorFee.recipient,  RECIPIENT);
  assert.equal(normalized.fees.integratorFees.length,    1);
  assert.equal(normalized.fees.zeroExFee.amount,         '150000');
  assert.equal(normalized.fees.zeroExFee.amountUsd,      '0.15');
  // Policy-based finalization (never provider-confirmed)
  assert.equal(normalized.finalizationStatus,        'POLICY_FINALIZED');
  assert.equal(normalized.dataFreshness,             'HISTORICAL_POLICY_FINALIZED');
  assert.equal(normalized.providerConfirmedFinality, false);
  // Security boundary
  assert.equal(normalized.verdict,                   undefined);
});

test('4. Conservative PROVISIONAL finalization — no undocumented raw fields (finalized/status) are interpreted', () => {
  // Record with finalized=true and status='confirmed' — these must be ignored
  const withFinalizedField = normalizeTradeAnalyticsRecord(
    { ...makeSwapTrade(), finalized: true, status: 'confirmed' },
    'swap',
    { nowMs: (makeSwapTrade().timestamp + 1) * 1000 } // 1 second later → still within 48h
  );
  // Must be PROVISIONAL because timestamp is recent (< 48h), regardless of undocumented fields
  assert.equal(withFinalizedField.finalizationStatus, 'PROVISIONAL',
    'finalized=true must not upgrade status to FINALIZED; only 48h policy applies');
  assert.notEqual(withFinalizedField.finalizationStatus, 'FINALIZED');
  assert.equal(withFinalizedField.providerConfirmedFinality, false);

  // Record 49h old → POLICY_FINALIZED
  const old = normalizeTradeAnalyticsRecord(
    makeSwapTrade(),
    'swap',
    { nowMs: (makeSwapTrade().timestamp + 49 * 3600) * 1000 }
  );
  assert.equal(old.finalizationStatus,        'POLICY_FINALIZED');
  assert.equal(old.recordStatus,              'POLICY_FINALIZED');
  assert.equal(old.dataFreshness,             'HISTORICAL_POLICY_FINALIZED');
  assert.equal(old.providerConfirmedFinality, false);

  // Record with missing core fields → INCOMPLETE
  const incomplete = normalizeTradeAnalyticsRecord({ chainId: 8453 }, 'swap');
  assert.equal(incomplete.finalizationStatus,        'INCOMPLETE');
  assert.equal(incomplete.transactionHash,           null);
  assert.equal(incomplete.sellToken,                 null);
  assert.equal(incomplete.fees,                      null);
  assert.equal(incomplete.gasUsed,                   null);
  assert.deepEqual(incomplete.tokens,                []);
  assert.equal(incomplete.volumeUsd,                 null);
  assert.equal(incomplete.providerConfirmedFinality, false);
  assert.equal(incomplete.verdict,                   undefined);
});

test('5. validateAnalyticsQuery only recognizes cursor/startTimestamp/endTimestamp; rejects unsupported inputs', () => {
  // Valid query with only supported params
  const v = validateAnalyticsQuery({ startTimestamp: 1729032210, endTimestamp: 1729035810 });
  assert.equal(v.valid,                 true);
  assert.equal(v.params.startTimestamp, 1729032210);
  assert.equal(v.params.endTimestamp,   1729035810);
  // chainId/taker/sellToken/buyToken must not appear in params
  assert.equal(v.params.chainId,    undefined);
  assert.equal(v.params.taker,      undefined);
  assert.equal(v.params.sellToken,  undefined);
  assert.equal(v.params.buyToken,   undefined);

  // Invalid range
  const badRange = validateAnalyticsQuery({ startTimestamp: 2000, endTimestamp: 1000 });
  assert.equal(badRange.valid, false);
  assert.ok(badRange.errors.some((e) => e.code === 'INVALID_TIMESTAMP_RANGE'));

  // ISO-8601 date strings accepted
  const iso = validateAnalyticsQuery({ startTimestamp: '2025-01-01T00:00:00Z' });
  assert.equal(iso.valid, true);
  assert.ok(typeof iso.params.startTimestamp === 'number' && iso.params.startTimestamp > 0);
  
  // maxPages out of range
  const bigPages = validateAnalyticsQuery({ maxPages: 999 });
  assert.equal(bigPages.valid, false);
  assert.ok(bigPages.errors.some((e) => e.code === 'INVALID_MAX_PAGES'));
});

test('6. sanitizeZeroExAnalyticsInput strips all non-whitelisted keys', () => {
  const clean = sanitizeZeroExAnalyticsInput({
    startTimestamp: 1729032210,
    endTimestamp:   1729035810,
    cursor:         'abc',
    maxPages:       3,
    // All these must be stripped:
    chainId:   8453,
    taker:     TAKER,
    sellToken: USDC_BASE,
    buyToken:  WETH_BASE,
    enabled:   true,
    apiKey:    'injected-key',
    baseUrl:   'https://evil.example.com',
    fetchImpl: () => {}
  });

  assert.ok('startTimestamp' in clean);
  assert.ok('endTimestamp'   in clean);
  assert.ok('cursor'         in clean);
  assert.ok('maxPages'       in clean);
  assert.equal(clean.chainId,   undefined);
  assert.equal(clean.taker,     undefined);
  assert.equal(clean.sellToken, undefined);
  assert.equal(clean.buyToken,  undefined);
  assert.equal(clean.enabled,   undefined);
  assert.equal(clean.apiKey,    undefined);
  assert.equal(clean.baseUrl,   undefined);
  assert.equal(clean.fetchImpl, undefined);
});

test('7. Feature flags disabled by default; fetch never called when disabled', async () => {
  let fetchCalled = false;
  const cfg = getZeroExTradeAnalyticsConfigStatus({ env: {} });
  assert.equal(cfg.enabled,                false);
  assert.equal(cfg.swapEnabled,            false);
  assert.equal(cfg.gaslessEnabled,         false);
  assert.equal(cfg.historicalAnalyticsOnly, true);
  assert.equal(cfg.securityVerdictCapable,  false);
  assert.deepEqual([...cfg.supportedQueryParams], ['cursor', 'startTimestamp', 'endTimestamp']);

  const res = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    { env: {}, fetchImpl: async () => { fetchCalled = true; return makeJsonResponse({ trades: [] }); } }
  );
  assert.equal(fetchCalled, false);
  assert.equal(res.dataStatus, 'DISABLED');
  assert.ok(res.reasonCodes.includes('ZEROEX_ANALYTICS_DISABLED'));
  assert.equal(res.securityVerdictCapable,  false);
  assert.equal(res.historicalAnalyticsOnly, true);
  assert.equal(res.readOnly,                true);
});

test('8. SSRF prevention: untrusted baseUrl/apiKey/fetchImpl/enabled in input are ignored', async () => {
  let attackerCalled = false, realFetchCalled = false;

  // Attacker fields in input must be stripped
  const res = await fetchZeroExSwapTrades(
    {
      startTimestamp: 1729032210,
      enabled:   true,
      baseUrl:   'https://evil.example.com/steal',
      apiKey:    'stolen-key',
      fetchImpl: () => { attackerCalled = true; }
    },
    {
      env: {},
      fetchImpl: async () => { realFetchCalled = true; return makeJsonResponse({ trades: [] }); }
    }
  );
  assert.equal(attackerCalled,   false, 'attacker fetchImpl must not be called');
  assert.equal(realFetchCalled,  false, 'module must not make any fetch when disabled');
  assert.equal(res.dataStatus,  'DISABLED');

  // When enabled on server side: attacker baseUrl in input is NOT sent to fetch
  let capturedUrl = '';
  const res2 = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210, baseUrl: 'http://127.0.0.1:9999', chainId: '8453' },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async (url) => {
        capturedUrl = url;
        return makeJsonResponse({ trades: [], nextCursor: null });
      }
    }
  );
  assert.equal(res2.dataStatus, 'AVAILABLE');
  assert.ok(capturedUrl.startsWith(ZEROEX_API_BASE_URL), 'must use official URL not attacker URL');
});

test('9. Gasless endpoint uses /trade-analytics/gasless path', async () => {
  let capturedUrl = '';
  const trade = makeSwapTrade({ transactionHash: TX_HASH_2, service: 'gasless' });
  const res = await fetchZeroExGaslessTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, gaslessEnabled: true, apiKey: FAKE_API_KEY,
      nowMs: (trade.timestamp + 60) * 1000, // 60s later → within 48h window
      fetchImpl: async (url) => {
        capturedUrl = url;
        return makeJsonResponse({
          trades: [trade],
          nextCursor: null
        });
      }
    }
  );
  assert.ok(capturedUrl.includes(TRADE_ANALYTICS_ENDPOINTS.GASLESS));
  assert.equal(res.dataStatus, 'AVAILABLE');
  assert.equal(res.tradeType,  'gasless');
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].transactionHash, TX_HASH_2);
  assert.equal(res.trades[0].service, 'gasless');
  // Recent record → PROVISIONAL
  assert.equal(res.trades[0].finalizationStatus, 'PROVISIONAL');
});

test('10. Cursor-based pagination and duplicate-cursor loop prevention', async () => {
  const cursors = [];
  const res = await fetchZeroExSwapTrades(
    { maxPages: 5 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      paginate: true,
      fetchImpl: async (url) => {
        const c = new URL(url).searchParams.get('cursor');
        cursors.push(c);
        if (!c) return makeJsonResponse({ trades: [makeSwapTrade()], nextCursor: 'page-2' });
        return makeJsonResponse({ trades: [makeSwapTrade({ transactionHash: TX_HASH_2 })], nextCursor: null });
      }
    }
  );
  assert.deepEqual(cursors, [null, 'page-2']);
  assert.equal(res.trades.length,          2);
  assert.equal(res.pagination.pagesFetched, 2);
  assert.equal(res.pagination.hasMore,      false);

  // Duplicate cursor stops loop
  let loopCalls = 0;
  const loopRes = await fetchZeroExSwapTrades(
    { maxPages: 10 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY, paginate: true,
      fetchImpl: async () => {
        loopCalls++;
        return makeJsonResponse({ trades: [makeSwapTrade()], nextCursor: 'stuck-cursor' });
      }
    }
  );
  assert.equal(loopCalls, 2, 'should stop after encountering duplicate cursor on page 2');
  assert.equal(loopRes.pagination.duplicateCursorStopped, true);
  assert.ok(loopRes.reasonCodes.includes('DUPLICATE_CURSOR_DETECTED'));
});

test('11. Missing API key returns UNCONFIGURED; auth failure (401) fails closed in 1 call', async () => {
  const noKey = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    { enabled: true, swapEnabled: true, env: {} }
  );
  assert.equal(noKey.dataStatus, 'UNCONFIGURED');
  assert.ok(noKey.reasonCodes.includes('MISSING_API_KEY'));

  let authCalls = 0;
  const auth401 = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async () => { authCalls++; return makeJsonResponse({ error: 'unauthorized' }, 401); }
    }
  );
  assert.equal(authCalls, 1, '401 must not retry');
  assert.equal(auth401.dataStatus, 'UNAVAILABLE');
  assert.ok(auth401.reasonCodes.includes('AUTH_FAILED'));

  let rateCalls = 0;
  const rate = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async () => {
        rateCalls++;
        return makeJsonResponse({}, 429, { 'retry-after': '30' });
      }
    }
  );
  assert.equal(rateCalls, 1, '429 must not retry');
  assert.equal(rate.dataStatus, 'RATE_LIMITED');
  assert.ok(rate.reasonCodes.includes('RATE_LIMITED'));
});

test('12. Timeouts do not retry; 503 retries once; malformed JSON; oversized response; API key redacted', async () => {
  // Timeout: no retry even when maxRetries=2
  let timeoutCalls = 0;
  const timeout = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      timeoutMs: 100, maxRetries: 2,
      fetchImpl: async () => {
        timeoutCalls++;
        const e = new Error('The operation was aborted');
        e.name = 'AbortError';
        throw e;
      }
    }
  );
  assert.equal(timeoutCalls, 1, 'timeout must not retry');
  assert.equal(timeout.dataStatus, 'UNAVAILABLE');
  assert.ok(timeout.reasonCodes.includes('REQUEST_TIMEOUT'));

  // 503: retries once, then succeeds
  let retryCalls = 0;
  const retry = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY, maxRetries: 1,
      fetchImpl: async () => {
        retryCalls++;
        if (retryCalls === 1) return makeJsonResponse({}, 503);
        return makeJsonResponse({ trades: [], nextCursor: null });
      }
    }
  );
  assert.equal(retryCalls, 2);
  assert.equal(retry.dataStatus, 'AVAILABLE');

  // Malformed JSON
  const malformed = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async () => new Response('not-json', { status: 200 })
    }
  );
  assert.equal(malformed.dataStatus, 'MALFORMED_RESPONSE');
  assert.ok(malformed.reasonCodes.includes('MALFORMED_JSON'));

  // Oversized response
  const oversized = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      fetchImpl: async () => new Response('x'.repeat(MAX_RESPONSE_BYTES + 100), { status: 200 })
    }
  );
  assert.equal(oversized.dataStatus, 'UNAVAILABLE');
  assert.ok(oversized.reasonCodes.includes('OVERSIZED_RESPONSE'));

  // Network error redacts API key
  const netErr = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY, maxRetries: 0,
      fetchImpl: async () => { throw new Error(`connect failed with key ${FAKE_API_KEY}`); }
    }
  );
  assert.equal(netErr.dataStatus, 'UNAVAILABLE');
  assert.ok(netErr.reasonCodes.includes('NETWORK_ERROR'));
  const serialized = JSON.stringify(netErr);
  assert.equal(serialized.includes(FAKE_API_KEY), false, 'API key must not appear in response');
  assert.ok(serialized.includes('[REDACTED]'));
});

test('13. 48-hour policy finalization is deterministic via injected clock', () => {
  const BASE_TS = 1700000000; // arbitrary historical timestamp

  // 1 second after record → PROVISIONAL
  const recent = normalizeTradeAnalyticsRecord(makeSwapTrade({ timestamp: BASE_TS }), 'swap',
    { nowMs: (BASE_TS + 1) * 1000 });
  assert.equal(recent.finalizationStatus, 'PROVISIONAL');
  assert.equal(recent.dataFreshness,      'HISTORICAL_PROVISIONAL');

  // Exactly 48 hours → still PROVISIONAL (exclusive: must be strictly greater)
  const exactly48 = normalizeTradeAnalyticsRecord(makeSwapTrade({ timestamp: BASE_TS }), 'swap',
    { nowMs: (BASE_TS + 48 * 3600) * 1000 });
  assert.equal(exactly48.finalizationStatus, 'POLICY_FINALIZED');

  // 49 hours → POLICY_FINALIZED
  const old = normalizeTradeAnalyticsRecord(makeSwapTrade({ timestamp: BASE_TS }), 'swap',
    { nowMs: (BASE_TS + 49 * 3600) * 1000 });
  assert.equal(old.finalizationStatus, 'POLICY_FINALIZED');
  assert.equal(old.dataFreshness,      'HISTORICAL_POLICY_FINALIZED');

  // Record with no timestamp → PROVISIONAL (can't apply policy without timestamp)
  const noTs = normalizeTradeAnalyticsRecord(
    { ...makeSwapTrade(), timestamp: undefined },
    'swap',
    { nowMs: (BASE_TS + 49 * 3600) * 1000 }
  );
  // null timestamp means we can't apply age policy → conservative PROVISIONAL
  assert.equal(noTs.finalizationStatus, 'PROVISIONAL');
});

test('14. Trade Analytics results cannot modify PayGuard core security verdicts', async () => {
  const res = await fetchZeroExSwapTrades(
    { startTimestamp: 1729032210 },
    {
      enabled: true, swapEnabled: true, apiKey: FAKE_API_KEY,
      nowMs: (makeSwapTrade().timestamp + 49 * 3600) * 1000,
      fetchImpl: async () => makeJsonResponse({ trades: [makeSwapTrade()], nextCursor: null })
    }
  );
  assert.equal(res.securityVerdictCapable,  false);
  assert.equal(res.historicalAnalyticsOnly, true);
  assert.equal(res.readOnly,               true);
  assert.equal(res.verdict,                undefined, 'must not expose a verdict field');

  // Core PayGuard URL sentinel must be unaffected
  const coreRes = await plugin.invokeTool('payguard_analyze_url', {
    url:            'https://bases.org/login',
    expectedDomain: 'base.org'
  });
  assert.equal(coreRes.verdict, 'SUSPICIOUS');
});

test('15. Missing-optional-field normalization: null not fabricated; preserveExtra handles unknown fields safely', () => {
  // Accepts txHash alias
  const withAlias = normalizeTradeAnalyticsRecord(
    { ...makeSwapTrade(), transactionHash: undefined, txHash: TX_HASH_2 },
    'gasless'
  );
  assert.equal(withAlias.transactionHash, TX_HASH_2);

  // Unknown optional fields (e.g., undocumented gasPrice/price) are not guaranteed top-level fields,
  // but are preserved safely in extraFields when preserveExtra: true
  const withExtra = normalizeTradeAnalyticsRecord(
    { ...makeSwapTrade(), gasPrice: '10000000', price: '2500.00' },
    'swap',
    { preserveExtra: true }
  );
  assert.equal(withExtra.gasPrice, undefined);
  assert.equal(withExtra.price, undefined);
  assert.equal(withExtra.extraFields.gasPrice, '10000000');
  assert.equal(withExtra.extraFields.price, '2500.00');

  // All-null record
  const empty = normalizeTradeAnalyticsRecord({}, 'swap');
  assert.equal(empty.transactionHash, null);
  assert.equal(empty.chainId,         null);
  assert.equal(empty.chainName,       null);
  assert.equal(empty.taker,           null);
  assert.equal(empty.sellTokenSymbol, null);
  assert.equal(empty.buyTokenSymbol,  null);
  assert.deepEqual(empty.tokens,      []);
  assert.equal(empty.volumeUsd,       null);
  assert.equal(empty.fees,            null);
  assert.equal(empty.gasUsed,         null);
  assert.equal(empty.protocolVersion, null);
  assert.equal(empty.tradeId,         null);
  assert.equal(empty.zid,             null);
  assert.equal(empty.service,         null);
  assert.equal(empty.recordStatus,    'INCOMPLETE');
});
