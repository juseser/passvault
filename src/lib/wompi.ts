import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

export const WOMPI_CURRENCY = "COP" as const;
export const WOMPI_CHECKOUT_BASE_URL = "https://checkout.wompi.co/p/";

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const FORBIDDEN_PROPERTY_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

export interface WompiCheckoutConfig {
  publicKey: string;
  integritySecret: string;
}

export interface WompiCheckoutData {
  url: string;
  publicKey: string;
  currency: typeof WOMPI_CURRENCY;
  amountInCents: number;
  reference: string;
  signatureIntegrity: string;
}

export interface WompiWebhookSignaturePayload {
  data: Record<string, unknown>;
  timestamp?: number | string;
  signature: {
    properties: string[];
    checksum?: string;
    timestamp?: number | string;
  };
}

export interface VerifyWompiWebhookParams {
  payload: WompiWebhookSignaturePayload;
  eventsSecret: string;
  headerChecksum?: string | null;
}

/** Se lee en cada petición; `null` si falta alguna variable o está en blanco. */
export const getWompiCheckoutConfig = (): WompiCheckoutConfig | null => {
  const publicKey = process.env.WOMPI_PUBLIC_KEY?.trim();
  const integritySecret = process.env.WOMPI_INTEGRITY_SECRET?.trim();
  if (!publicKey || !integritySecret) return null;
  return { publicKey, integritySecret };
};

/** Se lee en cada petición; `null` si falta o está en blanco. */
export const getWompiEventsSecret = (): string | null => {
  const secret = process.env.WOMPI_EVENTS_SECRET?.trim();
  return secret ? secret : null;
};

export const generatePaymentReference = (): string => `pv_${randomUUID().replace(/-/g, "")}`;

export const computeCheckoutIntegritySignature = (
  reference: string,
  amountInCents: number,
  integritySecret: string,
): string =>
  createHash("sha256")
    .update(`${reference}${amountInCents}${WOMPI_CURRENCY}${integritySecret}`)
    .digest("hex");

export const buildWompiCheckoutUrl = ({
  publicKey,
  amountInCents,
  reference,
  signatureIntegrity,
}: {
  publicKey: string;
  amountInCents: number;
  reference: string;
  signatureIntegrity: string;
}): string => {
  const url = new URL(WOMPI_CHECKOUT_BASE_URL);
  url.searchParams.set("public-key", publicKey);
  url.searchParams.set("currency", WOMPI_CURRENCY);
  url.searchParams.set("amount-in-cents", String(amountInCents));
  url.searchParams.set("reference", reference);
  url.searchParams.set("signature:integrity", signatureIntegrity);
  return url.toString();
};

export const buildWompiCheckout = ({
  reference,
  amountInCents,
  config,
}: {
  reference: string;
  amountInCents: number;
  config: WompiCheckoutConfig;
}): WompiCheckoutData => {
  const signatureIntegrity = computeCheckoutIntegritySignature(
    reference,
    amountInCents,
    config.integritySecret,
  );
  const url = buildWompiCheckoutUrl({
    publicKey: config.publicKey,
    amountInCents,
    reference,
    signatureIntegrity,
  });

  return {
    url,
    publicKey: config.publicKey,
    currency: WOMPI_CURRENCY,
    amountInCents,
    reference,
    signatureIntegrity,
  };
};

const equalHexDigests = (left: string, right: string): boolean => {
  if (!SHA256_HEX_PATTERN.test(left) || !SHA256_HEX_PATTERN.test(right)) return false;
  const leftBuf = Buffer.from(left.toLowerCase(), "hex");
  const rightBuf = Buffer.from(right.toLowerCase(), "hex");
  return leftBuf.length === 32 && rightBuf.length === 32 && timingSafeEqual(leftBuf, rightBuf);
};

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === "string" ||
  (typeof value === "number" && Number.isFinite(value)) ||
  typeof value === "boolean";

const isValidTimestamp = (value: unknown): value is number | string =>
  (typeof value === "number" && Number.isFinite(value)) ||
  (typeof value === "string" && value.length > 0);

const resolveScalarProperty = (
  data: Record<string, unknown>,
  propertyPath: string,
): string | null => {
  if (propertyPath.length === 0) return null;
  const segments = propertyPath.split(".");
  let current: unknown = data;

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      FORBIDDEN_PROPERTY_SEGMENTS.has(segment) ||
      typeof current !== "object" ||
      current === null ||
      Array.isArray(current) ||
      !Object.hasOwn(current, segment)
    ) {
      return null;
    }
    current = (current as Record<string, unknown>)[segment];
  }

  return isScalar(current) ? String(current) : null;
};

const resolveReceivedChecksum = (
  headerChecksum: string | null | undefined,
  bodyChecksum: string | undefined,
): string | null => {
  const hasHeader = headerChecksum !== undefined && headerChecksum !== null;
  const hasBody = bodyChecksum !== undefined;

  if (hasHeader && hasBody) {
    return equalHexDigests(headerChecksum, bodyChecksum) ? headerChecksum.toLowerCase() : null;
  }
  if (hasHeader) {
    return SHA256_HEX_PATTERN.test(headerChecksum) ? headerChecksum.toLowerCase() : null;
  }
  if (hasBody) {
    return SHA256_HEX_PATTERN.test(bodyChecksum) ? bodyChecksum.toLowerCase() : null;
  }
  return null;
};

export const verifyWompiWebhookSignature = ({
  payload,
  eventsSecret,
  headerChecksum,
}: VerifyWompiWebhookParams): boolean => {
  const secret = eventsSecret.trim();
  if (!secret) return false;

  const receivedChecksum = resolveReceivedChecksum(headerChecksum, payload.signature.checksum);
  if (!receivedChecksum) return false;

  const timestamp = payload.timestamp ?? payload.signature.timestamp;
  if (!isValidTimestamp(timestamp)) return false;

  const { properties } = payload.signature;
  if (!Array.isArray(properties) || properties.length === 0) return false;

  const values: string[] = [];
  for (const propertyPath of properties) {
    if (typeof propertyPath !== "string") return false;
    const resolved = resolveScalarProperty(payload.data, propertyPath);
    if (resolved === null) return false;
    values.push(resolved);
  }

  const expected = createHash("sha256")
    .update(`${values.join("")}${String(timestamp)}${secret}`)
    .digest("hex");

  return equalHexDigests(expected, receivedChecksum);
};
