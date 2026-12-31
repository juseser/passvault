import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "pv_session";
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
}

/** Se lee en cada petición; `null` si falta o es demasiado corto. */
export const getAuthSecret = (): string | null => {
  const secret = process.env.AUTH_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
};

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const sign = (payload: string, secret: string): string =>
  createHmac("sha256", secret).update(payload).digest("base64url");

const isPayload = (value: unknown): value is SessionPayload => {
  if (typeof value !== "object" || value === null) return false;
  const { sub, iat, exp } = value as Record<string, unknown>;
  return typeof sub === "string" && typeof iat === "number" && typeof exp === "number";
};

export const createSessionToken = (userId: string): string | null => {
  const secret = getAuthSecret();
  if (!secret) return null;

  const iat = nowSeconds();
  const session: SessionPayload = { sub: userId, iat, exp: iat + SESSION_SECONDS };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
};

export const verifySessionToken = (token: string | undefined): SessionPayload | null => {
  const secret = getAuthSecret();
  if (!secret || !token) return null;

  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;

  // La firma se compara antes de interpretar el contenido.
  const expected = Buffer.from(sign(payload, secret));
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

  try {
    const session: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isPayload(session) && nowSeconds() < session.exp ? session : null;
  } catch {
    return null;
  }
};

export const sessionCookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge,
  secure: process.env.NODE_ENV === "production",
});
