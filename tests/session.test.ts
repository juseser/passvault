import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, getAuthSecret, verifySessionToken } from "@/lib/auth/session";
import { SECRET_31, SECRET_32, WEEK_SECONDS } from "./helpers.ts";

const START = new Date("2026-01-01T00:00:00.000Z");
const IAT = START.getTime() / 1000;

const issue = (sub = "cuenta-1"): string => {
  const token = createSessionToken(sub);
  if (!token) throw new Error("No se ha emitido la sesión");
  return token;
};

const sign = (payload: string, secret = SECRET_32): string =>
  `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

const advance = (seconds: number) => vi.setSystemTime(new Date(START.getTime() + seconds * 1000));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("AUTH_SECRET", SECRET_32);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("sesión firmada", () => {
  it("RF-50: firma sub, iat y exp a 7 días, sin rol", () => {
    const [payload] = issue().split(".");
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toStrictEqual({
      sub: "cuenta-1",
      iat: IAT,
      exp: IAT + WEEK_SECONDS,
    });
    expect(issue()).toBe(sign(payload));
  });

  it("RF-18 y RF-21: vale hasta justo antes de los 7 días, aunque se use", () => {
    const token = issue();
    advance(WEEK_SECONDS - 1);
    expect(verifySessionToken(token)).toMatchObject({ sub: "cuenta-1" });
    advance(WEEK_SECONDS);
    expect(verifySessionToken(token)).toBeNull();
  });

  it("RF-20: rechaza una sesión alterada o mal firmada", () => {
    const [payload, signature] = issue().split(".");
    const forged = encode({ sub: "otra", iat: IAT, exp: IAT + WEEK_SECONDS });
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "E" : "A"}`;

    for (const token of [
      `${forged}.${signature}`,
      `${payload}.${flipped}`,
      `${payload}.${signature}x`,
      `${payload}.${signature}.extra`,
      `${payload}.`,
      payload,
      sign(payload, "o".repeat(32)),
      "",
      undefined,
    ]) {
      expect(verifySessionToken(token)).toBeNull();
    }
  });

  it.each([
    ["no es JSON", Buffer.from("no es json").toString("base64url")],
    ["es nulo", encode(null)],
    ["carece de sub", encode({ iat: IAT, exp: IAT + 10 })],
    ["carece de exp", encode({ sub: "cuenta-1", iat: IAT })],
  ])("RF-20: rechaza un contenido bien firmado que %s", (_case, payload) => {
    expect(verifySessionToken(sign(payload))).toBeNull();
  });

  it.each([
    ["ausente", undefined],
    ["vacío", ""],
    ["de 31 caracteres", SECRET_31],
  ])("RF-52 a RF-54: con AUTH_SECRET %s ni emite ni acepta sesiones", (_case, secret) => {
    const token = issue();
    vi.stubEnv("AUTH_SECRET", secret);

    expect(getAuthSecret()).toBeNull();
    expect(createSessionToken("cuenta-1")).toBeNull();
    expect(verifySessionToken(token)).toBeNull();
  });

  it("RF-52: acepta un secreto de 32 caracteres", () => {
    expect(getAuthSecret()).toBe(SECRET_32);
    expect(verifySessionToken(issue())).toMatchObject({ sub: "cuenta-1" });
  });
});
