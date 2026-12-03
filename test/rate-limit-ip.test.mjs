import test from "node:test";
import assert from "node:assert/strict";
import { resolveClientIp } from "../server.mjs";

const directRequest = (headers = {}, remoteAddress = "198.51.100.10") => ({
  headers,
  socket: { remoteAddress }
});

test("direct clients ignore forged X-Forwarded-For and X-Real-IP", () => {
  const req = directRequest({
    "x-forwarded-for": "203.0.113.1",
    "x-real-ip": "203.0.113.2"
  });
  assert.equal(resolveClientIp(req, new Set()), "198.51.100.10");
});

test("direct clients with conflicting or chained headers use the socket address", () => {
  const req = directRequest({
    "x-forwarded-for": "203.0.113.1, 203.0.113.2",
    "x-real-ip": "198.51.100.44"
  });
  assert.equal(resolveClientIp(req, new Set()), "198.51.100.10");
});

test("trusted proxy accepts one valid canonical X-Real-IP address", () => {
  const req = directRequest({
    "x-real-ip": "2001:db8::10",
    "x-forwarded-for": "203.0.113.1, 203.0.113.2"
  }, "10.0.0.5");
  assert.equal(resolveClientIp(req, new Set(["10.0.0.5"])), "2001:db8::10");
});

test("untrusted peers cannot use the canonical forwarding header", () => {
  const req = directRequest({ "x-real-ip": "203.0.113.20" }, "10.0.0.6");
  assert.equal(resolveClientIp(req, new Set(["10.0.0.5"])), "10.0.0.6");
});

test("invalid, ambiguous, and missing canonical values safely fall back to the proxy socket", () => {
  const trusted = new Set(["10.0.0.5"]);
  assert.equal(resolveClientIp(directRequest({ "x-real-ip": "not-an-ip" }, "10.0.0.5"), trusted), "10.0.0.5");
  assert.equal(resolveClientIp(directRequest({ "x-real-ip": "203.0.113.1, 203.0.113.2" }, "10.0.0.5"), trusted), "10.0.0.5");
  assert.equal(resolveClientIp(directRequest({}, "10.0.0.5"), trusted), "10.0.0.5");
});

test("IPv4-mapped socket addresses normalize to the same rate-limit key", () => {
  assert.equal(resolveClientIp(directRequest({}, "::ffff:198.51.100.10"), new Set()), "198.51.100.10");
});
