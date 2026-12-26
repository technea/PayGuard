/**
 * Minimal decoder for the stable 0x Settler taker-submitted execute envelope.
 * It validates the AllowedSlippage tuple and the ABI structure of bytes[] actions,
 * but deliberately does not interpret DEX-specific action selectors/arguments:
 * 0x documents those action layouts as unstable.
 */
export const ZEROEX_SETTLER_EXECUTE_SELECTOR = "0x1fff991f";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const MAX_ACTIONS = 128;

function wordAt(hex, byteOffset) {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) return null;
  const start = byteOffset * 2;
  const word = hex.slice(start, start + 64);
  return word.length === 64 && /^[0-9a-f]{64}$/i.test(word) ? word : null;
}

function uintAt(hex, byteOffset) {
  const word = wordAt(hex, byteOffset);
  return word ? BigInt("0x" + word) : null;
}

function addressAt(hex, byteOffset) {
  const word = wordAt(hex, byteOffset);
  if (!word || !/^0{24}$/i.test(word.slice(0, 24))) return null;
  const address = "0x" + word.slice(24);
  return ADDRESS_RE.test(address) ? address.toLowerCase() : null;
}

/**
 * Decode execute((address recipient,address buyToken,uint256 minAmountOut),bytes[],bytes32).
 * Selector: 0x1fff991f. Returns no PASS/safety verdict.
 */
export function decodeZeroExSettlerExecute(data, options = {}) {
  if (typeof data !== "string" || !/^0x([0-9a-f]{2})+$/i.test(data)) {
    return { ok: false, code: "MALFORMED_SETTLER_CALLDATA", message: "Settler calldata must be even-length 0x-prefixed hex." };
  }
  const normalized = data.toLowerCase();
  if (normalized.slice(0, 10) !== ZEROEX_SETTLER_EXECUTE_SELECTOR) {
    return { ok: false, code: "UNSUPPORTED_SETTLER_ENTRYPOINT", message: "The nested target is not the supported taker-submitted Settler execute() entrypoint." };
  }
  const params = normalized.slice(10);
  const totalBytes = params.length / 2;
  if (totalBytes < 160) {
    return { ok: false, code: "TRUNCATED_SETTLER_HEAD", message: "Settler execute() is missing its five ABI head words." };
  }

  const recipient = addressAt(params, 0);
  const buyToken = addressAt(params, 32);
  const minAmountOut = uintAt(params, 64);
  const actionsOffset = uintAt(params, 96);
  // A zero minAmountOut is a structurally valid AllowedSlippage value on the live
  // Base Settler: when minAmountOut == 0 and buyToken == address(0), the contract
  // skips its final slippage transfer. Decode it so the buy gate can compare the
  // real tuple. The gate still fails settler_output unless minAmountOut is positive
  // and at least the 0x minBuyAmount, and unless recipient/buyToken match.
  if (!recipient || !buyToken || minAmountOut === null ||
      actionsOffset === null || actionsOffset < 160n || actionsOffset % 32n !== 0n ||
      actionsOffset > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, code: "INVALID_SETTLER_SLIPPAGE_TUPLE", message: "Settler AllowedSlippage recipient, buy token, minimum output or actions offset is invalid." };
  }

  const arrayStart = Number(actionsOffset);
  const actionsLength = uintAt(params, arrayStart);
  if (actionsLength === null || actionsLength < 1n || actionsLength > BigInt(MAX_ACTIONS)) {
    return { ok: false, code: "INVALID_SETTLER_ACTION_ARRAY", message: "Settler actions array is empty, malformed or exceeds the decoder limit." };
  }
  const count = Number(actionsLength);
  const headStart = arrayStart + 32;
  const headEnd = headStart + count * 32;
  if (!Number.isSafeInteger(headEnd) || headEnd > totalBytes) {
    return { ok: false, code: "TRUNCATED_SETTLER_ACTION_HEAD", message: "Settler actions offset table is truncated." };
  }

  let previousEnd = headEnd;
  const actions = [];
  for (let i = 0; i < count; i += 1) {
    const relative = uintAt(params, headStart + i * 32);
    if (relative === null || relative < BigInt(count * 32) || relative > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { ok: false, code: "INVALID_SETTLER_ACTION_OFFSET", message: "A Settler action has an invalid dynamic bytes offset." };
    }
    const actionStart = headStart + Number(relative);
    if (actionStart < previousEnd || actionStart + 32 > totalBytes) {
      return { ok: false, code: "OVERLAPPING_SETTLER_ACTION_DATA", message: "Settler action data overlaps, is out of order or exceeds calldata." };
    }
    const actionLength = uintAt(params, actionStart);
    if (actionLength === null || actionLength < 4n || actionLength > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { ok: false, code: "INVALID_SETTLER_ACTION_LENGTH", message: "A Settler action is missing its 4-byte selector or has an invalid length." };
    }
    const paddedLength = Math.ceil(Number(actionLength) / 32) * 32;
    const actionEnd = actionStart + 32 + paddedLength;
    if (!Number.isSafeInteger(actionEnd) || actionEnd > totalBytes) {
      return { ok: false, code: "TRUNCATED_SETTLER_ACTION_DATA", message: "Settler action data is truncated." };
    }
    const unpaddedEnd = actionStart + 32 + Number(actionLength);
    const padding = params.slice(unpaddedEnd * 2, actionEnd * 2);
    if (!/^0*$/.test(padding)) {
      return { ok: false, code: "NON_CANONICAL_SETTLER_ACTION_PADDING", message: "Settler action ABI padding is non-zero." };
    }
    const actionPayload = params.slice((actionStart + 32) * 2, unpaddedEnd * 2);
    actions.push({
      index: i,
      selector: "0x" + actionPayload.slice(0, 8),
      payloadLengthBytes: Number(actionLength),
      payloadDecoded: false
    });
    previousEnd = actionEnd;
  }

  // AllowanceHolder forwards the taker by appending exactly 20 bytes to the
  // Settler calldata (ERC-2771 style). Those bytes are not part of the ABI
  // encoding of execute((address,address,uint256),bytes[],bytes32). Accept only
  // that exact appendix length, and only after the ABI payload itself decoded
  // canonically. Any other trailing length stays rejected.
  const trailingBytes = totalBytes - previousEnd;
  const allowanceHolderSenderAppendix = trailingBytes === 20;
  if (trailingBytes !== 0 && !allowanceHolderSenderAppendix) {
    return { ok: false, code: "TRAILING_SETTLER_CALLDATA", message: "Settler execute() contains unexpected trailing bytes." };
  }
  const trailingSender = allowanceHolderSenderAppendix
    ? "0x" + params.slice(previousEnd * 2, totalBytes * 2)
    : null;
  if (allowanceHolderSenderAppendix && options?.expectedTaker !== undefined && options?.expectedTaker !== null) {
    const expectedTaker = typeof options.expectedTaker === "string" && ADDRESS_RE.test(options.expectedTaker)
      ? options.expectedTaker.toLowerCase()
      : null;
    if (!expectedTaker || trailingSender !== expectedTaker) {
      return {
        ok: false,
        code: "TRAILING_SETTLER_SENDER_MISMATCH",
        message: "Settler execute() trailing AllowanceHolder sender does not match taker."
      };
    }
  }

  return {
    ok: true,
    decoded: {
      functionName: "execute",
      selector: ZEROEX_SETTLER_EXECUTE_SELECTOR,
      recipient,
      buyToken,
      minAmountOut: minAmountOut.toString(),
      actionsCount: count,
      allowanceHolderSenderAppendix,
      trailingSender,
      actions,
      actionPayloadsDecoded: false,
      actionAnalysisStatus: "SELECTORS_ONLY_UNSTABLE_ACTION_ABI"
    }
  };
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const UNISWAP_V3_BASIS = 1000000n;

/**
 * Settlers whose final-hop UNISWAPV3(address,uint256,bytes,uint256) layout was
 * checked against 0x-settler. A new Settler address stays blocked until that
 * layout is verified for it. Fork 0 is Uniswap V3. Fork 49 (Nami) is not listed.
 */
export const UNISWAP_V3_ACTION_SELECTOR = "0x8d68a156";
export const UNISWAP_V3_DIRECT_PAYOUT_PAYLOAD_BYTES = 228;
export const UNISWAP_V3_DIRECT_PAYOUT_PATH_BYTES = 64;
// Extended Uniswap path layout: tokenIn[20] | fee[3] | forkId[1] | tokenOut[20].
const UNISWAP_V3_PATH_FORK_ID_BYTE_OFFSET = 23;
export const DIRECT_PAYOUT_SETTLER_ALLOWLIST = Object.freeze(new Set([
  "0x7130a552999c7e2cae6b38f9336e90c457abd47d"
]));
export const DIRECT_PAYOUT_FORK_ALLOWLIST = Object.freeze(new Set([0]));

function failedProof(reason) {
  return { ok: false, reason };
}

function lastActionPayload(data) {
  const decoded = decodeZeroExSettlerExecute(data);
  if (!decoded.ok) return { decoded, payload: null };
  const normalized = data.toLowerCase();
  const params = normalized.slice(10);
  const actionsOffset = Number(uintAt(params, 96));
  const count = Number(uintAt(params, actionsOffset));
  const headStart = actionsOffset + 32;
  const relative = Number(uintAt(params, headStart + (count - 1) * 32));
  const actionStart = headStart + relative;
  const actionLength = Number(uintAt(params, actionStart));
  const payload = "0x" + params.slice((actionStart + 32) * 2, (actionStart + 32 + actionLength) * 2);
  return { decoded, payload };
}

/**
 * When AllowedSlippage is exactly (address(0), address(0), 0), Settler skips
 * its final transfer. Accept that shape only for one layout: the last action is
 * UNISWAPV3 on an allowlisted Settler and fork, the recipient is the taker, the
 * minimum is at least the 0x minBuyAmount, the 64-byte path ends in the stock,
 * and the action is exactly 228 bytes. Anything else fails closed.
 */
export function proveZeroSlippageUniswapV3DirectPayout(data, { settler, taker, buyToken, minBuyAmount } = {}) {
  const { decoded, payload } = lastActionPayload(data);
  if (!decoded.ok) return failedProof(decoded.code || "ENVELOPE_UNVERIFIED");
  const tuple = decoded.decoded;
  if (tuple.recipient !== ZERO_ADDRESS || tuple.buyToken !== ZERO_ADDRESS || tuple.minAmountOut !== "0") {
    return failedProof("NOT_ZERO_TUPLE");
  }
  const settlerAddress = typeof settler === "string" && ADDRESS_RE.test(settler) ? settler.toLowerCase() : null;
  if (!settlerAddress || !DIRECT_PAYOUT_SETTLER_ALLOWLIST.has(settlerAddress)) {
    return failedProof("SETTLER_NOT_ALLOWLISTED");
  }
  const expectedTaker = typeof taker === "string" && ADDRESS_RE.test(taker) ? taker.toLowerCase() : null;
  const expectedBuyToken = typeof buyToken === "string" && ADDRESS_RE.test(buyToken) ? buyToken.toLowerCase() : null;
  if (!expectedTaker || !expectedBuyToken) return failedProof("RECIPIENT_MISMATCH");
  if (!/^[1-9]\d*$/.test(String(minBuyAmount ?? ""))) return failedProof("MIN_OUTPUT_BELOW_QUOTE");

  const last = tuple.actions[tuple.actions.length - 1];
  if (!last || last.selector !== UNISWAP_V3_ACTION_SELECTOR) return failedProof("LAST_ACTION_NOT_UNISWAP_V3");
  if (last.payloadLengthBytes !== UNISWAP_V3_DIRECT_PAYOUT_PAYLOAD_BYTES || !payload ||
      payload.length !== 2 + UNISWAP_V3_DIRECT_PAYOUT_PAYLOAD_BYTES * 2) {
    return failedProof("PAYLOAD_LENGTH_NOT_EXACT");
  }
  if (payload.slice(0, 10) !== UNISWAP_V3_ACTION_SELECTOR) return failedProof("LAST_ACTION_NOT_UNISWAP_V3");

  const params = payload.slice(10);
  if (params.length !== 224 * 2) return failedProof("PAYLOAD_LENGTH_NOT_EXACT");
  const recipient = addressAt(params, 0);
  const ppm = uintAt(params, 32);
  const pathOffset = uintAt(params, 64);
  const amountOutMin = uintAt(params, 96);
  if (!recipient || ppm === null || pathOffset !== 128n || amountOutMin === null) {
    return failedProof("NON_CANONICAL_ENCODING");
  }
  if (ppm < 1n || ppm > UNISWAP_V3_BASIS) return failedProof("PPM_OUT_OF_RANGE");
  const pathLength = uintAt(params, 128);
  if (pathLength !== BigInt(UNISWAP_V3_DIRECT_PAYOUT_PATH_BYTES)) return failedProof("PATH_LENGTH_NOT_EXACT");
  const path = params.slice(160 * 2, (160 + UNISWAP_V3_DIRECT_PAYOUT_PATH_BYTES) * 2);
  if (path.length !== UNISWAP_V3_DIRECT_PAYOUT_PATH_BYTES * 2) return failedProof("PATH_LENGTH_NOT_EXACT");
  const forkStart = UNISWAP_V3_PATH_FORK_ID_BYTE_OFFSET * 2;
  const forkId = Number.parseInt(path.slice(forkStart, forkStart + 2), 16);
  if (!DIRECT_PAYOUT_FORK_ALLOWLIST.has(forkId)) return failedProof("FORK_NOT_ALLOWLISTED");
  const outputToken = "0x" + path.slice(-40);
  if (!ADDRESS_RE.test(outputToken)) return failedProof("BUY_TOKEN_MISMATCH");
  if (recipient !== expectedTaker) return failedProof("RECIPIENT_MISMATCH");
  if (outputToken !== expectedBuyToken) return failedProof("BUY_TOKEN_MISMATCH");
  if (amountOutMin < BigInt(minBuyAmount)) return failedProof("MIN_OUTPUT_BELOW_QUOTE");

  return {
    ok: true,
    kind: "UNISWAP_V3_DIRECT_PAYOUT",
    selector: UNISWAP_V3_ACTION_SELECTOR,
    settler: settlerAddress,
    forkId,
    recipient,
    buyToken: outputToken,
    amountOutMin: amountOutMin.toString(),
    payloadBytes: UNISWAP_V3_DIRECT_PAYOUT_PAYLOAD_BYTES,
    pathBytes: UNISWAP_V3_DIRECT_PAYOUT_PATH_BYTES
  };
}
