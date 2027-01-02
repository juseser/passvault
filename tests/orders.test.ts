import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as orderByIdRoute from "@/app/api/orders/[id]/route";
import * as ordersRoute from "@/app/api/orders/route";
import { createSessionToken, SESSION_COOKIE, SESSION_SECONDS } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { SECRET_31, SECRET_32 } from "./helpers.ts";

const { GET: listOrdersHandler } = ordersRoute;
const { GET: getOrderHandler } = orderByIdRoute;

const START = new Date("2026-01-01T00:00:00.000Z");
const MISSING_UUID = "00000000-0000-4000-8000-000000000099";

const USER_ORDER_KEYS = [
  "amountCents",
  "createdAt",
  "id",
  "productId",
  "productName",
  "status",
  "updatedAt",
  "userId",
];

const ADMIN_ORDER_KEYS = [
  "amountCents",
  "createdAt",
  "id",
  "productId",
  "productName",
  "status",
  "updatedAt",
  "userEmail",
  "userId",
];

const createAccount = async (email: string, role: "USER" | "ADMIN") => {
  const user = await db.user.create({
    data: { email, passwordHash: "scrypt$fake", role },
    select: { id: true, email: true, role: true },
  });
  const token = createSessionToken(user.id);
  if (!token) throw new Error("No se pudo emitir la sesión de prueba");
  return { user, token };
};

const seedProduct = async (name: string, slug: string, priceCents = 2500) =>
  db.product.create({
    data: {
      name,
      slug,
      description: `Descripción de ${name}`,
      priceCents,
      active: true,
    },
  });

const seedOrder = async (data: {
  userId: string;
  productId: string;
  amountCents: number;
  status?: "PENDING" | "PAID" | "CANCELED";
  paymentReference?: string | null;
  wompiTransactionId?: string | null;
}) =>
  db.order.create({
    data: {
      userId: data.userId,
      productId: data.productId,
      amountCents: data.amountCents,
      status: data.status ?? "PENDING",
      paymentReference: data.paymentReference ?? null,
      wompiTransactionId: data.wompiTransactionId ?? null,
    },
  });

const ordersRequest = (path = "/api/orders", token?: string): NextRequest =>
  new NextRequest(`http://localhost${path}`, {
    method: "GET",
    headers: token === undefined ? {} : { cookie: `${SESSION_COOKIE}=${token}` },
  });

const getOrder = (id: string, token?: string): Promise<Response> =>
  getOrderHandler(ordersRequest(`/api/orders/${id}`, token), {
    params: Promise.resolve({ id }),
  });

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

describe("GET /api/orders", () => {
  it("RF-52 y RF-66: con AUTH_SECRET ausente o inválido responde 500 antes que 401", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");

    for (const badSecret of ["", SECRET_31]) {
      vi.stubEnv("AUTH_SECRET", badSecret);
      for (const req of [ordersRequest(), ordersRequest("/api/orders", token)]) {
        const response = await listOrdersHandler(req);
        expect(response.status).toBe(500);
        expect(await response.json()).toStrictEqual({
          error: {
            code: "SERVER_MISCONFIGURED",
            message: "El servicio no está configurado correctamente.",
          },
        });
      }
    }
  });

  it("RF-20, RF-21, RF-22 y RF-51: sin cookie, inválida, caducada o de cuenta inexistente responde 401", async () => {
    const { token: expiredToken } = await createAccount("user@ejemplo.com", "USER");
    const ghostToken = createSessionToken(MISSING_UUID);
    if (!ghostToken) throw new Error("No se pudo emitir token fantasma");

    for (const req of [
      ordersRequest(),
      ordersRequest("/api/orders", "token.manipulado"),
      ordersRequest("/api/orders", ghostToken),
    ]) {
      const response = await listOrdersHandler(req);
      expect(response.status).toBe(401);
      expect(await response.json()).toStrictEqual({
        error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
      });
    }

    vi.setSystemTime(new Date(START.getTime() + SESSION_SECONDS * 1000));
    const expired = await listOrdersHandler(ordersRequest("/api/orders", expiredToken));
    expect(expired.status).toBe(401);
    expect(await expired.json()).toStrictEqual({
      error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
    });
  });

  it("RF-36, RF-46, RF-64 y RF-11 (Spec 002): USER recibe solo sus órdenes, de más reciente a más antigua, sin userEmail ni campos Wompi", async () => {
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const passA = await seedProduct("Pase A", "pase-a", 1000);
    const passB = await seedProduct("Pase B", "pase-b", 2000);

    const aliceOld = await seedOrder({
      userId: alice.user.id,
      productId: passA.id,
      amountCents: 1000,
      status: "PAID",
      paymentReference: "pv_test_1",
      wompiTransactionId: "tx_test_1",
    });
    vi.setSystemTime(new Date(START.getTime() + 1000));
    await seedOrder({
      userId: bob.user.id,
      productId: passB.id,
      amountCents: 2000,
      status: "PENDING",
      paymentReference: "pv_test_2",
      wompiTransactionId: "tx_test_2",
    });
    vi.setSystemTime(new Date(START.getTime() + 2000));
    const aliceNew = await seedOrder({
      userId: alice.user.id,
      productId: passB.id,
      amountCents: 2000,
      status: "CANCELED",
    });

    const response = await listOrdersHandler(ordersRequest("/api/orders", alice.token));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { orders: Record<string, unknown>[] };

    expect(body.orders.map((o) => o.id)).toStrictEqual([aliceNew.id, aliceOld.id]);
    expect(body.orders[0]).toStrictEqual({
      id: aliceNew.id,
      userId: alice.user.id,
      productId: passB.id,
      productName: "Pase B",
      amountCents: 2000,
      status: "CANCELED",
      createdAt: aliceNew.createdAt.toISOString(),
      updatedAt: aliceNew.updatedAt.toISOString(),
    });
    for (const order of body.orders) {
      expect(Object.keys(order).sort()).toStrictEqual(USER_ORDER_KEYS);
      expect(order).not.toHaveProperty("userEmail");
      expect(order).not.toHaveProperty("paymentReference");
      expect(order).not.toHaveProperty("wompiTransactionId");
    }
  });

  it("RF-36 y RNF-04: USER ignora query param ?userId= ajeno y recibe solo sus órdenes", async () => {
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const pass = await seedProduct("Pase", "pase", 1500);

    const aliceOrder = await seedOrder({
      userId: alice.user.id,
      productId: pass.id,
      amountCents: 1500,
    });
    await seedOrder({
      userId: bob.user.id,
      productId: pass.id,
      amountCents: 1500,
    });

    const response = await listOrdersHandler(
      ordersRequest(`/api/orders?userId=${bob.user.id}`, alice.token),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { orders: { id: string }[] };
    expect(body.orders.map((o) => o.id)).toStrictEqual([aliceOrder.id]);
  });

  it("RF-38, RF-46, RF-64, RF-65 y RF-11 (Spec 002): ADMIN recibe todas las órdenes de más reciente a más antigua con userEmail y sin campos Wompi", async () => {
    const admin = await createAccount("admin@ejemplo.com", "ADMIN");
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const passA = await seedProduct("Pase A", "pase-a", 1000);
    const passB = await seedProduct("Pase B", "pase-b", 3500);

    const first = await seedOrder({
      userId: alice.user.id,
      productId: passA.id,
      amountCents: 1000,
      status: "PAID",
      paymentReference: "pv_test_admin_1",
      wompiTransactionId: "tx_test_admin_1",
    });
    vi.setSystemTime(new Date(START.getTime() + 1000));
    const second = await seedOrder({
      userId: bob.user.id,
      productId: passB.id,
      amountCents: 3500,
      status: "PENDING",
      paymentReference: "pv_test_admin_2",
      wompiTransactionId: "tx_test_admin_2",
    });

    const response = await listOrdersHandler(ordersRequest("/api/orders", admin.token));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { orders: Record<string, unknown>[] };

    expect(body.orders.map((o) => o.id)).toStrictEqual([second.id, first.id]);
    expect(body.orders[0]).toStrictEqual({
      id: second.id,
      userId: bob.user.id,
      userEmail: "bob@ejemplo.com",
      productId: passB.id,
      productName: "Pase B",
      amountCents: 3500,
      status: "PENDING",
      createdAt: second.createdAt.toISOString(),
      updatedAt: second.updatedAt.toISOString(),
    });
    expect(body.orders[1]?.userEmail).toBe("alice@ejemplo.com");
    for (const order of body.orders) {
      expect(Object.keys(order).sort()).toStrictEqual(ADMIN_ORDER_KEYS);
      expect(order).not.toHaveProperty("paymentReference");
      expect(order).not.toHaveProperty("wompiTransactionId");
    }
  });

  it("RF-36 y RF-38: devuelve lista vacía cuando no hay órdenes", async () => {
    const user = await createAccount("user@ejemplo.com", "USER");
    const response = await listOrdersHandler(ordersRequest("/api/orders", user.token));
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ orders: [] });
  });

  it("RF-43 y RNF-01: fallo inesperado de BD responde 500 INTERNAL_ERROR sin filtrar datos en logs", async () => {
    const user = await createAccount("user@ejemplo.com", "USER");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.order, "findMany").mockRejectedValueOnce(new Error("secreto-bd-orders-list"));

    const response = await listOrdersHandler(ordersRequest("/api/orders", user.token));
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("secreto-bd-orders-list");
  });
});

describe("GET /api/orders/[id]", () => {
  it("RF-52 y RF-66: con AUTH_SECRET inválido responde 500 antes que 401 y 404 (incluso con id mal formado)", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    vi.stubEnv("AUTH_SECRET", SECRET_31);

    for (const response of [
      await getOrder("no-es-uuid"),
      await getOrder("no-es-uuid", token),
      await getOrder(MISSING_UUID, token),
    ]) {
      expect(response.status).toBe(500);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "SERVER_MISCONFIGURED",
          message: "El servicio no está configurado correctamente.",
        },
      });
    }
  });

  it("RF-22, RF-66 y RF-67: sin sesión válida responde 401 antes que 404 incluso con id mal formado", async () => {
    const ghostToken = createSessionToken(MISSING_UUID);
    if (!ghostToken) throw new Error("No se pudo emitir token fantasma");

    for (const response of [
      await getOrder("no-es-uuid"),
      await getOrder("no-es-uuid", "token.invalido"),
      await getOrder(MISSING_UUID, ghostToken),
    ]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toStrictEqual({
        error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
      });
    }
  });

  it("RF-37, RF-46, RF-64 y RF-11 (Spec 002): USER obtiene 200 para una orden propia sin userEmail ni campos Wompi", async () => {
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const pass = await seedProduct("Pase Pro", "pase-pro", 4900);
    const order = await seedOrder({
      userId: alice.user.id,
      productId: pass.id,
      amountCents: 4900,
      status: "PAID",
      paymentReference: "pv_test_own",
      wompiTransactionId: "tx_test_own",
    });

    const response = await getOrder(order.id, alice.token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { order: Record<string, unknown> };

    expect(Object.keys(body.order).sort()).toStrictEqual(USER_ORDER_KEYS);
    expect(body.order).toStrictEqual({
      id: order.id,
      userId: alice.user.id,
      productId: pass.id,
      productName: "Pase Pro",
      amountCents: 4900,
      status: "PAID",
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    });
    expect(body.order).not.toHaveProperty("userEmail");
    expect(body.order).not.toHaveProperty("paymentReference");
    expect(body.order).not.toHaveProperty("wompiTransactionId");
  });

  it("RF-40 y RF-41: USER obtiene 404 ORDER_NOT_FOUND para una orden ajena, idéntico al de una inexistente", async () => {
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const pass = await seedProduct("Pase", "pase", 1200);
    const bobOrder = await seedOrder({
      userId: bob.user.id,
      productId: pass.id,
      amountCents: 1200,
    });

    const foreignResponse = await getOrder(bobOrder.id, alice.token);
    const missingResponse = await getOrder(MISSING_UUID, alice.token);

    expect(foreignResponse.status).toBe(404);
    expect(missingResponse.status).toBe(404);

    const foreignBody = await foreignResponse.json();
    const missingBody = await missingResponse.json();

    expect(foreignBody).toStrictEqual({
      error: { code: "ORDER_NOT_FOUND", message: "Orden no encontrada." },
    });
    expect(foreignBody).toStrictEqual(missingBody);
  });

  it("RF-39, RF-46, RF-64, RF-65 y RF-11 (Spec 002): ADMIN obtiene 200 para cualquier orden con userEmail y sin campos Wompi", async () => {
    const admin = await createAccount("admin@ejemplo.com", "ADMIN");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const pass = await seedProduct("Pase VIP", "pase-vip", 9900);
    const bobOrder = await seedOrder({
      userId: bob.user.id,
      productId: pass.id,
      amountCents: 9900,
      status: "PAID",
      paymentReference: "pv_test_vip",
      wompiTransactionId: "tx_test_vip",
    });

    const response = await getOrder(bobOrder.id, admin.token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { order: Record<string, unknown> };

    expect(Object.keys(body.order).sort()).toStrictEqual(ADMIN_ORDER_KEYS);
    expect(body.order).toStrictEqual({
      id: bobOrder.id,
      userId: bob.user.id,
      userEmail: "bob@ejemplo.com",
      productId: pass.id,
      productName: "Pase VIP",
      amountCents: 9900,
      status: "PAID",
      createdAt: bobOrder.createdAt.toISOString(),
      updatedAt: bobOrder.updatedAt.toISOString(),
    });
    expect(body.order).not.toHaveProperty("paymentReference");
    expect(body.order).not.toHaveProperty("wompiTransactionId");
  });

  it("RF-67 y RF-41: id mal formado y orden inexistente responden 404 ORDER_NOT_FOUND", async () => {
    const user = await createAccount("user@ejemplo.com", "USER");
    const admin = await createAccount("admin@ejemplo.com", "ADMIN");

    for (const token of [user.token, admin.token]) {
      for (const id of ["no-es-uuid", "12345", MISSING_UUID]) {
        const response = await getOrder(id, token);
        expect(response.status).toBe(404);
        expect(await response.json()).toStrictEqual({
          error: { code: "ORDER_NOT_FOUND", message: "Orden no encontrada." },
        });
      }
    }
  });

  it("RF-43 y RNF-01: fallo inesperado de BD responde 500 INTERNAL_ERROR sin filtrar datos en logs", async () => {
    const user = await createAccount("user@ejemplo.com", "USER");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.order, "findFirst").mockRejectedValueOnce(new Error("secreto-bd-order-detail"));

    const response = await getOrder(MISSING_UUID, user.token);
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("secreto-bd-order-detail");
  });
});

describe("RF-42: ausencia de borrado de órdenes", () => {
  it("ni /api/orders ni /api/orders/[id] exportan DELETE", () => {
    expect("DELETE" in ordersRoute).toBe(false);
    expect("DELETE" in orderByIdRoute).toBe(false);
  });
});
