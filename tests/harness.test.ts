import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { describe, expect, it } from "vitest";

const loadDb = async () => (await import("@/lib/db")).db;

const createOwners = async () => {
  const db = await loadDb();
  const user = await db.user.create({
    data: { email: "ana@example.com", passwordHash: "hash-ficticio" },
  });
  const product = await db.product.create({
    data: { name: "Pase", slug: "pase", description: "Pase de prueba", priceCents: 100 },
  });
  return { db, user, product };
};

describe("entorno de pruebas", () => {
  it("RF-68: npm test ejecuta la suite", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(scripts.test).toBe("vitest run");
  });

  it("RF-44: bloquea la red", async () => {
    await expect(async () => fetch("http://127.0.0.1:9")).rejects.toThrow("Red bloqueada");
    expect(() => connect(9, "127.0.0.1")).toThrow("Red bloqueada");
  });

  it("RF-44: no expone la conexión a la base ni secretos", () => {
    expect(process.env.DATABASE_URL).toBeUndefined();
    expect(process.env.AUTH_SECRET).toBeUndefined();
  });
});

describe("doble en memoria de la base", () => {
  it("RF-44: crea y lee registros con sus valores por defecto", async () => {
    const { db, user, product } = await createOwners();
    expect(user.role).toBe("USER");
    expect(product.active).toBe(false);
    expect(product.deletedAt).toBeNull();
    await expect(db.user.findUnique({ where: { id: user.id } })).resolves.toEqual(user);
  });

  it("se vacía entre pruebas", async () => {
    const db = await loadDb();
    await expect(db.user.findMany()).resolves.toEqual([]);
  });

  it("reproduce P2002 en un campo único", async () => {
    const { db, user } = await createOwners();
    await expect(
      db.user.create({ data: { email: user.email, passwordHash: "otro" } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("permite varios identificadores de Stripe ausentes y rechaza repetidos", async () => {
    const { db, user, product } = await createOwners();
    const data = { userId: user.id, productId: product.id, amountCents: 100 };
    await db.order.create({ data });
    await db.order.create({ data });
    await db.order.create({ data: { ...data, stripeSessionId: "cs_1", stripeEventId: "evt_1" } });
    await expect(
      db.order.create({ data: { ...data, stripeSessionId: "cs_1" } }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      db.order.create({ data: { ...data, stripeEventId: "evt_1" } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
