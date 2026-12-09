/**
 * Minimal Cybersource/Visa Acceptance REST client for Cloudflare Workers.
 *
 * Auth: JWT with Shared Secret (HS256), the scheme Cybersource recommends for
 * new integrations — HTTP Signature is deprecated. The JWT carries the usual
 * signed-request claims (digest, method, path, merchant id) as JSON claims
 * instead of separate HTTP headers, and rides in `Authorization: Bearer`.
 * Built on Web Crypto only; no Node crypto, no SDK.
 */

function utf8Bytes(value: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(value);
}

function bytesToBase64(bytes: Uint8Array<ArrayBuffer>): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64Url(bytes: Uint8Array<ArrayBuffer>): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256Base64(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToBase64(new Uint8Array(digest));
}

async function hmacSha256(secretBytes: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(signature);
}

/** Builds the JWT (Shared Secret) bearer token Cybersource expects on a single request. */
export async function buildAuthToken(
  env: Env,
  method: "GET" | "POST",
  resourcePath: string,
  bodyBytes: Uint8Array<ArrayBuffer> | null,
): Promise<string> {
  const header = { alg: "HS256", typ: "JWT", kid: env.CYBERSOURCE_API_KEY_ID };
  const nowSeconds = Math.floor(Date.now() / 1000);
  const claims: Record<string, string | number> = {
    iss: env.CYBERSOURCE_MERCHANT_ID,
    "v-c-merchant-id": env.CYBERSOURCE_MERCHANT_ID,
    "v-c-jwt-version": "2",
    iat: nowSeconds,
    exp: nowSeconds + 120,
    jti: crypto.randomUUID(),
    "request-host": env.CYBERSOURCE_HOST,
    "request-resource-path": resourcePath,
    "request-method": method.toLowerCase(),
  };
  if (bodyBytes) {
    claims.digest = await sha256Base64(bodyBytes);
    claims.digestAlgorithm = "SHA-256";
  }
  const signingInput = `${base64Url(utf8Bytes(JSON.stringify(header)))}.${base64Url(utf8Bytes(JSON.stringify(claims)))}`;
  const secretBytes = base64ToBytes(env.CYBERSOURCE_API_SHARED_SECRET);
  const signature = await hmacSha256(secretBytes, utf8Bytes(signingInput));
  return `${signingInput}.${base64Url(signature)}`;
}

type CybersourceResult<T> = { ok: true; data: T } | { ok: false; status: number; raw: string };

async function cybersourceRequest<T>(
  env: Env,
  method: "GET" | "POST",
  resourcePath: string,
  body: Record<string, unknown> | null,
  accept: string,
): Promise<CybersourceResult<T>> {
  const bodyBytes = body ? utf8Bytes(JSON.stringify(body)) : null;
  const token = await buildAuthToken(env, method, resourcePath, bodyBytes);
  const response = await fetch(`https://${env.CYBERSOURCE_HOST}${resourcePath}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: accept },
    body: bodyBytes ?? undefined,
  });
  const raw = await response.text();
  if (!response.ok) return { ok: false, status: response.status, raw };
  try {
    return { ok: true, data: JSON.parse(raw) as T };
  } catch {
    // Unified Checkout's session endpoint returns the capture context as a bare JWT, not JSON.
    return { ok: true, data: raw as unknown as T };
  }
}

export type CaptureContextInput = {
  amountCents: number;
  currency: string;
  targetOrigins: string[];
  locale: string;
  country: string;
};

/** Asks Cybersource for a one-time capture context JWT that Unified Checkout mounts client-side. */
export async function createCaptureContext(env: Env, input: CaptureContextInput): Promise<CybersourceResult<string>> {
  const body = {
    targetOrigins: input.targetOrigins,
    locale: input.locale,
    country: input.country,
    // allowedPaymentTypes queda sin fijar a propósito: así Unified Checkout ofrece también
    // Apple Pay / Google Pay / Click to Pay cuando el dispositivo los soporta, no solo tarjeta
    // manual — más fácil para la familia, decisión explícita del negocio.
    allowedCardNetworks: ["VISA", "MASTERCARD", "AMEX"],
    // La entrega es en la escuela, no a una dirección — no pedimos nada de eso.
    // billingType "NONE" deja el formulario solo con nombre/apellido y tarjeta.
    captureMandate: { billingType: "NONE", requestEmail: false, requestPhone: false, requestShipping: false },
    data: {
      orderInformation: {
        amountDetails: { totalAmount: (input.amountCents / 100).toFixed(2), currency: input.currency },
      },
    },
  };
  const result = await cybersourceRequest<string>(env, "POST", "/uc/v1/sessions", body, "application/jwt");
  if (!result.ok) return result;
  return { ok: true, data: typeof result.data === "string" ? result.data : JSON.stringify(result.data) };
}

export type ChargeInput = {
  transientTokenJwt: string;
  amountCents: number;
  currency: string;
  clientReferenceCode: string;
};

export type ChargeOutcome = {
  approved: boolean;
  transactionId: string | null;
  authCode: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  declineReason: string | null;
  raw: unknown;
};

type CybersourcePaymentResponse = {
  id?: string;
  status?: string;
  errorInformation?: { reason?: string; message?: string };
  processorInformation?: { approvalCode?: string };
  paymentInformation?: { card?: { type?: string; suffix?: string } };
};

const CARD_BRAND_BY_TYPE: Record<string, string> = {
  "001": "Visa",
  "002": "Mastercard",
  "003": "American Express",
  "004": "Discover",
};

/** Charges a Unified Checkout transient token as a single authorize+capture (sale). */
export async function chargeTransientToken(env: Env, input: ChargeInput): Promise<ChargeOutcome> {
  const body = {
    clientReferenceInformation: { code: input.clientReferenceCode },
    processingInformation: { commerceIndicator: "internet", capture: true },
    tokenInformation: { transientTokenJwt: input.transientTokenJwt },
    orderInformation: { amountDetails: { totalAmount: (input.amountCents / 100).toFixed(2), currency: input.currency } },
  };
  const result = await cybersourceRequest<CybersourcePaymentResponse>(env, "POST", "/pts/v2/payments", body, "application/hal+json");
  if (!result.ok) {
    return { approved: false, transactionId: null, authCode: null, cardBrand: null, cardLast4: null, declineReason: `http_${result.status}`, raw: result.raw };
  }
  const data = result.data;
  const approved = data.status === "AUTHORIZED" || data.status === "PENDING" || data.status === "TRANSMITTED";
  const cardType = data.paymentInformation?.card?.type ?? null;
  return {
    approved,
    transactionId: data.id ?? null,
    authCode: data.processorInformation?.approvalCode ?? null,
    cardBrand: cardType ? (CARD_BRAND_BY_TYPE[cardType] ?? cardType) : null,
    cardLast4: data.paymentInformation?.card?.suffix ?? null,
    declineReason: approved ? null : (data.errorInformation?.reason ?? data.status ?? "DECLINED"),
    raw: data,
  };
}

export type RefundInput = {
  transactionId: string;
  amountCents: number;
  currency: string;
  clientReferenceCode: string;
};

export type RefundOutcome = {
  refunded: boolean;
  refundTransactionId: string | null;
  declineReason: string | null;
  raw: unknown;
};

type CybersourceRefundResponse = {
  id?: string;
  status?: string;
  errorInformation?: { reason?: string; message?: string };
};

/** Reembolsa (total o parcial) un cargo ya liquidado — así es como cancelamos un pedido ya pagado. */
export async function refundPayment(env: Env, input: RefundInput): Promise<RefundOutcome> {
  const body = {
    clientReferenceInformation: { code: input.clientReferenceCode },
    orderInformation: { amountDetails: { totalAmount: (input.amountCents / 100).toFixed(2), currency: input.currency } },
  };
  const result = await cybersourceRequest<CybersourceRefundResponse>(
    env, "POST", `/pts/v2/payments/${encodeURIComponent(input.transactionId)}/refunds`, body, "application/hal+json",
  );
  if (!result.ok) {
    return { refunded: false, refundTransactionId: null, declineReason: `http_${result.status}`, raw: result.raw };
  }
  const data = result.data;
  const refunded = data.status === "PENDING" || data.status === "TRANSMITTED" || data.status === "COMPLETED";
  return {
    refunded,
    refundTransactionId: data.id ?? null,
    declineReason: refunded ? null : (data.errorInformation?.reason ?? data.status ?? "DECLINED"),
    raw: data,
  };
}
