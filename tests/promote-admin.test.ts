import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { promoteAdmin } from "@/lib/promote-admin";
import { registerUser } from "@/lib/users";
import { EXPANDING_EMAIL, HUGE_EMAIL } from "./helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("promoción a ADMIN", () => {
  it("RF-24: promueve a ADMIN una cuenta registrada sin alterar otras cuentas", async () => {
    const target = await registerUser("admin@ejemplo.com", "clave1234");
    const other = await registerUser("otro@ejemplo.com", "clave1234");
    if (!target || !other) throw new Error("No se pudieron crear las cuentas");

    const result = await promoteAdmin("admin@ejemplo.com");

    expect(result).toMatchObject({
      ok: true,
      alreadyAdmin: false,
      user: { id: target.id, email: "admin@ejemplo.com", role: "ADMIN" },
    });

    const promoted = await db.user.findUnique({ where: { id: target.id } });
    const untouched = await db.user.findUnique({ where: { id: other.id } });
    expect(promoted?.role).toBe("ADMIN");
    expect(untouched?.role).toBe("USER");
  });

  it("RF-55: normaliza el correo recortando espacios y pasando a minúsculas", async () => {
    const target = await registerUser("persona@ejemplo.com", "clave1234");
    if (!target) throw new Error("No se pudo crear la cuenta");

    const result = await promoteAdmin("   PeRsOnA@EjEmPlO.CoM  ");

    expect(result).toMatchObject({
      ok: true,
      alreadyAdmin: false,
      user: { id: target.id, email: "persona@ejemplo.com", role: "ADMIN" },
    });

    const stored = await db.user.findUnique({ where: { id: target.id } });
    expect(stored?.role).toBe("ADMIN");
  });

  it("RF-56: es idempotente si la cuenta ya es ADMIN y no modifica datos", async () => {
    const target = await registerUser("admin@ejemplo.com", "clave1234");
    if (!target) throw new Error("No se pudo crear la cuenta");

    const first = await promoteAdmin("admin@ejemplo.com");
    expect(first.ok).toBe(true);

    const updateSpy = vi.spyOn(db.user, "update");
    const second = await promoteAdmin("admin@ejemplo.com");

    expect(second).toMatchObject({
      ok: true,
      alreadyAdmin: true,
      user: { id: target.id, email: "admin@ejemplo.com", role: "ADMIN" },
    });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("RF-25 y RF-57: informa de error si el correo no existe sin modificar datos", async () => {
    const existing = await registerUser("existente@ejemplo.com", "clave1234");
    if (!existing) throw new Error("No se pudo crear la cuenta");

    const updateSpy = vi.spyOn(db.user, "update");
    const result = await promoteAdmin("no-existe@ejemplo.com");

    expect(result).toMatchObject({
      ok: false,
      reason: "NOT_FOUND",
    });
    expect(result.message).toBeTruthy();
    expect(updateSpy).not.toHaveBeenCalled();

    const stored = await db.user.findUnique({ where: { id: existing.id } });
    expect(stored?.role).toBe("USER");
  });

  it.each([
    ["ausente", undefined],
    ["vacío", ""],
    ["solo espacios", "   "],
  ])("RF-57: falla si el argumento está %s sin consultar ni modificar datos", async (_case, arg) => {
    const findSpy = vi.spyOn(db.user, "findUnique");
    const updateSpy = vi.spyOn(db.user, "update");

    const result = await promoteAdmin(arg);

    expect(result).toMatchObject({
      ok: false,
      reason: "MISSING_EMAIL",
    });
    expect(result.message).toBeTruthy();
    expect(findSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["sin arroba", "no-es-correo"],
    ["dominio sin punto", "a@b"],
    ["puntos seguidos", "a@b..com"],
    ["espacio interior", "a b@c.com"],
    ["doble arroba", "a@@c.com"],
    ["con carácter nulo U+0000", "a\u0000@ejemplo.com"],
    ["supera 254 caracteres", `${"a".repeat(245)}@ejemplo.com`],
    ["enorme", HUGE_EMAIL],
    ["se expande en minúsculas", EXPANDING_EMAIL],
  ])("RF-57: rechaza correo inválido (%s) sin consultar ni modificar datos", async (_case, invalidEmail) => {
    const findSpy = vi.spyOn(db.user, "findUnique");
    const updateSpy = vi.spyOn(db.user, "update");

    const result = await promoteAdmin(invalidEmail);

    expect(result).toMatchObject({
      ok: false,
      reason: "INVALID_EMAIL",
    });
    expect(result.message).toBeTruthy();
    expect(findSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
