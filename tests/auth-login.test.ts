import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as register } from "@/app/api/auth/register/route";
import { db } from "@/lib/db";
import { verifySessionToken } from "@/lib/auth/session";
import {
  EXPANDING_EMAIL,
  HUGE_EMAIL,
  postRequest,
  SECRET_31,
  SECRET_32,
  WEEK_SECONDS,
} from "./helpers.ts";

const { scryptSpy } = vi.hoisted(() => ({ scryptSpy: vi.fn() }));

// Envuelve scrypt para observar el trabajo de hash sin cambiar su resultado.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  const scrypt = (...args: unknown[]) => {
    scryptSpy(...args);
    return Reflect.apply(actual.scrypt, actual, args);
  };
  return { ...actual, scrypt, default: { ...actual, scrypt } };
});

const PASSWORD = "clave-segura";
const INVALID = {
  error: { code: "INVALID_CREDENTIALS", message: "Correo o contraseña incorrectos." },
};

const signIn = (body: unknown, raw?: string) =>
  login(postRequest("/api/auth/login", body, raw));

const createAccount = async (email = "ana@example.com", password = PASSWORD) => {
  await register(postRequest("/api/auth/register", { email, password }));
  scryptSpy.mockClear();
};

// Parámetros del trabajo de scrypt: longitud de clave, longitud de sal y coste.
const hashWork = () =>
  scryptSpy.mock.calls.map(([, salt, keylen, options]) => ({
    saltLength: (salt as Buffer).length,
    keylen,
    options,
  }));

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET_32);
  scryptSpy.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/login", () => {
  it("RF-13 y RF-62: responde 200 con la cuenta y una sesión de esa cuenta", async () => {
    await createAccount();
    const [account] = await db.user.findMany();

    const response = await signIn({ email: " ANA@Example.com ", password: PASSWORD });

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      user: { id: account.id, email: "ana@example.com", role: "USER" },
    });
    const token = response.headers.get("set-cookie")?.match(/^pv_session=([^;]+)/)?.[1];
    expect(verifySessionToken(token)).toMatchObject({ sub: account.id });
  });

  it("RF-16 y RF-50: la cookie es HttpOnly, SameSite=Lax y dura 7 días", async () => {
    await createAccount();
    const response = await signIn({ email: "ana@example.com", password: PASSWORD });
    const cookie = response.headers.get("set-cookie") ?? "";

    expect(cookie).toMatch(/^pv_session=[\w-]+\.[\w-]+;/);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain(`Max-Age=${WEEK_SECONDS}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(cookie).not.toContain("Secure");
  });

  it("RF-17: en producción la cookie es Secure", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await createAccount();
    const response = await signIn({ email: "ana@example.com", password: PASSWORD });
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });

  it("RF-48: distingue los espacios exteriores de la contraseña", async () => {
    await createAccount("ana@example.com", "  abcd  ");
    expect((await signIn({ email: "ana@example.com", password: "abcd" })).status).toBe(401);
    expect((await signIn({ email: "ana@example.com", password: "  abcd  " })).status).toBe(200);
  });

  it.each([
    ["contraseña incorrecta", { email: "ana@example.com", password: "clave-erronea" }],
    ["contraseña corta", { email: "ana@example.com", password: "abc" }],
    ["contraseña vacía", { email: "ana@example.com", password: "" }],
    ["contraseña de 128", { email: "ana@example.com", password: "a".repeat(128) }],
    ["cuenta inexistente", { email: "nadie@example.com", password: PASSWORD }],
  ])("RF-14: responde el mismo 401 sin cookie (%s)", async (_case, body) => {
    await createAccount();
    const response = await signIn(body);

    expect(response.status).toBe(401);
    expect(await response.json()).toStrictEqual(INVALID);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("RF-49: una cuenta inexistente cuesta el mismo trabajo de hash que una existente", async () => {
    await createAccount();
    await signIn({ email: "ana@example.com", password: "clave-erronea" });
    const existing = hashWork();
    scryptSpy.mockClear();

    await signIn({ email: "nadie@example.com", password: "clave-erronea" });

    expect(existing).toStrictEqual([
      { saltLength: 16, keylen: 64, options: { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 } },
    ]);
    expect(hashWork()).toStrictEqual(existing);
  });

  it.each([
    ["sin correo", { password: PASSWORD }],
    ["sin contraseña", { email: "ana@example.com" }],
    ["correo no textual", { email: 1, password: PASSWORD }],
    ["contraseña no textual", { email: "ana@example.com", password: 1 }],
    ["correo no válido", { email: "a@b", password: PASSWORD }],
    ["correo con U+0000, RF-72", { email: "a\u0000na@example.com", password: PASSWORD }],
    ["correo terminado en U+0000, RF-72", { email: "ana@example.com\u0000", password: PASSWORD }],
    ["correo enorme, RF-47", { email: HUGE_EMAIL, password: PASSWORD }],
    ["correo de más de 254 en minúsculas, RF-47", { email: EXPANDING_EMAIL, password: PASSWORD }],
    ["correo de 255", { email: `${"a".repeat(243)}@example.com`, password: PASSWORD }],
    ["contraseña de 129", { email: "ana@example.com", password: "a".repeat(129) }],
    ["cuerpo array", []],
  ])("RF-15: responde 400 (%s)", async (_case, body) => {
    const response = await signIn(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("RF-15: responde 400 a un cuerpo ilegible", async () => {
    expect((await signIn(undefined, "{no es json")).status).toBe(400);
  });

  it.each([
    ["ausente", undefined],
    ["vacío", ""],
    ["de 31 caracteres", SECRET_31],
  ])("RF-52 y RF-53: con AUTH_SECRET %s responde 500 sin emitir sesión", async (_case, secret) => {
    await createAccount();
    vi.stubEnv("AUTH_SECRET", secret);

    const response = await signIn({ email: "ana@example.com", password: PASSWORD });

    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: {
        code: "SERVER_MISCONFIGURED",
        message: "El servicio no está configurado correctamente.",
      },
    });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("RF-66: el secreto no válido precede a los datos no válidos", async () => {
    vi.stubEnv("AUTH_SECRET", SECRET_31);
    expect((await signIn(undefined, "{no es json")).status).toBe(500);
    expect((await signIn({})).status).toBe(500);
  });

  it("RF-43 y RNF-01: un fallo inesperado responde 500 sin filtrar datos", async () => {
    vi.spyOn(db.user, "findUnique").mockRejectedValueOnce(new Error(`fallo con ${PASSWORD}`));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await signIn({ email: "ana@example.com", password: PASSWORD });

    expect(response.status).toBe(500);
    expect((await response.json()).error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(log.mock.calls)).not.toContain(PASSWORD);
  });
});
