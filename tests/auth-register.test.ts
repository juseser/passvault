import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/register/route";
import { db } from "@/lib/db";
import { EXPANDING_EMAIL, HUGE_EMAIL, postRequest, SECRET_31, SECRET_32 } from "./helpers.ts";

const PASSWORD = "clave-segura";
const VALIDATION = {
  error: { code: "VALIDATION_ERROR", message: "Los datos enviados no son válidos." },
};

const register = (body: unknown, raw?: string) =>
  POST(postRequest("/api/auth/register", body, raw));

const stored = () => db.user.findMany();

// Correo de la longitud indicada con formato válido.
const emailOfLength = (length: number) => `${"a".repeat(length - "@example.com".length)}@example.com`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/register", () => {
  it("RF-06 y RF-62: crea la cuenta con 201 y devuelve solo id, email y role", async () => {
    const response = await register({ email: "ana@example.com", password: PASSWORD });
    const [account] = await stored();

    expect(response.status).toBe(201);
    expect(await response.json()).toStrictEqual({
      user: { id: account.id, email: "ana@example.com", role: "USER" },
    });
  });

  it("RF-07: guarda el correo recortado y en minúsculas", async () => {
    await register({ email: "  Ana@Example.COM  ", password: PASSWORD });
    expect((await stored())[0].email).toBe("ana@example.com");
  });

  it("RF-08: asigna USER aunque se pida ADMIN", async () => {
    await register({ email: "ana@example.com", password: PASSWORD, role: "ADMIN" });
    expect((await stored())[0].role).toBe("USER");
  });

  it("RF-09: no inicia sesión", async () => {
    vi.stubEnv("AUTH_SECRET", SECRET_32);
    const response = await register({ email: "ana@example.com", password: PASSWORD });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("RF-12: guarda un hash scrypt con sal, distinto para la misma contraseña", async () => {
    await register({ email: "ana@example.com", password: PASSWORD });
    await register({ email: "bea@example.com", password: PASSWORD });
    const [first, second] = await stored();

    expect(first.passwordHash).toMatch(/^scrypt\$32768\$8\$3\$[\w-]{22}\$[\w-]{86}$/);
    expect(first.passwordHash).not.toBe(second.passwordHash);
    expect(JSON.stringify(first)).not.toContain(PASSWORD);
  });

  it.each([8, 128])("RF-06: acepta una contraseña de %i caracteres", async (length) => {
    const response = await register({ email: "ana@example.com", password: "a".repeat(length) });
    expect(response.status).toBe(201);
  });

  it("RF-47: acepta un correo de 254 caracteres tras recortar", async () => {
    const response = await register({ email: ` ${emailOfLength(254)} `, password: PASSWORD });
    expect(response.status).toBe(201);
  });

  it.each([
    ["contraseña de 7 caracteres", { email: "ana@example.com", password: "a".repeat(7) }],
    ["contraseña de 129 caracteres", { email: "ana@example.com", password: "a".repeat(129) }],
    ["sin correo", { password: PASSWORD }],
    ["sin contraseña", { email: "ana@example.com" }],
    ["correo no textual", { email: 1, password: PASSWORD }],
    ["contraseña no textual", { email: "ana@example.com", password: 12345678 }],
    ["correo nulo", { email: null, password: PASSWORD }],
    ["correo de 255 caracteres (RF-47)", { email: emailOfLength(255), password: PASSWORD }],
    ["correo a@b (RF-69)", { email: "a@b", password: PASSWORD }],
    ["correo a@b..com (RF-69)", { email: "a@b..com", password: PASSWORD }],
    ["correo a b@c.com (RF-69)", { email: "a b@c.com", password: PASSWORD }],
    ["correo a@@c.com (RF-69)", { email: "a@@c.com", password: PASSWORD }],
    ["correo @c.com (RF-69)", { email: "@c.com", password: PASSWORD }],
    ["correo con U+0000 (RF-72)", { email: "a\u0000na@example.com", password: PASSWORD }],
    ["correo terminado en U+0000 (RF-72)", { email: "ana@example.com\u0000", password: PASSWORD }],
    ["correo enorme (RF-47)", { email: HUGE_EMAIL, password: PASSWORD }],
    ["correo de más de 254 en minúsculas (RF-47)", { email: EXPANDING_EMAIL, password: PASSWORD }],
    ["cuerpo array", []],
    ["cuerpo nulo", null],
    ["cuerpo textual", "ana@example.com"],
  ])("RF-10 y RF-43: responde 400 sin crear la cuenta (%s)", async (_case, body) => {
    const response = await register(body);

    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual(VALIDATION);
    expect(await stored()).toEqual([]);
  });

  it.each(["", "{no es json"])("RF-10: responde 400 a un cuerpo ilegible (%j)", async (raw) => {
    const response = await register(undefined, raw);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual(VALIDATION);
  });

  it("RF-48: no recorta la contraseña", async () => {
    const response = await register({ email: "ana@example.com", password: "  abcd  " });
    expect(response.status).toBe(201);
  });

  it("RF-11: responde 409 sin modificar la cuenta existente", async () => {
    await register({ email: "ana@example.com", password: PASSWORD });
    const [before] = await stored();

    const response = await register({ email: " ANA@example.com ", password: "otra-clave-larga" });

    expect(response.status).toBe(409);
    expect(await response.json()).toStrictEqual({
      error: { code: "EMAIL_TAKEN", message: "Ese correo ya está registrado." },
    });
    expect(await stored()).toEqual([before]);
  });

  it.each([undefined, SECRET_31])(
    "RF-70: funciona sin un AUTH_SECRET válido (%s)",
    async (secret) => {
      vi.stubEnv("AUTH_SECRET", secret);
      const response = await register({ email: "ana@example.com", password: PASSWORD });
      expect(response.status).toBe(201);
    },
  );

  it("RF-43 y RNF-01: un fallo inesperado responde 500 sin filtrar datos en los registros", async () => {
    const failure = Object.assign(new Error(`fallo con ${PASSWORD}`), { code: "P1001" });
    vi.spyOn(db.user, "create").mockRejectedValueOnce(failure);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await register({ email: "ana@example.com", password: PASSWORD });

    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(log.mock.calls).toEqual([["Error inesperado en la API:", "Error", "P1001"]]);
  });
});
