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
