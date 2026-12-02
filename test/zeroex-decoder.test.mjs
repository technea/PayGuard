import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeZeroExTransaction,
  ZEROEX_ALLOWANCE_HOLDER_BASE,
  ZEROEX_SELECTORS
} from '../src/zeroex-decoder.mjs';

const OPERATOR = '0x1111111111111111111111111111111111111111';
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const SETTLER = '0x2222222222222222222222222222222222222222';

function padAddress(addr) {
  return '0'.repeat(24) + addr.slice(2).toLowerCase();
}

function padUint256(val) {
  return BigInt(val).toString(16).padStart(64, '0');
}

function encodeExecCalldata({
  operator = OPERATOR,
  token = USDC_BASE,
  amount = '1000000',
  target = SETTLER,
  innerData = '0xabcdef0100000000'
} = {}) {
  const innerHex = innerData.startsWith('0x') ? innerData.slice(2) : innerData;
  const innerByteLen = innerHex.length / 2;
  const paddedInner = innerHex.padEnd(Math.ceil(innerHex.length / 64) * 64, '0');
  return (
    ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC +
    padAddress(operator) +
    padAddress(token) +
    padUint256(amount) +
    padAddress(target) +
    padUint256(160) + // 5 * 32 bytes offset
    padUint256(innerByteLen) +
    paddedInner
  );
}

test('1. Valid AllowanceHolder.exec calldata decodes parameters cleanly without returning PASS', () => {
  const data = encodeExecCalldata();
  const res = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data,
    value: '0'
  });

  assert.equal(res.verdict, 'UNVERIFIED');
  assert.notEqual(res.verdict, 'PASS');
  assert.equal(res.safetyProof, false);
  assert.equal(res.readOnly, true);
  assert.equal(res.supported, true);
  assert.equal(res.operation, 'ZEROEX_ALLOWANCE_HOLDER_EXEC');
  assert.equal(res.isCanonicalAllowanceHolder, true);
  assert.equal(res.selector, '0x2213bc0b');
  assert.equal(res.decoded.operator, OPERATOR);
  assert.equal(res.decoded.token, USDC_BASE);
  assert.equal(res.decoded.amount, '1000000');
  assert.equal(res.decoded.target, SETTLER);
  assert.equal(res.decoded.innerSelector, '0xabcdef01');
  assert.equal(res.decoded.innerDataDecoded, false);
});

test('2. Non-canonical AllowanceHolder target is flagged as REVIEW with NON_CANONICAL_ALLOWANCE_HOLDER', () => {
  const res = decodeZeroExTransaction({
    to: '0x9999999999999999999999999999999999999999',
    data: encodeExecCalldata(),
    value: '0'
  });

  assert.equal(res.verdict, 'REVIEW');
  assert.equal(res.isCanonicalAllowanceHolder, false);
  assert.ok(res.reasonCodes.includes('NON_CANONICAL_ALLOWANCE_HOLDER'));
});

test('3. Unknown selector refuses to guess and returns UNVERIFIED', () => {
  const res = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: '0xdeadbeef' + '00'.repeat(32),
    value: '0'
  });

  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.supported, false);
  assert.equal(res.operation, 'UNKNOWN_ZEROEX_SELECTOR');
  assert.equal(res.dataStatus, 'UNSUPPORTED');
  assert.ok(res.reasonCodes.includes('UNKNOWN_ZEROEX_SELECTOR'));
});

test('4. Malformed calldata, invalid addresses, and non-canonical padding return UNVERIFIED', () => {
  const badTarget = decodeZeroExTransaction({ to: '0x123', data: '0x2213bc0b' });
  assert.equal(badTarget.verdict, 'UNVERIFIED');
  assert.equal(badTarget.dataStatus, 'MALFORMED_INPUT');

  const oddHex = decodeZeroExTransaction({ to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: '0x123' });
  assert.equal(oddHex.verdict, 'UNVERIFIED');
  assert.equal(oddHex.dataStatus, 'MALFORMED_INPUT');

  const shortExec = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + '00'.repeat(32)
  });
  assert.equal(shortExec.verdict, 'UNVERIFIED');
  assert.equal(shortExec.dataStatus, 'MALFORMED_INPUT');

  // Non-canonical address padding (non-zero in top 12 bytes)
  const dirtyWord = 'ff'.repeat(12) + OPERATOR.slice(2);
  const badPaddingData =
    ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC +
    dirtyWord +
    padAddress(USDC_BASE) +
    padUint256(100) +
    padAddress(SETTLER) +
    padUint256(160) +
    padUint256(4) +
    'abcdef01'.padEnd(64, '0');
  const badPadding = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: badPaddingData
  });
  assert.equal(badPadding.verdict, 'UNVERIFIED');
  assert.ok(badPadding.reasonCodes.includes('MALFORMED_EXEC_PARAMETERS'));
});

test('5. Existing ERC-20 selector delegation preserves inspectCalldata without replacing it', () => {
  const approveData =
    '0x095ea7b3' +
    padAddress(ZEROEX_ALLOWANCE_HOLDER_BASE) +
    'f'.repeat(64); // unlimited uint256.max
  const res = decodeZeroExTransaction({
    to: USDC_BASE,
    data: approveData,
    value: '0'
  });

  assert.equal(res.verdict, 'REVIEW');
  assert.equal(res.operation, 'ERC20_APPROVE');
  assert.ok(res.erc20Inspection);
  assert.equal(res.erc20Inspection.verdict, 'REVIEW');
});

test('6. Non-32-byte-aligned dynamic offset is rejected as INVALID_DYNAMIC_OFFSET', () => {
  const unalignedData =
    ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC +
    padAddress(OPERATOR) +
    padAddress(USDC_BASE) +
    padUint256(1000000) +
    padAddress(SETTLER) +
    padUint256(161) + // not 32-byte aligned
    padUint256(4) +
    'abcdef01'.padEnd(64, '0');

  const res = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: unalignedData,
    value: '0'
  });

  assert.equal(res.verdict, 'UNVERIFIED');
  assert.equal(res.dataStatus, 'MALFORMED_INPUT');
  assert.ok(res.reasonCodes.includes('INVALID_DYNAMIC_OFFSET'));
});

test('7. Unexpected trailing calldata bytes are flagged while ERC-8021 suffix is preserved', () => {
  const withTrailing = encodeExecCalldata() + 'deadbeef'.repeat(8);
  const resTrailing = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: withTrailing,
    value: '0'
  });
  assert.equal(resTrailing.verdict, 'UNVERIFIED');
  assert.ok(resTrailing.reasonCodes.includes('TRAILING_CALLDATA_BYTES'));

  // ERC-8021 schema 0 suffix format (from ERC-8021 spec / erc8021-decoder.mjs):
  // [codes ASCII string] + [codesLength (1 byte)] + [schemaId = 0x00 (1 byte)] + [magic marker (16 bytes)]
  // codes = "test" = 74657374 (4 bytes), codesLength = 04, schemaId = 00, marker = 8021×8
  const erc8021Suffix = '74657374' + '04' + '00' + '8021'.repeat(8);
  const withErc8021 = encodeExecCalldata() + erc8021Suffix;
  const resErc8021 = decodeZeroExTransaction({
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: withErc8021,
    value: '0'
  });
  assert.equal(resErc8021.verdict, 'UNVERIFIED');
  assert.equal(resErc8021.reasonCodes.includes('TRAILING_CALLDATA_BYTES'), false);
});
