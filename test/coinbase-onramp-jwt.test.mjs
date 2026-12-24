import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { generateCoinbaseJwt } from "../src/coinbase-onramp.mjs";

const sign = apiKeySecret => generateCoinbaseJwt({ apiKeyId: "id", apiKeySecret, requestMethod: "GET", requestPath: "/x" });
const parts = token => {
  const [h, p, s] = token.split(".");
  return { alg: JSON.parse(Buffer.from(h, "base64url")).alg, data: Buffer.from(h + "." + p), signature: Buffer.from(s, "base64url") };
};
const ed = generateKeyPairSync("ed25519");
const seed = ed.privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
const pub = ed.publicKey.export({ format: "der", type: "spki" }).subarray(-32);
const pem = key => key.export({ format: "pem", type: "pkcs8" });

for (const [name, secret] of [
  ["32-byte seed", seed.toString("base64")],
  ["64-byte seed and public key", Buffer.concat([seed, pub]).toString("base64")],
  ["PKCS8 PEM", pem(ed.privateKey)],
  ["PKCS8 PEM with escaped newlines", pem(ed.privateKey).replace(/\n/g, "\\n")]
]) {
  test("signs with Ed25519: " + name, () => {
    const t = parts(sign(secret));
    assert.equal(t.alg, "EdDSA");
    assert.equal(verify(null, t.data, ed.publicKey, t.signature), true);
  });
}

test("still signs P-256 PEM keys with ES256", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  for (const type of ["pkcs8", "sec1"]) {
    const t = parts(sign(ec.privateKey.export({ format: "pem", type })));
    assert.equal(t.alg, "ES256");
    assert.equal(t.signature.length, 64);
    assert.equal(verify("sha256", t.data, { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, t.signature), true);
  }
});

test("rejects malformed keys and unsupported key types without echoing them", () => {
  const bad = [
    Buffer.alloc(31, 1).toString("base64"), Buffer.alloc(33, 1).toString("base64"), "not a key!!",
    "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
    pem(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey),
    pem(generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey),
    pem(generateKeyPairSync("x25519").privateKey)
  ];
  for (const secret of bad) {
    assert.throws(() => sign(secret), error => error instanceof TypeError && !error.message.includes(secret));
  }
});
