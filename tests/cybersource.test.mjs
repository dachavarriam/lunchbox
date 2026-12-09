import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { buildAuthToken, chargeTransientToken, createCaptureContext, refundPayment } from "../worker/cybersource.ts";

function decodeSegment(segment) {
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}

const env = {
  CYBERSOURCE_MERCHANT_ID: "test_bac_hn_solomexico",
  CYBERSOURCE_HOST: "apitest.cybersource.com",
  CYBERSOURCE_API_KEY_ID: "key-123",
  CYBERSOURCE_API_SHARED_SECRET: Buffer.from("super-secret-value").toString("base64"),
};

test("buildAuthToken signs a GET request with no digest claim", async () => {
  const token = await buildAuthToken(env, "GET", "/uc/v1/sessions", null);
  const [headerSeg, claimsSeg, signatureSeg] = token.split(".");
  assert.equal(decodeSegment(headerSeg).kid, "key-123");
  const claims = decodeSegment(claimsSeg);
  assert.equal(claims.iss, env.CYBERSOURCE_MERCHANT_ID);
  assert.equal(claims["v-c-merchant-id"], env.CYBERSOURCE_MERCHANT_ID);
  assert.equal(claims["request-method"], "get");
  assert.equal(claims["request-host"], env.CYBERSOURCE_HOST);
  assert.equal(claims["request-resource-path"], "/uc/v1/sessions");
  assert.equal(claims.digest, undefined);
  assert.ok(claims.exp - claims.iat <= 120);

  const expectedSignature = createHmac("sha256", Buffer.from(env.CYBERSOURCE_API_SHARED_SECRET, "base64"))
    .update(`${headerSeg}.${claimsSeg}`)
    .digest("base64")
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  assert.equal(signatureSeg, expectedSignature);
});

test("buildAuthToken includes a SHA-256 digest claim for a POST body", async () => {
  const body = JSON.stringify({ hello: "world" });
  const token = await buildAuthToken(env, "POST", "/pts/v2/payments", new TextEncoder().encode(body));
  const claims = decodeSegment(token.split(".")[1]);
  const digest = createHash("sha256").update(body).digest("base64");
  assert.equal(claims.digest, digest);
  assert.equal(claims.digestAlgorithm, "SHA-256");
});

test("chargeTransientToken reports an approved sale with mapped card brand", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: "txn_123",
    status: "AUTHORIZED",
    processorInformation: { approvalCode: "831000" },
    paymentInformation: { card: { type: "001", suffix: "1111" } },
  }), { status: 201 });
  try {
    const outcome = await chargeTransientToken(env, {
      transientTokenJwt: "fake.transient.token",
      amountCents: 12345,
      currency: "HNL",
      clientReferenceCode: "C-261201-ABCDEF",
    });
    assert.equal(outcome.approved, true);
    assert.equal(outcome.transactionId, "txn_123");
    assert.equal(outcome.authCode, "831000");
    assert.equal(outcome.cardBrand, "Visa");
    assert.equal(outcome.cardLast4, "1111");
    assert.equal(outcome.declineReason, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("chargeTransientToken reports a decline with the processor's reason", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: "txn_456",
    status: "DECLINED",
    errorInformation: { reason: "INSUFFICIENT_FUNDS" },
  }), { status: 201 });
  try {
    const outcome = await chargeTransientToken(env, {
      transientTokenJwt: "fake.transient.token",
      amountCents: 500,
      currency: "HNL",
      clientReferenceCode: "C-261201-XYZ123",
    });
    assert.equal(outcome.approved, false);
    assert.equal(outcome.declineReason, "INSUFFICIENT_FUNDS");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("refundPayment reports success and hits the refunds sub-resource of the original transaction", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = null;
  let sentBody = null;
  globalThis.fetch = async (url, init) => {
    requestedUrl = url;
    sentBody = JSON.parse(new TextDecoder().decode(init.body));
    return new Response(JSON.stringify({ id: "refund_789", status: "PENDING" }), { status: 201 });
  };
  try {
    const outcome = await refundPayment(env, {
      transactionId: "txn_123",
      amountCents: 4700,
      currency: "HNL",
      clientReferenceCode: "C-261201-ABCDEF",
    });
    assert.equal(requestedUrl, `https://${env.CYBERSOURCE_HOST}/pts/v2/payments/txn_123/refunds`);
    assert.equal(sentBody.orderInformation.amountDetails.totalAmount, "47.00");
    assert.equal(outcome.refunded, true);
    assert.equal(outcome.refundTransactionId, "refund_789");
    assert.equal(outcome.declineReason, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("refundPayment reports failure with the processor's reason", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: "refund_000", status: "DECLINED", errorInformation: { reason: "PROCESSOR_DECLINED" },
  }), { status: 201 });
  try {
    const outcome = await refundPayment(env, {
      transactionId: "txn_456", amountCents: 1000, currency: "HNL", clientReferenceCode: "C-261201-XYZ123",
    });
    assert.equal(outcome.refunded, false);
    assert.equal(outcome.declineReason, "PROCESSOR_DECLINED");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("createCaptureContext sends the recomputed amount, never a client-supplied one", async () => {
  const originalFetch = globalThis.fetch;
  let sentBody = null;
  globalThis.fetch = async (_url, init) => {
    sentBody = JSON.parse(new TextDecoder().decode(init.body));
    return new Response("header.payload.signature", { status: 201 });
  };
  try {
    const result = await createCaptureContext(env, {
      amountCents: 29900,
      currency: "HNL",
      targetOrigins: ["https://pipiro.solomexicohn.com"],
      locale: "es_HN",
      country: "HN",
    });
    assert.equal(result.ok, true);
    assert.equal(sentBody.data.orderInformation.amountDetails.totalAmount, "299.00");
    assert.deepEqual(sentBody.targetOrigins, ["https://pipiro.solomexicohn.com"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
