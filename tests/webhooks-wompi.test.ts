import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as orderByIdRoute from "@/app/api/orders/[id]/route";
import * as ordersRoute from "@/app/api/orders/route";
import * as wompiWebhookRoute from "@/app/api/webhooks/wompi/route";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { SECRET_31, SECRET_32 } from "./helpers.ts";

const { POST: webhookHandler } = wompiWebhookRoute;
const { GET: listOrdersHandler } = ordersRoute;
const { GET: getOrderHandler } = orderByIdRoute;

const TEST_WOMPI_EVENTS_SECRET = "test_events_super_secret_webhook_789";

const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");

const resolvePath = (data: Record<string, unknown>, path: string): string => {
  let current: unknown = data;
  for (const segment of path.split(".")) {
    current = (current as Record<string, unknown>)[segment];
  }
  return String(current);
};

const signEvent = ({
  data,
  properties,
  timestamp,
  secret = TEST_WOMPI_EVENTS_SECRET,
}: {
  data: Record<string, unknown>;
  properties: string[];
  timestamp: number | string;
  secret?: string;
}): string => {
  const concatenated = properties.map((prop) => resolvePath(data, prop)).join("");
  return sha256Hex(`${concatenated}${String(timestamp)}${secret}`);
};

const webhookRequest = (options: {
  body?: unknown;
  raw?: string;
  headerChecksum?: string;
}): NextRequest => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.headerChecksum !== undefined) {
    headers["X-Event-Checksum"] = options.headerChecksum;
  }
  return new NextRequest("http://localhost/api/webhooks/wompi", {
    method: "POST",
    headers,
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
};

const buildSignedTransactionWebhook = (options: {
  transaction: Record<string, unknown>;
  properties?: string[];
  timestamp?: number | string;
  timestampLocation?: "root" | "signature";
  checksumMode?: "both" | "header" | "body" | "both-mixed-case";
  secret?: string;
  event?: string;
}): NextRequest => {
  const data: Record<string, unknown> = { transaction: options.transaction };
  const properties = options.properties ?? [
    "transaction.id",
    "transaction.status",
    "transaction.amount_in_cents",
  ];
  const timestamp = options.timestamp ?? 1700000000;
  const checksum = signEvent({ data, properties, timestamp, secret: options.secret });
  const checksumMode = options.checksumMode ?? "both";
  const timestampLocation = options.timestampLocation ?? "root";

  const signature: Record<string, unknown> = { properties };
  if (timestampLocation === "signature") {
    signature.timestamp = timestamp;
  }
  if (checksumMode === "both" || checksumMode === "body") {
    signature.checksum = checksum;
  } else if (checksumMode === "both-mixed-case") {
    signature.checksum = checksum.toLowerCase();
  }

  const body: Record<string, unknown> = {
    event: options.event ?? "transaction.updated",
    data,
    signature,
  };
  if (timestampLocation === "root") {
    body.timestamp = timestamp;
  }

  let headerChecksum: string | undefined;
  if (checksumMode === "both" || checksumMode === "header") {
    headerChecksum = checksum;
  } else if (checksumMode === "both-mixed-case") {
    headerChecksum = checksum.toUpperCase();
  }

  return webhookRequest({ body, headerChecksum });
};

const createAccount = async (email: string, role: "USER" | "ADMIN") => {
  const user = await db.user.create({
    data: { email, passwordHash: "scrypt$fake", role },
    select: { id: true, email: true, role: true },
  });
  return user;
};

const seedOrderWithProduct = async (overrides?: {
  email?: string;
  slug?: string;
  amountCents?: number;
  status?: "PENDING" | "PAID" | "CANCELED";
  paymentReference?: string | null;
  wompiTransactionId?: string | null;
}) => {
  const user = await createAccount(overrides?.email ?? "buyer@ejemplo.com", "USER");
  const product = await db.product.create({
    data: {
      name: "Pase Digital COP",
      slug: overrides?.slug ?? `pase-digital-${Math.random().toString(16).slice(2, 10)}`,
      description: "Acceso digital",
      priceCents: overrides?.amountCents ?? 2_500_000,
      active: true,
    },
  });
  const order = await db.order.create({
    data: {
      userId: user.id,
      productId: product.id,
      amountCents: overrides?.amountCents ?? 2_500_000,
      status: overrides?.status ?? "PENDING",
      paymentReference:
        overrides?.paymentReference === undefined
          ? `pv_${Math.random().toString(16).slice(2).padEnd(32, "0").slice(0, 32)}`
          : overrides.paymentReference,
      wompiTransactionId: overrides?.wompiTransactionId ?? null,
    },
  });
  return { user, product, order };
};

beforeEach(() => {
  vi.stubEnv("WOMPI_EVENTS_SECRET", TEST_WOMPI_EVENTS_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/webhooks/wompi — precedencia de configuración e independencia de AUTH_SECRET", () => {
  it("RF-06 y RNF-01: si falta WOMPI_EVENTS_SECRET o está vacío responde 500 antes que 400 sin mutar órdenes ni exponer secretos", async () => {
    const { order } = await seedOrderWithProduct({ paymentReference: "pv_ref_misconfig_001" });

    for (const badSecret of ["", "   "]) {
      vi.stubEnv("WOMPI_EVENTS_SECRET", badSecret);

      for (const req of [
        webhookRequest({ raw: "{json-invalido" }),
        webhookRequest({ body: { invalido: true } }),
        webhookRequest({
          body: {
            event: "transaction.updated",
            data: { transaction: { id: "tx_1", reference: order.paymentReference, status: "APPROVED" } },
            timestamp: 1700000000,
            signature: { properties: ["transaction.id"], checksum: "0".repeat(64) },
          },
          headerChecksum: "0".repeat(64),
        }),
      ]) {
        const response = await webhookHandler(req);
        expect(response.status).toBe(500);
        const text = await response.text();
        expect(JSON.parse(text)).toStrictEqual({
          error: {
            code: "SERVER_MISCONFIGURED",
            message: "El servicio no está configurado correctamente.",
          },
        });
        expect(text).not.toContain(TEST_WOMPI_EVENTS_SECRET);
      }
    }

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it("RF-06: opera con normalidad aunque AUTH_SECRET falte o tenga menos de 32 caracteres", async () => {
    for (const [index, badAuthSecret] of [undefined, "", SECRET_31].entries()) {
      if (badAuthSecret === undefined) {
        delete process.env.AUTH_SECRET;
      } else {
        vi.stubEnv("AUTH_SECRET", badAuthSecret);
      }

      const { order } = await seedOrderWithProduct({
        email: `buyer-${index}@ejemplo.com`,
        slug: `pase-no-auth-${index}`,
        amountCents: 1_500_000,
        paymentReference: `pv_no_auth_ref_${index}`,
      });

      const response = await webhookHandler(
        buildSignedTransactionWebhook({
          transaction: {
            id: `tx_no_auth_${index}`,
            reference: order.paymentReference,
            status: "APPROVED",
            amount_in_cents: 1_500_000,
            currency: "COP",
          },
        }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ received: true });

      const updated = await db.order.findUnique({ where: { id: order.id } });
      expect(updated?.status).toBe("PAID");
      expect(updated?.wompiTransactionId).toBe(`tx_no_auth_${index}`);
    }
  });
});

describe("POST /api/webhooks/wompi — validación de payload y verificación de firma (RF-07)", () => {
  it("RF-07 y RNF-03: JSON mal formado, no-objeto o envoltura inválida responde 400 VALIDATION_ERROR sin mutar órdenes", async () => {
    const { order } = await seedOrderWithProduct({ paymentReference: "pv_ref_invalid_json" });

    const badRequests = [
      webhookRequest({ raw: "{no-es-json" }),
      webhookRequest({}),
      webhookRequest({ body: [] }),
      webhookRequest({ body: "texto" }),
      webhookRequest({ body: null }),
      webhookRequest({ body: 123 }),
      webhookRequest({ body: {} }),
      webhookRequest({ body: { event: "", data: {}, signature: { properties: ["a"] } } }),
      webhookRequest({
        body: { event: "transaction.updated", data: "no-objeto", signature: { properties: ["a"] } },
      }),
      webhookRequest({ body: { event: "transaction.updated", data: {} } }),
      webhookRequest({
        body: { event: "transaction.updated", data: {}, signature: { properties: [""] } },
      }),
    ];

    for (const req of badRequests) {
      const response = await webhookHandler(req);
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Los datos enviados no son válidos.",
        },
      });
    }

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it("RF-07 y RNF-02: rechaza firma ausente, alterada, discrepante, properties vacío/ruta inexistente/no escalar y prototype pollution con 400 INVALID_WEBHOOK_SIGNATURE", async () => {
    const { order } = await seedOrderWithProduct({
      amountCents: 2_500_000,
      paymentReference: "pv_ref_bad_sig",
    });

    const baseTransaction = {
      id: "tx_bad_sig_1",
      reference: order.paymentReference,
      status: "APPROVED",
      amount_in_cents: 2_500_000,
      currency: "COP",
      nested: { obj: { k: "v" }, arr: [1, 2], nil: null },
    };
    const data = { transaction: baseTransaction };
    const properties = ["transaction.id", "transaction.status", "transaction.amount_in_cents"];
    const timestamp = 1700000000;
    const validChecksum = signEvent({ data, properties, timestamp });
    const otherChecksum = sha256Hex("otro-checksum-distinto");

    const invalidSignatureRequests = [
      // Sin checksum en header ni en signature.checksum
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: { properties },
        },
      }),
      // Checksum alterado
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: { properties, checksum: otherChecksum },
        },
        headerChecksum: otherChecksum,
      }),
      // Discrepancia entre X-Event-Checksum y signature.checksum
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: { properties, checksum: validChecksum },
        },
        headerChecksum: otherChecksum,
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: { properties, checksum: otherChecksum },
        },
        headerChecksum: validChecksum,
      }),
      // Falta timestamp en raíz y en signature
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          signature: { properties, checksum: validChecksum },
        },
        headerChecksum: validChecksum,
      }),
      // signature.properties vacío
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: [],
            checksum: sha256Hex(`${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
        headerChecksum: sha256Hex(`${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
      }),
      // Ruta inexistente en data
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.inexistente"],
            checksum: sha256Hex(`undefined${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      // Valores no escalares (objeto, array, null)
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.nested.obj"],
            checksum: sha256Hex(`[object Object]${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.nested.arr"],
            checksum: sha256Hex(`1,2${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.nested.nil"],
            checksum: sha256Hex(`null${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      // Prototype pollution (__proto__, constructor, prototype, toString)
      webhookRequest({
        raw: JSON.stringify({
          event: "transaction.updated",
          data: { transaction: baseTransaction },
          timestamp,
          signature: {
            properties: ["__proto__.polluted"],
            checksum: sha256Hex(`yes${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        }).replace('"transaction":', '"__proto__":{"polluted":"yes"},"transaction":'),
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.constructor.name"],
            checksum: sha256Hex(`Object${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["prototype"],
            checksum: sha256Hex(`undefined${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
      webhookRequest({
        body: {
          event: "transaction.updated",
          data,
          timestamp,
          signature: {
            properties: ["transaction.toString"],
            checksum: sha256Hex(`function${timestamp}${TEST_WOMPI_EVENTS_SECRET}`),
          },
        },
      }),
    ];

    for (const req of invalidSignatureRequests) {
      const response = await webhookHandler(req);
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "INVALID_WEBHOOK_SIGNATURE",
          message: "La firma del webhook no es válida.",
        },
      });
    }

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it("RF-07: acepta firmas válidas con signature.properties en distintos órdenes, fuentes de checksum y ubicación de timestamp", async () => {
    const cases: Array<{
      properties: string[];
      timestampLocation: "root" | "signature";
      checksumMode: "both" | "header" | "body" | "both-mixed-case";
    }> = [
      {
        properties: ["transaction.amount_in_cents", "transaction.id", "transaction.status"],
        timestampLocation: "root",
        checksumMode: "both",
      },
      {
        properties: ["transaction.reference", "transaction.currency", "transaction.id"],
        timestampLocation: "signature",
        checksumMode: "header",
      },
      {
        properties: ["transaction.status", "transaction.reference"],
        timestampLocation: "root",
        checksumMode: "body",
      },
      {
        properties: ["transaction.id", "transaction.reference", "transaction.amount_in_cents"],
        timestampLocation: "signature",
        checksumMode: "both-mixed-case",
      },
    ];

    for (const [index, testCase] of cases.entries()) {
      const { order } = await seedOrderWithProduct({
        email: `dyn-${index}@ejemplo.com`,
        slug: `pase-dyn-${index}`,
        amountCents: 990_000,
        paymentReference: `pv_dyn_order_${index}`,
      });

      const response = await webhookHandler(
        buildSignedTransactionWebhook({
          transaction: {
            id: `tx_dyn_${index}`,
            reference: order.paymentReference,
            status: "APPROVED",
            amount_in_cents: 990_000,
            currency: "COP",
          },
          properties: testCase.properties,
          timestamp: 1700000100 + index,
          timestampLocation: testCase.timestampLocation,
          checksumMode: testCase.checksumMode,
        }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ received: true });

      const updated = await db.order.findUnique({ where: { id: order.id } });
      expect(updated?.status).toBe("PAID");
      expect(updated?.wompiTransactionId).toBe(`tx_dyn_${index}`);
    }
  });
});

describe("POST /api/webhooks/wompi — filtrado de eventos y referencias (RF-08)", () => {
  it("RF-08: evento distinto de transaction.updated con firma válida responde 200 { received: true } sin mutar órdenes", async () => {
    const { order } = await seedOrderWithProduct({ paymentReference: "pv_ref_other_event" });
    const data = { nequi_token: { id: "tok_123", status: "APPROVED" } };
    const properties = ["nequi_token.id", "nequi_token.status"];
    const timestamp = 1700000500;
    const checksum = signEvent({ data, properties, timestamp });

    const response = await webhookHandler(
      webhookRequest({
        body: {
          event: "nequi_token.updated",
          data,
          timestamp,
          signature: { properties, checksum },
        },
        headerChecksum: checksum,
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ received: true });

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it("RF-07 y RNF-03: transaction.updated con firma válida pero data.transaction mal formada responde 400 VALIDATION_ERROR sin mutar órdenes", async () => {
    const { order } = await seedOrderWithProduct({ paymentReference: "pv_ref_bad_tx" });
    const timestamp = 1700000600;

    const malformedDataCases: Array<{
      data: Record<string, unknown>;
      properties: string[];
    }> = [
      { data: { meta: { ok: true } }, properties: ["meta.ok"] },
      { data: { transaction: "no-objeto", meta: { ok: true } }, properties: ["meta.ok"] },
      {
        data: { transaction: { reference: order.paymentReference, status: "APPROVED" } },
        properties: ["transaction.reference", "transaction.status"],
      },
      {
        data: { transaction: { id: "tx_sin_ref", status: "APPROVED" } },
        properties: ["transaction.id", "transaction.status"],
      },
      {
        data: { transaction: { id: "tx_sin_status", reference: order.paymentReference } },
        properties: ["transaction.id", "transaction.reference"],
      },
      {
        data: {
          transaction: {
            id: "tx_neg_amount",
            reference: order.paymentReference,
            status: "APPROVED",
            amount_in_cents: -100,
            currency: "COP",
          },
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
      {
        data: {
          transaction: {
            id: "tx_float_amount",
            reference: order.paymentReference,
            status: "APPROVED",
            amount_in_cents: 100.5,
            currency: "COP",
          },
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
    ];

    for (const testCase of malformedDataCases) {
      const checksum = signEvent({
        data: testCase.data,
        properties: testCase.properties,
        timestamp,
      });

      const response = await webhookHandler(
        webhookRequest({
          body: {
            event: "transaction.updated",
            data: testCase.data,
            timestamp,
            signature: { properties: testCase.properties, checksum },
          },
          headerChecksum: checksum,
        }),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Los datos enviados no son válidos.",
        },
      });
    }

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it("RF-08: transaction.updated con reference inexistente responde 200 { received: true } sin mutar datos", async () => {
    const { order } = await seedOrderWithProduct({ paymentReference: "pv_ref_existing" });

    const response = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_unknown_ref",
          reference: "pv_ref_does_not_exist",
          status: "APPROVED",
          amount_in_cents: 2_500_000,
          currency: "COP",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ received: true });

    const allOrders = await db.order.findMany();
    expect(allOrders).toHaveLength(1);
    expect(allOrders[0]?.id).toBe(order.id);
    expect(allOrders[0]?.status).toBe("PENDING");
    expect(allOrders[0]?.wompiTransactionId).toBeNull();
  });
});

describe("POST /api/webhooks/wompi — transiciones de estado, monto/moneda y consulta de órdenes (RF-09, RF-11)", () => {
  it("RF-09 y RF-11: APPROVED con monto y moneda COP válidos pasa a PAID, guarda wompiTransactionId y GET /api/orders[/id] muestra PAID sin campos Wompi", async () => {
    vi.stubEnv("AUTH_SECRET", SECRET_32);

    const { user, order } = await seedOrderWithProduct({
      email: "comprador@ejemplo.com",
      slug: "pase-aprobado",
      amountCents: 3_750_000,
      paymentReference: "pv_ref_approved_ok",
    });
    const admin = await createAccount("admin@ejemplo.com", "ADMIN");
    const userToken = createSessionToken(user.id);
    const adminToken = createSessionToken(admin.id);
    if (!userToken || !adminToken) throw new Error("No se pudo emitir sesión de prueba");

    const webhookRes = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_approved_ok_1",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 3_750_000,
          currency: "COP",
        },
      }),
    );

    expect(webhookRes.status).toBe(200);
    expect(await webhookRes.json()).toStrictEqual({ received: true });

    const persisted = await db.order.findUnique({ where: { id: order.id } });
    expect(persisted?.status).toBe("PAID");
    expect(persisted?.wompiTransactionId).toBe("tx_approved_ok_1");

    // Verificar RF-11 en GET /api/orders y GET /api/orders/[id] para USER y ADMIN
    for (const token of [userToken, adminToken]) {
      const listRes = await listOrdersHandler(
        new NextRequest("http://localhost/api/orders", {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE}=${token}` },
        }),
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { orders: Record<string, unknown>[] };
      expect(listBody.orders).toHaveLength(1);
      expect(listBody.orders[0]?.id).toBe(order.id);
      expect(listBody.orders[0]?.status).toBe("PAID");
      expect(listBody.orders[0]).not.toHaveProperty("paymentReference");
      expect(listBody.orders[0]).not.toHaveProperty("wompiTransactionId");

      const detailRes = await getOrderHandler(
        new NextRequest(`http://localhost/api/orders/${order.id}`, {
          method: "GET",
          headers: { cookie: `${SESSION_COOKIE}=${token}` },
        }),
        { params: Promise.resolve({ id: order.id }) },
      );
      expect(detailRes.status).toBe(200);
      const detailBody = (await detailRes.json()) as { order: Record<string, unknown> };
      expect(detailBody.order.id).toBe(order.id);
      expect(detailBody.order.status).toBe("PAID");
      expect(detailBody.order).not.toHaveProperty("paymentReference");
      expect(detailBody.order).not.toHaveProperty("wompiTransactionId");
    }
  });

  it("RF-09: APPROVED con amount_in_cents distinto de order.amountCents o currency distinta de COP responde 400 VALIDATION_ERROR sin mutar la orden", async () => {
    const { order } = await seedOrderWithProduct({
      amountCents: 2_500_000,
      paymentReference: "pv_ref_mismatch",
    });

    const mismatchTransactions: Array<{
      tx: Record<string, unknown>;
      properties: string[];
    }> = [
      {
        tx: {
          id: "tx_low_amount",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 100,
          currency: "COP",
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
      {
        tx: {
          id: "tx_high_amount",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_500_001,
          currency: "COP",
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
      {
        tx: {
          id: "tx_missing_amount",
          reference: order.paymentReference,
          status: "APPROVED",
          currency: "COP",
        },
        properties: ["transaction.id", "transaction.status", "transaction.currency"],
      },
      {
        tx: {
          id: "tx_usd_currency",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_500_000,
          currency: "USD",
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
      {
        tx: {
          id: "tx_lowercase_cop",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_500_000,
          currency: "cop",
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
      {
        tx: {
          id: "tx_missing_currency",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_500_000,
        },
        properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      },
    ];

    for (const { tx, properties } of mismatchTransactions) {
      const response = await webhookHandler(
        buildSignedTransactionWebhook({ transaction: tx, properties }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Los datos enviados no son válidos.",
        },
      });
    }

    const unchanged = await db.order.findUnique({ where: { id: order.id } });
    expect(unchanged?.status).toBe("PENDING");
    expect(unchanged?.wompiTransactionId).toBeNull();
  });

  it.each(["DECLINED", "VOIDED", "ERROR"] as const)(
    "RF-09: %s sobre orden PENDING responde 200 { received: true }, pasa a CANCELED y guarda wompiTransactionId",
    async (status) => {
      const { order } = await seedOrderWithProduct({
        email: `${status.toLowerCase()}@ejemplo.com`,
        slug: `pase-${status.toLowerCase()}`,
        amountCents: 1_000_000,
        paymentReference: `pv_ref_${status.toLowerCase()}`,
      });

      const response = await webhookHandler(
        buildSignedTransactionWebhook({
          transaction: {
            id: `tx_${status.toLowerCase()}_1`,
            reference: order.paymentReference,
            status,
            amount_in_cents: 1_000_000,
            currency: "COP",
          },
        }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ received: true });

      const updated = await db.order.findUnique({ where: { id: order.id } });
      expect(updated?.status).toBe("CANCELED");
      expect(updated?.wompiTransactionId).toBe(`tx_${status.toLowerCase()}_1`);
    },
  );

  it.each(["PENDING", "EXPIRED", "UNKNOWN_STATUS"] as const)(
    "RF-09: %s sobre orden PENDING responde 200 { received: true } y mantiene la orden PENDING sin mutar",
    async (status) => {
      const { order } = await seedOrderWithProduct({
        email: `${status.toLowerCase()}@ejemplo.com`,
        slug: `pase-${status.toLowerCase()}`,
        amountCents: 1_200_000,
        paymentReference: `pv_ref_${status.toLowerCase()}`,
      });

      const response = await webhookHandler(
        buildSignedTransactionWebhook({
          transaction: {
            id: `tx_${status.toLowerCase()}_1`,
            reference: order.paymentReference,
            status,
            amount_in_cents: 1_200_000,
            currency: "COP",
          },
        }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual({ received: true });

      const unchanged = await db.order.findUnique({ where: { id: order.id } });
      expect(unchanged?.status).toBe("PENDING");
      expect(unchanged?.wompiTransactionId).toBeNull();
    },
  );
});

describe("POST /api/webhooks/wompi — idempotencia y condiciones de carrera (RF-10)", () => {
  it("RF-10: reenvío idéntico sobre orden ya PAID o CANCELED responde 200 { received: true } sin alterar datos ni lanzar 500", async () => {
    const paid = await seedOrderWithProduct({
      email: "paid@ejemplo.com",
      slug: "pase-paid",
      amountCents: 2_000_000,
      status: "PAID",
      paymentReference: "pv_ref_already_paid",
      wompiTransactionId: "tx_already_paid",
    });
    const canceled = await seedOrderWithProduct({
      email: "canceled@ejemplo.com",
      slug: "pase-canceled",
      amountCents: 2_000_000,
      status: "CANCELED",
      paymentReference: "pv_ref_already_canceled",
      wompiTransactionId: "tx_already_canceled",
    });

    const paidRes = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_already_paid",
          reference: paid.order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_000_000,
          currency: "COP",
        },
      }),
    );
    expect(paidRes.status).toBe(200);
    expect(await paidRes.json()).toStrictEqual({ received: true });

    const canceledRes = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_already_canceled",
          reference: canceled.order.paymentReference,
          status: "DECLINED",
          amount_in_cents: 2_000_000,
          currency: "COP",
        },
      }),
    );
    expect(canceledRes.status).toBe(200);
    expect(await canceledRes.json()).toStrictEqual({ received: true });

    const paidAfter = await db.order.findUnique({ where: { id: paid.order.id } });
    expect(paidAfter?.status).toBe("PAID");
    expect(paidAfter?.wompiTransactionId).toBe("tx_already_paid");

    const canceledAfter = await db.order.findUnique({ where: { id: canceled.order.id } });
    expect(canceledAfter?.status).toBe("CANCELED");
    expect(canceledAfter?.wompiTransactionId).toBe("tx_already_canceled");
  });

  it("RF-10: evento tardío contradictorio (DECLINED sobre PAID, APPROVED sobre CANCELED) responde 200 sin revertir estado final", async () => {
    const paid = await seedOrderWithProduct({
      email: "paid-late@ejemplo.com",
      slug: "pase-paid-late",
      amountCents: 2_000_000,
      status: "PAID",
      paymentReference: "pv_ref_paid_late",
      wompiTransactionId: "tx_paid_original",
    });
    const canceled = await seedOrderWithProduct({
      email: "canceled-late@ejemplo.com",
      slug: "pase-canceled-late",
      amountCents: 2_000_000,
      status: "CANCELED",
      paymentReference: "pv_ref_canceled_late",
      wompiTransactionId: "tx_canceled_original",
    });

    const lateDeclined = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_late_declined",
          reference: paid.order.paymentReference,
          status: "DECLINED",
          amount_in_cents: 2_000_000,
          currency: "COP",
        },
      }),
    );
    expect(lateDeclined.status).toBe(200);
    expect(await lateDeclined.json()).toStrictEqual({ received: true });

    const lateApproved = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_late_approved",
          reference: canceled.order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_000_000,
          currency: "COP",
        },
      }),
    );
    expect(lateApproved.status).toBe(200);
    expect(await lateApproved.json()).toStrictEqual({ received: true });

    const paidAfter = await db.order.findUnique({ where: { id: paid.order.id } });
    expect(paidAfter?.status).toBe("PAID");
    expect(paidAfter?.wompiTransactionId).toBe("tx_paid_original");

    const canceledAfter = await db.order.findUnique({ where: { id: canceled.order.id } });
    expect(canceledAfter?.status).toBe("CANCELED");
    expect(canceledAfter?.wompiTransactionId).toBe("tx_canceled_original");
  });

  it("RF-10: wompiTransactionId ya asociado a otra orden distinta (P2002 en updateMany) responde 200 sin mutar la orden destino ni lanzar 500", async () => {
    const first = await seedOrderWithProduct({
      email: "first@ejemplo.com",
      slug: "pase-first",
      amountCents: 1_500_000,
      status: "PAID",
      paymentReference: "pv_ref_first",
      wompiTransactionId: "tx_shared_unique_1",
    });
    const second = await seedOrderWithProduct({
      email: "second@ejemplo.com",
      slug: "pase-second",
      amountCents: 1_500_000,
      status: "PENDING",
      paymentReference: "pv_ref_second",
      wompiTransactionId: null,
    });

    const response = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_shared_unique_1",
          reference: second.order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 1_500_000,
          currency: "COP",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ received: true });

    const firstAfter = await db.order.findUnique({ where: { id: first.order.id } });
    expect(firstAfter?.status).toBe("PAID");
    expect(firstAfter?.wompiTransactionId).toBe("tx_shared_unique_1");

    const secondAfter = await db.order.findUnique({ where: { id: second.order.id } });
    expect(secondAfter?.status).toBe("PENDING");
    expect(secondAfter?.wompiTransactionId).toBeNull();
  });

  it("RF-10: carrera concurrente donde updateMany devuelve count 0 responde 200 { received: true } sin error", async () => {
    const { order } = await seedOrderWithProduct({
      amountCents: 1_800_000,
      paymentReference: "pv_ref_race",
    });

    const updateManySpy = vi.spyOn(db.order, "updateMany").mockResolvedValueOnce({ count: 0 });

    const response = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_race_1",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 1_800_000,
          currency: "COP",
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ received: true });
    expect(updateManySpy).toHaveBeenCalledWith({
      where: { id: order.id, status: "PENDING" },
      data: { status: "PAID", wompiTransactionId: "tx_race_1" },
    });
  });
});

describe("POST /api/webhooks/wompi — errores inesperados y métodos HTTP", () => {
  it("RNF-01: error inesperado de BD en findUnique responde 500 INTERNAL_ERROR sin filtrar secretos ni payload en respuesta o logs", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sensitivePayloadRef = "pv_ref_sensible_find";

    vi.spyOn(db.order, "findUnique").mockRejectedValueOnce(
      new Error(`fallo-find ${TEST_WOMPI_EVENTS_SECRET} ${sensitivePayloadRef}`),
    );

    const response = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_err_find",
          reference: sensitivePayloadRef,
          status: "APPROVED",
          amount_in_cents: 2_500_000,
          currency: "COP",
        },
      }),
    );

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(text).not.toContain(TEST_WOMPI_EVENTS_SECRET);
    expect(text).not.toContain(sensitivePayloadRef);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(TEST_WOMPI_EVENTS_SECRET);
    expect(logged).not.toContain(sensitivePayloadRef);
  });

  it("RNF-01: error inesperado de BD en updateMany (no P2002) responde 500 INTERNAL_ERROR sin filtrar secretos en logs", async () => {
    const { order } = await seedOrderWithProduct({
      amountCents: 2_500_000,
      paymentReference: "pv_ref_err_update",
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.spyOn(db.order, "updateMany").mockRejectedValueOnce(
      Object.assign(new Error(`fallo-update ${TEST_WOMPI_EVENTS_SECRET} ${order.id}`), {
        code: "P2024",
      }),
    );

    const response = await webhookHandler(
      buildSignedTransactionWebhook({
        transaction: {
          id: "tx_err_update",
          reference: order.paymentReference,
          status: "APPROVED",
          amount_in_cents: 2_500_000,
          currency: "COP",
        },
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(TEST_WOMPI_EVENTS_SECRET);
    expect(logged).not.toContain(order.id);
  });

  it("solo expone POST en /api/webhooks/wompi", () => {
    expect("POST" in wompiWebhookRoute).toBe(true);
    expect("GET" in wompiWebhookRoute).toBe(false);
    expect("PUT" in wompiWebhookRoute).toBe(false);
    expect("PATCH" in wompiWebhookRoute).toBe(false);
    expect("DELETE" in wompiWebhookRoute).toBe(false);
  });
});
