import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireAdmin, requireAuth } from "@/lib/auth/guard";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { registerUser } from "@/lib/users";
import { SECRET_31, SECRET_32, WEEK_SECONDS } from "./helpers.ts";

const START = new Date("2026-01-01T00:00:00.000Z");

const requestWithCookie = (token?: string): NextRequest =>
  new NextRequest("http://localhost/api/protected", {
    headers: token === undefined ? {} : { cookie: `${SESSION_COOKIE}=${token}` },
  });

const issueToken = (userId: string): string => {
  const token = createSessionToken(userId);
  if (!token) throw new Error("No se pudo emitir la sesión de prueba");
  return token;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("AUTH_SECRET", SECRET_32);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("guard de control de acceso", () => {
  it.each([
    ["ausente", undefined],
    ["vacío", ""],
    ["de 31 caracteres", SECRET_31],
  ])("RF-52, RF-54 y RF-66: con AUTH_SECRET %s responde 500 incluso sin cookie o con sesión válida", async (_case, secret) => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const validToken = issueToken(user.id);

    vi.stubEnv("AUTH_SECRET", secret);

    for (const result of [
      await requireAuth(requestWithCookie()),
      await requireAdmin(requestWithCookie()),
      await requireAuth(requestWithCookie(validToken)),
      await requireAdmin(requestWithCookie(validToken)),
    ]) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.response.status).toBe(500);
      expect(await result.response.json()).toStrictEqual({
        error: {
          code: "SERVER_MISCONFIGURED",
          message: "El servicio no está configurado correctamente.",
        },
      });
    }
  });

  it("lee la cookie fuera de try para no capturar interrupciones de prerenderizado", async () => {
    vi.stubEnv("AUTH_SECRET", undefined);
    const bailout = new Error("NEXT_PRERENDER_INTERRUPTED");
    const fakeRequest = {
      cookies: {
        get: () => {
          throw bailout;
        },
      },
    } as unknown as NextRequest;

    await expect(requireAuth(fakeRequest)).rejects.toBe(bailout);
  });

  it("RF-22: responde 401 si falta la cookie, está vacía o manipulada", async () => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const token = issueToken(user.id);
    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;

    for (const req of [
      requestWithCookie(),
      requestWithCookie(""),
      requestWithCookie(tampered),
      requestWithCookie("basura.invalida"),
    ]) {
      const authResult = await requireAuth(req);
      expect(authResult.ok).toBe(false);
      if (!authResult.ok) {
        expect(authResult.response.status).toBe(401);
        expect(await authResult.response.json()).toStrictEqual({
          error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
        });
      }

      const adminResult = await requireAdmin(req);
      expect(adminResult.ok).toBe(false);
      if (!adminResult.ok) {
        expect(adminResult.response.status).toBe(401);
      }
    }
  });

  it("RF-21 y RF-22: responde 401 si la sesión ha caducado", async () => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const token = issueToken(user.id);

    vi.setSystemTime(new Date(START.getTime() + WEEK_SECONDS * 1000));

    const result = await requireAuth(requestWithCookie(token));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      expect(await result.response.json()).toStrictEqual({
        error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
      });
    }
  });

  it("RF-51 y RF-22: responde 401 si la sesión firmada pertenece a una cuenta inexistente", async () => {
    const token = issueToken("00000000-0000-4000-8000-000000000099");

    const authResult = await requireAuth(requestWithCookie(token));
    expect(authResult.ok).toBe(false);
    if (!authResult.ok) {
      expect(authResult.response.status).toBe(401);
      expect(await authResult.response.json()).toStrictEqual({
        error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
      });
    }

    const adminResult = await requireAdmin(requestWithCookie(token));
    expect(adminResult.ok).toBe(false);
    if (!adminResult.ok) {
      expect(adminResult.response.status).toBe(401);
    }
  });

  it("RF-22 y RF-62: permite el acceso con sesión válida y devuelve solo id, email y role", async () => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const token = issueToken(user.id);

    const result = await requireAuth(requestWithCookie(token));
    expect(result).toStrictEqual({
      ok: true,
      user: { id: user.id, email: "ana@ejemplo.com", role: "USER" },
    });
  });

  it("RF-23 y RF-34: responde 403 si un USER pide acceso ADMIN y refleja cambios de rol al instante", async () => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const token = issueToken(user.id);

    const denied = await requireAdmin(requestWithCookie(token));
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(403);
      expect(await denied.response.json()).toStrictEqual({
        error: { code: "FORBIDDEN", message: "No tienes permiso para esta operación." },
      });
    }

    await db.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

    const granted = await requireAdmin(requestWithCookie(token));
    expect(granted).toStrictEqual({
      ok: true,
      user: { id: user.id, email: "ana@ejemplo.com", role: "ADMIN" },
    });

    await db.user.update({ where: { id: user.id }, data: { role: "USER" } });

    const revoked = await requireAdmin(requestWithCookie(token));
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) {
      expect(revoked.response.status).toBe(403);
    }
  });

  it("responde 500 INTERNAL_ERROR ante un fallo inesperado de la base de datos", async () => {
    const user = await registerUser("ana@ejemplo.com", "clave1234");
    if (!user) throw new Error("No se pudo crear el usuario");
    const token = issueToken(user.id);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.user, "findUnique").mockRejectedValueOnce(new Error("fallo interno secreto"));

    const result = await requireAuth(requestWithCookie(token));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(500);
      expect(await result.response.json()).toStrictEqual({
        error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
      });
    }
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("fallo interno secreto");
  });
});
