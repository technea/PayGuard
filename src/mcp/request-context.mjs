/**
 * @module mcp/request-context
 * Carries the already-resolved, trusted client IP of the current /mcp request
 * down to tool execution without changing any tool signature. server.mjs sets it
 * from resolveClientIp(req), which honors X-Real-IP only from configured proxy
 * peers and ignores X-Forwarded-For. Tools never read request headers themselves.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import net from "node:net";

const storage = new AsyncLocalStorage();

/** Run fn with a client IP bound to its async context. A non-IP value is dropped, not forwarded. */
export function runWithClientIp(clientIp, fn) {
  const ip = typeof clientIp === "string" && net.isIP(clientIp) !== 0 ? clientIp : null;
  return storage.run({ clientIp: ip }, fn);
}

/** The trusted client IP for the current request, or undefined outside a request (e.g. stdio). */
export function currentClientIp() {
  return storage.getStore()?.clientIp ?? undefined;
}
