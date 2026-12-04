import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { analyzeUrlSecurity } from '../src/plugin.mjs';

function loadUrlSentinelMapping() {
  const code = readFileSync(new URL('../public/assets/js/url-sentinel-mapping.js', import.meta.url), 'utf8');
  const context = { globalThis: {} };
  context.window = context.globalThis;
  vm.runInNewContext(code, context);
  return context.globalThis.PayGuardUrlSentinel;
}

const { mapDirectApiResult, mapReviewDomainVerdict } = loadUrlSentinelMapping();

test('1. All 6 backend URL Sentinel verdicts map fail-safely without ever turning dangerous/unverified into SAFE', () => {
  const knownMalicious = mapDirectApiResult({
    verdict: 'KNOWN_MALICIOUS',
    checks: [{ id: 'threat_intelligence_match', severity: 'critical', status: 'warning', detail: 'Web Risk match' }]
  }, 'https://evil.example', 'url');
  assert.equal(knownMalicious.verdict, 'CRITICAL');
  assert.equal(knownMalicious.score, 95);
  assert.equal(knownMalicious.vectors[0].tag, 'CRIT');
  assert.ok(knownMalicious.vectors[0].text.includes('Web Risk match'));

  const suspicious = mapDirectApiResult({
    verdict: 'SUSPICIOUS',
    checks: [{ id: 'base_ecosystem_impersonation', severity: 'high', status: 'fail', detail: 'Lookalike domain' }]
  }, 'https://bases.org/login', 'url');
  assert.equal(suspicious.verdict, 'WARNING');
  assert.notEqual(suspicious.verdict, 'SAFE');
  assert.equal(suspicious.score, 65);
  assert.equal(suspicious.vectors[0].tag, 'CRIT');

  const caution = mapDirectApiResult({
    verdict: 'CAUTION',
    checks: [{ id: 'unencrypted_http', severity: 'medium', status: 'warning', detail: 'Uses HTTP' }]
  }, 'http://example.org', 'url');
  assert.equal(caution.verdict, 'WARNING');
  assert.notEqual(caution.verdict, 'SAFE');
  assert.equal(caution.score, 55);
  assert.equal(caution.vectors[0].tag, 'WARN');

  const unverified = mapDirectApiResult({
    verdict: 'UNVERIFIED',
    checks: []
  }, 'https://unknown.example', 'url');
  assert.equal(unverified.verdict, 'UNVERIFIED');
  assert.notEqual(unverified.verdict, 'SAFE');
  assert.equal(unverified.score, 55);
  assert.match(unverified.badgeText, /UNVERIFIED/);
  assert.equal(unverified.vectors.length, 1);
  assert.equal(unverified.vectors[0].tag, 'WARN');

  const noKnownThreat = mapDirectApiResult({
    verdict: 'NO_KNOWN_THREAT',
    checks: [{ id: 'threat_intelligence_no_match', severity: 'info', status: 'pass', detail: 'No Web Risk match' }]
  }, 'https://example.org', 'url');
  assert.equal(noKnownThreat.verdict, 'ADVISORY');
  assert.notEqual(noKnownThreat.verdict, 'SAFE');
  assert.match(noKnownThreat.badgeText, /NOT VERIFIED SAFE/i);

  const expectedMatch = mapDirectApiResult({
    verdict: 'EXPECTED_DOMAIN_MATCH',
    checks: [{ id: 'verified_official_base_domain', severity: 'info', status: 'pass', detail: 'Official Base domain' }]
  }, 'https://base.org', 'url');
  assert.equal(expectedMatch.verdict, 'SAFE');
  assert.equal(expectedMatch.score, 5);
  assert.equal(expectedMatch.vectors[0].tag, 'PASS');
});

test('2. EXPECTED_DOMAIN_MATCH with severe check fails safe to WARNING, and unknown verdicts map to UNVERIFIED', () => {
  const contradicted = mapDirectApiResult({
    verdict: 'EXPECTED_DOMAIN_MATCH',
    checks: [{ id: 'unicode_bidi_override', severity: 'high', status: 'fail', detail: 'Bidi override' }]
  }, 'https://base.org', 'url');
  assert.equal(contradicted.verdict, 'WARNING');
  assert.notEqual(contradicted.verdict, 'SAFE');

  const unknown = mapDirectApiResult({ verdict: 'SOMETHING_NEW_OR_INVALID' }, 'https://x.example', 'url');
  assert.equal(unknown.verdict, 'UNVERIFIED');
  assert.notEqual(unknown.verdict, 'SAFE');
  assert.equal(unknown.score, 55);
});

test('3. End-to-end analyzeUrlSecurity() output maps consistently across all cases', async () => {
  const official = await analyzeUrlSecurity({ url: 'https://base.org' });
  const mappedOfficial = mapDirectApiResult(official, 'https://base.org', 'url');
  assert.equal(mappedOfficial.verdict, 'SAFE');

  const lookalike = await analyzeUrlSecurity({ url: 'https://bases.org/login' });
  const mappedLookalike = mapDirectApiResult(lookalike, 'https://bases.org/login', 'url');
  assert.equal(lookalike.verdict, 'SUSPICIOUS');
  assert.equal(mappedLookalike.verdict, 'WARNING');
  assert.equal(mappedLookalike.score, 65);
  assert.ok(mappedLookalike.vectors.some(v => v.text.includes('base.org') || v.text.includes('Lookalike') || v.text.includes('typosquat')));

  const httpUrl = await analyzeUrlSecurity({ url: 'http://example.org' });
  const mappedHttp = mapDirectApiResult(httpUrl, 'http://example.org', 'url');
  assert.equal(httpUrl.verdict, 'CAUTION');
  assert.equal(mappedHttp.verdict, 'WARNING');
  assert.equal(mappedHttp.score, 55);

  const unindexed = await analyzeUrlSecurity({ url: 'https://example-unindexed-site.org' });
  const mappedUnindexed = mapDirectApiResult(unindexed, 'https://example-unindexed-site.org', 'url');
  assert.equal(unindexed.verdict, 'UNVERIFIED');
  assert.equal(mappedUnindexed.verdict, 'UNVERIFIED');
  assert.equal(mappedUnindexed.score, 55);
});

test('4. All three HTML pages load shared mapper and handle UNVERIFIED/ADVISORY without falling into VERIFIED SECURE', () => {
  for (const rel of ['../public/index.html', '../public/security-workspace.html', '../public/workspace.html']) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(html.includes('<script src="/assets/js/url-sentinel-mapping.js"></script>'), `${rel} must load shared mapper`);
    assert.ok(html.includes('globalThis.PayGuardUrlSentinel.mapDirectApiResult'), `${rel} must use mapDirectApiResult`);
    assert.ok(html.includes("res.verdict === 'ADVISORY' || res.verdict === 'UNVERIFIED'"), `${rel} must handle ADVISORY/UNVERIFIED explicitly`);
    assert.ok(!html.includes("action: isCrit ? 'BLOCK TRANSACTION EXECUTION' : (isWarn ? 'REVIEW BEFORE PROCEEDING' : 'VERIFIED SAFE')"), `${rel} must not contain old unsafe fallback`);
  }
});

test('5. Review workspace domain verdict mapping never treats NO_KNOWN_THREAT or unknown verdicts as PASS', () => {
  const js = readFileSync(new URL('../public/assets/js/review-workspace.js', import.meta.url), 'utf8');
  assert.ok(!js.includes('NO_KNOWN_THREAT: "PASS"'), 'review-workspace.js must not map NO_KNOWN_THREAT to PASS');
  assert.ok(js.includes('NO_KNOWN_THREAT: "UNVERIFIED"'), 'review-workspace.js must map NO_KNOWN_THREAT to UNVERIFIED');

  assert.equal(mapReviewDomainVerdict('KNOWN_MALICIOUS'), 'BLOCK');
  assert.equal(mapReviewDomainVerdict('SUSPICIOUS'), 'REVIEW');
  assert.equal(mapReviewDomainVerdict('CAUTION'), 'REVIEW');
  assert.equal(mapReviewDomainVerdict('NO_KNOWN_THREAT'), 'UNVERIFIED');
  assert.equal(mapReviewDomainVerdict('UNVERIFIED'), 'UNVERIFIED');
  assert.equal(mapReviewDomainVerdict('EXPECTED_DOMAIN_MATCH'), 'PASS');
  assert.equal(mapReviewDomainVerdict('UNKNOWN_VALUE'), 'UNVERIFIED');
});

