import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as checkoutRoute from "@/app/api/checkout/route";
import { createSessionToken, SESSION_COOKIE, SESSION_SECONDS } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { SECRET_31, SECRET_32 } from "./helpers.ts";

const { POST: checkoutHandler } = checkoutRoute;

const START = new Date("2026-01-01T00:00:00.000Z");
const MISSING_UUID = "00000000-0000-4000-8000-000000000099";

const TEST_WOMPI_PUBLIC_KEY = "pub_test_checkout_public_key_123";
const TEST_WOMPI_INTEGRITY_SECRET = "test_integrity_super_secret_checkout_987";
const TEST_WOMPI_EVENTS_SECRET = "test_events_super_secret_checkout_654";

const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");

const createAccount = async (email: string, role: "USER" | "ADMIN") => {
  const user = await db.user.create({
    data: { email, passwordHash: "scrypt$fake", role },
    select: { id: true, email: true, role: true },
  });
  const token = createSessionToken(user.id);
  if (!token) throw new Error("No se pudo emitir la sesión de prueba");
  return { user, token };
};

const seedProduct = async (overrides?: {
  name?: string;
  slug?: string;
  priceCents?: number;
  active?: boolean;
  deletedAt?: Date | null;
}) =>
  db.product.create({
    data: {
      name: overrides?.name ?? "Pase Pro COP",
      slug: overrides?.slug ?? "pase-pro-cop",
      description: "Acceso digital completo",
      priceCents: overrides?.priceCents ?? 2_500_000,
      active: overrides?.active ?? true,
      deletedAt: overrides?.deletedAt ?? null,
    },
  });

const checkoutRequest = (options?: {
  token?: string;
  body?: unknown;
  raw?: string;
}): NextRequest => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options?.token !== undefined) {
    headers.cookie = `${SESSION_COOKIE}=${options.token}`;
  }
  return new NextRequest("http://localhost/api/checkout", {
    method: "POST",
    headers,
    body: options?.raw ?? (options?.body === undefined ? undefined : JSON.stringify(options.body)),
  });
};

const countOrders = async (): Promise<number> => (await db.order.findMany()).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("AUTH_SECRET", SECRET_32);
  vi.stubEnv("WOMPI_PUBLIC_KEY", TEST_WOMPI_PUBLIC_KEY);
  vi.stubEnv("WOMPI_INTEGRITY_SECRET", TEST_WOMPI_INTEGRITY_SECRET);
  vi.stubEnv("WOMPI_EVENTS_SECRET", TEST_WOMPI_EVENTS_SECRET);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/checkout — precedencia de errores y validaciones", () => {
  it("RF-02: AUTH_SECRET ausente o < 32 caracteres responde 500 SERVER_MISCONFIGURED antes que 401 y sin crear orden", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    const product = await seedProduct();

    for (const badSecret of ["", SECRET_31]) {
      vi.stubEnv("AUTH_SECRET", badSecret);
      vi.stubEnv("WOMPI_PUBLIC_KEY", "");
      vi.stubEnv("WOMPI_INTEGRITY_SECRET", "");

      for (const req of [
        checkoutRequest({ body: { productId: product.id } }),
        checkoutRequest({ raw: "{invalido" }),
        checkoutRequest({ token, body: { productId: product.id } }),
      ]) {
        const response = await checkoutHandler(req);
        expect(response.status).toBe(500);
        expect(await response.json()).toStrictEqual({
          error: {
            code: "SERVER_MISCONFIGURED",
            message: "El servicio no está configurado correctamente.",
          },
        });
      }
    }

    expect(await countOrders()).toBe(0);
  });

  it("RF-02: sin cookie, cookie inválida, caducada o cuenta inexistente responde 401 antes que Wompi 500 o cuerpo 400", async () => {
    const { token: expiredToken } = await createAccount("user@ejemplo.com", "USER");
    const ghostToken = createSessionToken(MISSING_UUID);
    if (!ghostToken) throw new Error("No se pudo emitir token fantasma");

    // Incluso sin secretos de Wompi y con cuerpo inválido, debe prevalecer 401
    vi.stubEnv("WOMPI_PUBLIC_KEY", "");
    vi.stubEnv("WOMPI_INTEGRITY_SECRET", "");

    for (const req of [
      checkoutRequest({ raw: "{no-es-json" }),
      checkoutRequest({ token: "cookie.invalida", body: {} }),
      checkoutRequest({ token: ghostToken, body: { productId: "no-uuid" } }),
    ]) {
      const response = await checkoutHandler(req);
      expect(response.status).toBe(401);
      expect(await response.json()).toStrictEqual({
        error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
      });
    }

    vi.setSystemTime(new Date(START.getTime() + SESSION_SECONDS * 1000));
    const expiredResponse = await checkoutHandler(
      checkoutRequest({ token: expiredToken, raw: "{no-es-json" }),
    );
    expect(expiredResponse.status).toBe(401);
    expect(await expiredResponse.json()).toStrictEqual({
      error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
    });

    expect(await countOrders()).toBe(0);
  });

  it("RF-06 y RNF-01: autenticado sin WOMPI_PUBLIC_KEY o WOMPI_INTEGRITY_SECRET responde 500 antes que 400/404 y sin filtrar secretos", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");

    const misconfiguredCases = [
      { publicKey: "", integritySecret: "" },
      { publicKey: TEST_WOMPI_PUBLIC_KEY, integritySecret: "" },
      { publicKey: TEST_WOMPI_PUBLIC_KEY, integritySecret: "   " },
      { publicKey: "", integritySecret: TEST_WOMPI_INTEGRITY_SECRET },
      { publicKey: "   ", integritySecret: TEST_WOMPI_INTEGRITY_SECRET },
    ];

    for (const envCase of misconfiguredCases) {
      vi.stubEnv("WOMPI_PUBLIC_KEY", envCase.publicKey);
      vi.stubEnv("WOMPI_INTEGRITY_SECRET", envCase.integritySecret);

      for (const req of [
        checkoutRequest({ token, raw: "{malformed" }),
        checkoutRequest({ token, body: {} }),
        checkoutRequest({ token, body: { productId: MISSING_UUID } }),
      ]) {
        const response = await checkoutHandler(req);
        expect(response.status).toBe(500);
        const text = await response.text();
        expect(JSON.parse(text)).toStrictEqual({
          error: {
            code: "SERVER_MISCONFIGURED",
            message: "El servicio no está configurado correctamente.",
          },
        });
        expect(text).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
        expect(text).not.toContain(TEST_WOMPI_EVENTS_SECRET);
        expect(text).not.toContain(SECRET_32);
      }
    }

    expect(await countOrders()).toBe(0);
  });

  it("RF-04 y RNF-03: cuerpo no-JSON, no-objeto, sin productId o productId no UUID responde 400 sin crear orden", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");

    const invalidRequests = [
      checkoutRequest({ token, raw: "{no-json" }),
      checkoutRequest({ token }),
      checkoutRequest({ token, body: [] }),
      checkoutRequest({ token, body: "solo-texto" }),
      checkoutRequest({ token, body: null }),
      checkoutRequest({ token, body: 12345 }),
      checkoutRequest({ token, body: {} }),
      checkoutRequest({ token, body: { productId: "" } }),
      checkoutRequest({ token, body: { productId: "no-es-uuid" } }),
      checkoutRequest({ token, body: { productId: 12345 } }),
      checkoutRequest({ token, body: { productId: `${MISSING_UUID}extra` } }),
    ];

    for (const req of invalidRequests) {
      const response = await checkoutHandler(req);
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Los datos enviados no son válidos.",
        },
      });
    }

    expect(await countOrders()).toBe(0);
  });

  it("RF-04: producto inexistente, inactivo o eliminado responde 404 PRODUCT_NOT_FOUND sin crear orden", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    const inactiveProduct = await seedProduct({
      name: "Inactivo",
      slug: "inactivo",
      active: false,
      deletedAt: null,
    });
    const deletedActiveProduct = await seedProduct({
      name: "Eliminado Activo",
      slug: "eliminado-activo",
      active: true,
      deletedAt: new Date("2025-12-31T00:00:00.000Z"),
    });
    const deletedInactiveProduct = await seedProduct({
      name: "Eliminado Inactivo",
      slug: "eliminado-inactivo",
      active: false,
      deletedAt: new Date("2025-12-31T00:00:00.000Z"),
    });

    for (const productId of [
      MISSING_UUID,
      inactiveProduct.id,
      deletedActiveProduct.id,
      deletedInactiveProduct.id,
    ]) {
      const response = await checkoutHandler(checkoutRequest({ token, body: { productId } }));
      expect(response.status).toBe(404);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "PRODUCT_NOT_FOUND",
          message: "Producto no encontrado.",
        },
      });
    }

    expect(await countOrders()).toBe(0);
  });
});

describe("POST /api/checkout — camino feliz, firma SHA-256 y protección de precio/secretos", () => {
  it.each(["USER", "ADMIN"] as const)(
    "RF-02, RF-03, RF-05 y RNF-01: cuenta %s crea orden PENDING en COP con precio de BD y firma verificable",
    async (role) => {
      const { user, token } = await createAccount(`${role.toLowerCase()}@ejemplo.com`, role);
      const product = await seedProduct({
        name: "Pase Anual",
        slug: `pase-anual-${role.toLowerCase()}`,
        priceCents: 4_990_000,
        active: true,
      });

      const response = await checkoutHandler(
        checkoutRequest({ token, body: { productId: product.id } }),
      );
      expect(response.status).toBe(201);

      const rawText = await response.text();
      expect(rawText).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
      expect(rawText).not.toContain(TEST_WOMPI_EVENTS_SECRET);
      expect(rawText).not.toContain(SECRET_32);

      const body = JSON.parse(rawText) as {
        order: {
          id: string;
          productId: string;
          amountCents: number;
          currency: string;
          status: string;
          paymentReference: string;
        };
        checkout: {
          url: string;
          publicKey: string;
          currency: string;
          amountInCents: number;
          reference: string;
          signatureIntegrity: string;
        };
      };

      expect(Object.keys(body).sort()).toStrictEqual(["checkout", "order"]);
      expect(Object.keys(body.order).sort()).toStrictEqual([
        "amountCents",
        "currency",
        "id",
        "paymentReference",
        "productId",
        "status",
      ]);
      expect(Object.keys(body.checkout).sort()).toStrictEqual([
        "amountInCents",
        "currency",
        "publicKey",
        "reference",
        "signatureIntegrity",
        "url",
      ]);

      expect(body.order.productId).toBe(product.id);
      expect(body.order.amountCents).toBe(4_990_000);
      expect(body.order.currency).toBe("COP");
      expect(body.order.status).toBe("PENDING");
      expect(body.order.paymentReference).toMatch(/^pv_[0-9a-f]{32}$/);

      const expectedSignature = sha256Hex(
        `${body.order.paymentReference}${4_990_000}COP${TEST_WOMPI_INTEGRITY_SECRET}`,
      );
      expect(body.checkout.publicKey).toBe(TEST_WOMPI_PUBLIC_KEY);
      expect(body.checkout.currency).toBe("COP");
      expect(body.checkout.amountInCents).toBe(4_990_000);
      expect(body.checkout.reference).toBe(body.order.paymentReference);
      expect(body.checkout.signatureIntegrity).toBe(expectedSignature);

      const parsedUrl = new URL(body.checkout.url);
      expect(`${parsedUrl.origin}${parsedUrl.pathname}`).toBe("https://checkout.wompi.co/p/");
      expect(parsedUrl.searchParams.get("public-key")).toBe(TEST_WOMPI_PUBLIC_KEY);
      expect(parsedUrl.searchParams.get("currency")).toBe("COP");
      expect(parsedUrl.searchParams.get("amount-in-cents")).toBe("4990000");
      expect(parsedUrl.searchParams.get("reference")).toBe(body.order.paymentReference);
      expect(parsedUrl.searchParams.get("signature:integrity")).toBe(expectedSignature);
      expect(body.checkout.url).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
      expect(body.checkout.url).not.toContain(TEST_WOMPI_EVENTS_SECRET);
      expect(body.checkout.url).not.toContain(SECRET_32);

      const persisted = await db.order.findUnique({ where: { id: body.order.id } });
      expect(persisted).not.toBeNull();
      expect(persisted?.userId).toBe(user.id);
      expect(persisted?.productId).toBe(product.id);
      expect(persisted?.amountCents).toBe(4_990_000);
      expect(persisted?.status).toBe("PENDING");
      expect(persisted?.paymentReference).toBe(body.order.paymentReference);
      expect(persisted?.wompiTransactionId).toBeNull();
    },
  );

  it("RF-03: ignora priceCents, amountCents, amountInCents, currency, userId, status y campos desconocidos enviados por el cliente", async () => {
    const alice = await createAccount("alice@ejemplo.com", "USER");
    const bob = await createAccount("bob@ejemplo.com", "USER");
    const product = await seedProduct({
      name: "Pase Blindado",
      slug: "pase-blindado",
      priceCents: 1_250_000,
    });

    const response = await checkoutHandler(
      checkoutRequest({
        token: alice.token,
        body: {
          productId: product.id,
          priceCents: 1,
          amountCents: 1,
          amountInCents: 1,
          currency: "USD",
          userId: bob.user.id,
          status: "PAID",
          paymentReference: "pv_manipulada_por_cliente",
          unknownExtraField: "ignorar",
        },
      }),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      order: {
        id: string;
        amountCents: number;
        currency: string;
        status: string;
        paymentReference: string;
      };
      checkout: {
        amountInCents: number;
        currency: string;
        reference: string;
        signatureIntegrity: string;
      };
    };

    expect(body.order.amountCents).toBe(1_250_000);
    expect(body.order.currency).toBe("COP");
    expect(body.order.status).toBe("PENDING");
    expect(body.order.paymentReference).not.toBe("pv_manipulada_por_cliente");
    expect(body.checkout.amountInCents).toBe(1_250_000);
    expect(body.checkout.currency).toBe("COP");
    expect(body.checkout.reference).toBe(body.order.paymentReference);
    expect(body.checkout.signatureIntegrity).toBe(
      sha256Hex(`${body.order.paymentReference}1250000COP${TEST_WOMPI_INTEGRITY_SECRET}`),
    );

    const persisted = await db.order.findUnique({ where: { id: body.order.id } });
    expect(persisted?.userId).toBe(alice.user.id);
    expect(persisted?.amountCents).toBe(1_250_000);
    expect(persisted?.status).toBe("PENDING");
    expect(persisted?.paymentReference).toBe(body.order.paymentReference);
  });

  it("RF-03: dos checkouts consecutivos generan órdenes y paymentReference distintos", async () => {
    const { user, token } = await createAccount("user@ejemplo.com", "USER");
    const product = await seedProduct({
      name: "Pase Doble",
      slug: "pase-doble",
      priceCents: 300_000,
    });

    const firstRes = await checkoutHandler(
      checkoutRequest({ token, body: { productId: product.id } }),
    );
    const secondRes = await checkoutHandler(
      checkoutRequest({ token, body: { productId: product.id } }),
    );

    expect(firstRes.status).toBe(201);
    expect(secondRes.status).toBe(201);

    const first = (await firstRes.json()) as {
      order: { id: string; paymentReference: string };
      checkout: { reference: string; signatureIntegrity: string };
    };
    const second = (await secondRes.json()) as {
      order: { id: string; paymentReference: string };
      checkout: { reference: string; signatureIntegrity: string };
    };

    expect(first.order.id).not.toBe(second.order.id);
    expect(first.order.paymentReference).not.toBe(second.order.paymentReference);
    expect(first.checkout.reference).toBe(first.order.paymentReference);
    expect(second.checkout.reference).toBe(second.order.paymentReference);
    expect(first.checkout.signatureIntegrity).not.toBe(second.checkout.signatureIntegrity);

    const allOrders = await db.order.findMany({ where: { userId: user.id } });
    expect(allOrders).toHaveLength(2);
  });
});

describe("POST /api/checkout — errores inesperados y métodos HTTP", () => {
  it("RNF-01: error inesperado de BD responde 500 INTERNAL_ERROR sin filtrar secretos ni datos en logs", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    const product = await seedProduct();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.spyOn(db.product, "findFirst").mockRejectedValueOnce(
      new Error(
        `fallo-bd ${TEST_WOMPI_INTEGRITY_SECRET} ${TEST_WOMPI_EVENTS_SECRET} ${SECRET_32} ${product.id}`,
      ),
    );

    const response = await checkoutHandler(
      checkoutRequest({ token, body: { productId: product.id } }),
    );
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(text).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
    expect(text).not.toContain(TEST_WOMPI_EVENTS_SECRET);
    expect(text).not.toContain(SECRET_32);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
    expect(logged).not.toContain(TEST_WOMPI_EVENTS_SECRET);
    expect(logged).not.toContain(SECRET_32);
    expect(logged).not.toContain(product.id);
  });

  it("RNF-01: error inesperado al crear la orden en BD responde 500 INTERNAL_ERROR sin filtrar secretos", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    const product = await seedProduct();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.spyOn(db.order, "create").mockRejectedValueOnce(
      new Error(`create-failed ${TEST_WOMPI_INTEGRITY_SECRET}`),
    );

    const response = await checkoutHandler(
      checkoutRequest({ token, body: { productId: product.id } }),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(TEST_WOMPI_INTEGRITY_SECRET);
  });

  it("solo expone POST en /api/checkout", () => {
    expect("POST" in checkoutRoute).toBe(true);
    expect("GET" in checkoutRoute).toBe(false);
    expect("PUT" in checkoutRoute).toBe(false);
    expect("PATCH" in checkoutRoute).toBe(false);
    expect("DELETE" in checkoutRoute).toBe(false);
  });
});
