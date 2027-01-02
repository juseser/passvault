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

  it("RF-44 y RF-12 (Spec 002): no expone la conexión a la base ni secretos de auth o Wompi", () => {
    expect(process.env.DATABASE_URL).toBeUndefined();
    expect(process.env.AUTH_SECRET).toBeUndefined();
    expect(process.env.WOMPI_PUBLIC_KEY).toBeUndefined();
    expect(process.env.WOMPI_INTEGRITY_SECRET).toBeUndefined();
    expect(process.env.WOMPI_EVENTS_SECRET).toBeUndefined();
    expect(process.env.WOMPI_PRIVATE_KEY).toBeUndefined();
    const setupSource = readFileSync("tests/setup.ts", "utf8");
    expect(setupSource).toContain("delete process.env.WOMPI_PUBLIC_KEY");
    expect(setupSource).toContain("delete process.env.WOMPI_INTEGRITY_SECRET");
    expect(setupSource).toContain("delete process.env.WOMPI_EVENTS_SECRET");
    expect(setupSource).toContain("delete process.env.WOMPI_PRIVATE_KEY");
    expect(setupSource).not.toMatch(/STRIPE_/);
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

  it("RF-01 (Spec 002): permite varios identificadores de Wompi ausentes y rechaza repetidos", async () => {
    const { db, user, product } = await createOwners();
    const data = { userId: user.id, productId: product.id, amountCents: 2500000 };
    const first = await db.order.create({ data });
    const second = await db.order.create({ data });
    expect(first.paymentReference).toBeNull();
    expect(first.wompiTransactionId).toBeNull();
    expect(second.paymentReference).toBeNull();
    expect(second.wompiTransactionId).toBeNull();

    await db.order.create({
      data: { ...data, paymentReference: "pv_1", wompiTransactionId: "tx_1" },
    });
    await expect(
      db.order.create({ data: { ...data, paymentReference: "pv_1" } }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      db.order.create({ data: { ...data, wompiTransactionId: "tx_1" } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("soporta updateMany condicional y reproduce P2002 sin mutar la orden en conflicto", async () => {
    const { db, user, product } = await createOwners();
    const base = { userId: user.id, productId: product.id, amountCents: 2500000 };
    const orderA = await db.order.create({ data: { ...base, paymentReference: "pv_a" } });
    const orderB = await db.order.create({ data: { ...base, paymentReference: "pv_b" } });

    const updated = await db.order.updateMany({
      where: { id: orderA.id, status: "PENDING" },
      data: { status: "PAID", wompiTransactionId: "tx_shared" },
    });
    expect(updated).toEqual({ count: 1 });

    const repeated = await db.order.updateMany({
      where: { id: orderA.id, status: "PENDING" },
      data: { status: "CANCELED", wompiTransactionId: "tx_other" },
    });
    expect(repeated).toEqual({ count: 0 });

    await expect(
      db.order.updateMany({
        where: { id: orderB.id, status: "PENDING" },
        data: { status: "PAID", wompiTransactionId: "tx_shared" },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const stillPending = await db.order.findUnique({ where: { id: orderB.id } });
    expect(stillPending?.status).toBe("PENDING");
    expect(stillPending?.wompiTransactionId).toBeNull();
  });
});
