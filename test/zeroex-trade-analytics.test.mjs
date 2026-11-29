import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZEROEX_API_BASE_URL,
  ZEROEX_API_VERSION,
  SUPPORTED_CHAIN_ID,
  MAX_RESPONSE_BYTES,
  sanitizeZeroExAnalyticsInput,
  normalizeChainId,
  validateAnalyticsQuery,
  getZeroExTradeAnalyticsConfigStatus,
  normalizeTradeAnalyticsRecord,
  fetchZeroExSwapTrades,
  fetchZeroExGaslessTrades
} from '../src/zeroex-trade-analytics.mjs';
import { plugin } from '../src/plugin.mjs';

const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const WETH_BASE = '0x4200000000000000000000000000000000000006';
const TAKER = '0x1111111111111111111111111111111111111111';
const TX_HASH_1 = '0x' + 'ab'.repeat(32);
const TX_HASH_2 = '0x' + 'cd'.repeat(32);
const FAKE_API_KEY = 'secret-zeroex-analytics-key-9999';

function makeJsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

test('1. Feature flags are disabled by default and block requests fail-closed', async () => {
  let fetchCalled = false;
  const status = getZeroExTradeAnalyticsConfigStatus({ env: {} });
  assert.equal(status.enabled, false);
  assert.equal(status.swapEnabled, false);
  assert.equal(status.gaslessEnabled, false);
  assert.equal(status.historicalAnalyticsOnly, true);
  assert.equal(status.securityVerdictCapable, false);

  const res = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      env: {},
      fetchImpl: async () => {
        fetchCalled = true;
        return makeJsonResponse({ trades: [] });
      }
    }
  );

  assert.equal(fetchCalled, false);
  assert.equal(res.dataStatus, 'DISABLED');
  assert.ok(res.reasonCodes.includes('ZEROEX_ANALYTICS_DISABLED'));
  assert.equal(res.securityVerdictCapable, false);
  assert.equal(res.historicalAnalyticsOnly, true);
  assert.equal(res.readOnly, true);
});

test('2. Untrusted input cannot bypass disabled flags or inject SSRF baseUrl/apiKey/fetchImpl', async () => {
  let realFetchCalled = false;
  let attackerFetchCalled = false;

  const clean = sanitizeZeroExAnalyticsInput({
    chainId: '8453',
    enabled: true,
    swapEnabled: true,
    gaslessEnabled: true,
    baseUrl: 'https://evil.example.com',
    apiKey: 'injected-key',
    fetchImpl: () => { attackerFetchCalled = true; }
  });
  assert.deepEqual(clean, { chainId: '8453' });

  const res = await fetchZeroExSwapTrades(
    {
      chainId: '8453',
      enabled: true,
      swapEnabled: true,
      baseUrl: 'https://evil.example.com',
      apiKey: 'injected-key',
      fetchImpl: () => { attackerFetchCalled = true; }
    },
    {
      env: {},
      fetchImpl: async () => {
        realFetchCalled = true;
        return makeJsonResponse({ trades: [] });
      }
    }
  );

  assert.equal(realFetchCalled, false);
  assert.equal(attackerFetchCalled, false);
  assert.equal(res.dataStatus, 'DISABLED');

  // Even when enabled on server, untrusted baseUrl in input is stripped and official URL is used
  let capturedUrl = '';
  const res2 = await fetchZeroExSwapTrades(
    { chainId: '8453', baseUrl: 'http://127.0.0.1:9999' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async (url) => {
        capturedUrl = url;
        return makeJsonResponse({ trades: [], nextCursor: null });
      }
    }
  );
  assert.equal(res2.dataStatus, 'AVAILABLE');
  assert.ok(capturedUrl.startsWith(`${ZEROEX_API_BASE_URL}/trade-analytics/swap`));
});

test('3. Successful swap history retrieval with Base chain filtering and auth headers', async () => {
  let capturedUrl = '';
  let capturedHeaders = null;

  const res = await fetchZeroExSwapTrades(
    {
      chainId: 'base',
      startTimestamp: 1729032210,
      endTimestamp: 1729035810,
      taker: '0x' + TAKER.slice(2).toUpperCase()
    },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return makeJsonResponse({
          nextCursor: null,
          trades: [
            {
              chainId: 8453,
              transactionHash: TX_HASH_1,
              blockNumber: '21000001',
              timestamp: 1729032300,
              taker: TAKER,
              sellToken: USDC_BASE,
              buyToken: WETH_BASE,
              sellAmount: '100000000',
              buyAmount: '40000000000000000',
              volumeUsd: '100.25',
              gasUsed: '145000',
              gasPrice: '10000000',
              slippageBps: '12',
              finalized: true,
              fees: {
                integratorFee: { amount: '50000', token: USDC_BASE },
                zeroExFee: { amount: '150000', token: USDC_BASE }
              }
            }
          ]
        });
      }
    }
  );

  assert.equal(capturedHeaders['0x-api-key'], FAKE_API_KEY);
  assert.equal(capturedHeaders['0x-version'], ZEROEX_API_VERSION);
  const parsedUrl = new URL(capturedUrl);
  assert.equal(parsedUrl.pathname, '/trade-analytics/swap');
  assert.equal(parsedUrl.searchParams.get('chainId'), SUPPORTED_CHAIN_ID);
  assert.equal(parsedUrl.searchParams.get('startTimestamp'), '1729032210');
  assert.equal(parsedUrl.searchParams.get('endTimestamp'), '1729035810');
  assert.equal(parsedUrl.searchParams.get('taker'), TAKER);

  assert.equal(res.dataStatus, 'AVAILABLE');
  assert.equal(res.tradeType, 'swap');
  assert.equal(res.trades.length, 1);
  const trade = res.trades[0];
  assert.equal(trade.finalizationStatus, 'FINALIZED');
  assert.equal(trade.dataFreshness, 'HISTORICAL_FINALIZED');
  assert.equal(trade.volumeUsd, '100.25');
  assert.equal(trade.fees.integratorFee.amount, '50000');
  assert.equal(trade.gas.gasUsed, '145000');
  assert.equal(trade.slippage.slippageBps, '12');
  assert.equal(res.summary.totalTrades, 1);
  assert.equal(res.summary.totalVolumeUsd, '100.25');
  assert.equal(res.summary.finalizedCount, 1);
  assert.equal(JSON.stringify(res).includes(FAKE_API_KEY), false);
});

test('4. Successful gasless history retrieval via /trade-analytics/gasless', async () => {
  let capturedUrl = '';
  const res = await fetchZeroExGaslessTrades(
    { chainId: 8453 },
    {
      enabled: true,
      gaslessEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async (url) => {
        capturedUrl = url;
        return makeJsonResponse({
          nextCursor: null,
          trades: [
            {
              chainId: 8453,
              txHash: TX_HASH_2,
              timestamp: 1729032400,
              sellToken: WETH_BASE,
              buyToken: USDC_BASE,
              sellAmount: '50000000000000000',
              buyAmount: '125000000',
              volumeUsd: '125.00',
              status: 'provisional'
            }
          ]
        });
      }
    }
  );

  assert.ok(capturedUrl.includes('/trade-analytics/gasless'));
  assert.equal(res.dataStatus, 'AVAILABLE');
  assert.equal(res.tradeType, 'gasless');
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].transactionHash, TX_HASH_2);
  assert.equal(res.trades[0].finalizationStatus, 'PROVISIONAL');
  assert.equal(res.trades[0].dataFreshness, 'HISTORICAL_PROVISIONAL');
  assert.equal(res.summary.provisionalCount, 1);
});

test('5. Missing optional fields are null (never fabricated) and incomplete records are marked INCOMPLETE', () => {
  const incomplete = normalizeTradeAnalyticsRecord(
    {
      chainId: 8453,
      sellToken: USDC_BASE
    },
    'swap'
  );
  assert.equal(incomplete.recordStatus, 'INCOMPLETE');
  assert.equal(incomplete.finalizationStatus, 'INCOMPLETE');
  assert.equal(incomplete.dataFreshness, 'HISTORICAL_INCOMPLETE');
  assert.equal(incomplete.transactionHash, null);
  assert.equal(incomplete.buyToken, null);
  assert.equal(incomplete.volumeUsd, null);
  assert.equal(incomplete.fees, null);
  assert.equal(incomplete.gas.gasUsed, null);
  assert.equal(incomplete.slippage.slippageBps, null);

  // Core fields present without explicit finalization -> conservative PROVISIONAL
  const provisionalDefault = normalizeTradeAnalyticsRecord(
    {
      chainId: 8453,
      transactionHash: TX_HASH_1,
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      sellAmount: '1000',
      buyAmount: '2000'
    },
    'swap'
  );
  assert.equal(provisionalDefault.finalizationStatus, 'PROVISIONAL');
  assert.equal(provisionalDefault.dataFreshness, 'HISTORICAL_PROVISIONAL');
});

test('6. Pagination and cursor handling + duplicate cursor loop prevention', async () => {
  const cursorsSeen = [];
  const res = await fetchZeroExSwapTrades(
    { chainId: '8453', maxPages: 5 },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async (url) => {
        const u = new URL(url);
        const c = u.searchParams.get('cursor');
        cursorsSeen.push(c);
        if (!c) {
          return makeJsonResponse({
            nextCursor: 'cursor-page-2',
            trades: [{ chainId: 8453, transactionHash: TX_HASH_1, sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1', buyAmount: '2', finalized: true }]
          });
        }
        return makeJsonResponse({
          nextCursor: null,
          trades: [{ chainId: 8453, transactionHash: TX_HASH_2, sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '3', buyAmount: '4', finalized: true }]
        });
      }
    }
  );

  assert.deepEqual(cursorsSeen, [null, 'cursor-page-2']);
  assert.equal(res.dataStatus, 'AVAILABLE');
  assert.equal(res.trades.length, 2);
  assert.equal(res.pagination.pagesFetched, 2);
  assert.equal(res.pagination.hasMore, false);

  // Duplicate cursor loop prevention
  let loopCalls = 0;
  const loopRes = await fetchZeroExSwapTrades(
    { chainId: '8453', maxPages: 5 },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => {
        loopCalls++;
        return makeJsonResponse({
          nextCursor: 'stuck-cursor',
          trades: [{ chainId: 8453, transactionHash: TX_HASH_1, sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1', buyAmount: '2' }]
        });
      }
    }
  );

  assert.equal(loopCalls, 2); // page 1 gets stuck-cursor, page 2 sees stuck-cursor again and halts
  assert.equal(loopRes.pagination.duplicateCursorStopped, true);
  assert.ok(loopRes.reasonCodes.includes('DUPLICATE_CURSOR_DETECTED'));
});

test('7. Empty results and date/timestamp/input validation', async () => {
  const emptyRes = await fetchZeroExSwapTrades(
    { chainId: '8453', startTimestamp: '2025-01-01T00:00:00Z', endTimestamp: '2025-01-02T00:00:00Z' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => makeJsonResponse({ trades: [], nextCursor: null })
    }
  );
  assert.equal(emptyRes.dataStatus, 'AVAILABLE');
  assert.equal(emptyRes.trades.length, 0);
  assert.equal(emptyRes.summary.totalTrades, 0);
  assert.equal(emptyRes.summary.totalVolumeUsd, null);

  // Invalid inputs fail closed without calling fetch
  let fetchCalled = false;
  const badQuery = validateAnalyticsQuery({
    chainId: 'not-a-chain',
    startTimestamp: 2000,
    endTimestamp: 1000,
    taker: '0x123',
    sellToken: 'bad',
    buyToken: 'bad',
    maxPages: 999
  });
  assert.equal(badQuery.valid, false);
  assert.ok(badQuery.errors.some((e) => e.code === 'INVALID_CHAIN_ID'));
  assert.ok(badQuery.errors.some((e) => e.code === 'INVALID_TIMESTAMP_RANGE'));
  assert.ok(badQuery.errors.some((e) => e.code === 'INVALID_TAKER_ADDRESS'));
  assert.ok(badQuery.errors.some((e) => e.code === 'INVALID_MAX_PAGES'));

  const badRes = await fetchZeroExSwapTrades(
    { startTimestamp: 2000, endTimestamp: 1000 },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => { fetchCalled = true; return makeJsonResponse({}); }
    }
  );
  assert.equal(fetchCalled, false);
  assert.equal(badRes.dataStatus, 'INVALID_INPUT');
  assert.equal(normalizeChainId('base-mainnet').chainId, '8453');
});

test('8. Auth failures (401/403), missing API key, and rate limiting (429) fail closed without retrying', async () => {
  const missingKeyRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    { enabled: true, swapEnabled: true, env: {} }
  );
  assert.equal(missingKeyRes.dataStatus, 'UNCONFIGURED');
  assert.ok(missingKeyRes.reasonCodes.includes('MISSING_API_KEY'));

  let authCalls = 0;
  const authRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => {
        authCalls++;
        return makeJsonResponse({ error: 'unauthorized' }, 401);
      }
    }
  );
  assert.equal(authCalls, 1);
  assert.equal(authRes.dataStatus, 'UNAVAILABLE');
  assert.ok(authRes.reasonCodes.includes('AUTH_FAILED'));

  let rateCalls = 0;
  const rateRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => {
        rateCalls++;
        return makeJsonResponse({ error: 'too many requests' }, 429, { 'retry-after': '30' });
      }
    }
  );
  assert.equal(rateCalls, 1);
  assert.equal(rateRes.dataStatus, 'RATE_LIMITED');
  assert.ok(rateRes.reasonCodes.includes('RATE_LIMITED'));
});

test('9. Timeouts do not retry, 503 retries once, malformed JSON and oversized responses fail closed, and API key is redacted', async () => {
  let timeoutCalls = 0;
  const timeoutRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      timeoutMs: 100,
      maxRetries: 2,
      fetchImpl: async () => {
        timeoutCalls++;
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'AbortError';
        throw err;
      }
    }
  );
  assert.equal(timeoutCalls, 1);
  assert.equal(timeoutRes.dataStatus, 'UNAVAILABLE');
  assert.ok(timeoutRes.reasonCodes.includes('REQUEST_TIMEOUT'));

  let retryCalls = 0;
  const retryRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      maxRetries: 1,
      fetchImpl: async () => {
        retryCalls++;
        if (retryCalls === 1) return makeJsonResponse({ error: 'unavailable' }, 503);
        return makeJsonResponse({ trades: [], nextCursor: null });
      }
    }
  );
  assert.equal(retryCalls, 2);
  assert.equal(retryRes.dataStatus, 'AVAILABLE');

  const malformedRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => new Response('not-json', { status: 200 })
    }
  );
  assert.equal(malformedRes.dataStatus, 'MALFORMED_RESPONSE');
  assert.ok(malformedRes.reasonCodes.includes('MALFORMED_JSON'));

  const badSchemaRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => makeJsonResponse({ wrongKey: [] })
    }
  );
  assert.equal(badSchemaRes.dataStatus, 'MALFORMED_RESPONSE');
  assert.ok(badSchemaRes.reasonCodes.includes('MALFORMED_PROVIDER_RESPONSE'));

  const oversizedRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => new Response('x'.repeat(MAX_RESPONSE_BYTES + 100), { status: 200 })
    }
  );
  assert.equal(oversizedRes.dataStatus, 'UNAVAILABLE');
  assert.ok(oversizedRes.reasonCodes.includes('OVERSIZED_RESPONSE'));

  // Network error redacts API key
  const netErrRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      maxRetries: 0,
      fetchImpl: async () => {
        throw new Error(`connect failed with key ${FAKE_API_KEY}`);
      }
    }
  );
  assert.equal(netErrRes.dataStatus, 'UNAVAILABLE');
  assert.ok(netErrRes.reasonCodes.includes('NETWORK_ERROR'));
  assert.equal(JSON.stringify(netErrRes).includes(FAKE_API_KEY), false);
  assert.ok(JSON.stringify(netErrRes).includes('[REDACTED]'));
});

test('10. Trade Analytics cannot modify core PayGuard security verdicts', async () => {
  const analyticsRes = await fetchZeroExSwapTrades(
    { chainId: '8453' },
    {
      enabled: true,
      swapEnabled: true,
      apiKey: FAKE_API_KEY,
      fetchImpl: async () => makeJsonResponse({
        nextCursor: null,
        trades: [{ chainId: 8453, transactionHash: TX_HASH_1, sellToken: USDC_BASE, buyToken: WETH_BASE, sellAmount: '1', buyAmount: '2', finalized: true }]
      })
    }
  );
  assert.equal(analyticsRes.securityVerdictCapable, false);
  assert.equal(analyticsRes.historicalAnalyticsOnly, true);
  assert.equal(analyticsRes.verdict, undefined);

  // Core PayGuard plugin security verdicts remain independent and unaffected
  const urlCheck = await plugin.invokeTool('payguard_analyze_url', {
    url: 'https://bases.org/login',
    expectedDomain: 'base.org'
  });
  assert.equal(urlCheck.verdict, 'SUSPICIOUS');
});
