import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { errorResponse } from "@/lib/http-errors";
import {
  checkoutSchema,
  wompiTransactionSchema,
  wompiWebhookEnvelopeSchema,
} from "@/lib/validation";
import {
  WOMPI_CHECKOUT_BASE_URL,
  WOMPI_CURRENCY,
  buildWompiCheckout,
  buildWompiCheckoutUrl,
  computeCheckoutIntegritySignature,
  generatePaymentReference,
  getWompiCheckoutConfig,
  getWompiEventsSecret,
  verifyWompiWebhookSignature,
} from "@/lib/wompi";

const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");

const restoreWompiEnv = (): void => {
  delete process.env.WOMPI_PUBLIC_KEY;
  delete process.env.WOMPI_INTEGRITY_SECRET;
  delete process.env.WOMPI_EVENTS_SECRET;
};

afterEach(restoreWompiEnv);

describe("configuración de Wompi por petición (RF-06)", () => {
  it("devuelve null cuando faltan las variables de checkout o están vacías/en blanco", () => {
    expect(getWompiCheckoutConfig()).toBeNull();

    process.env.WOMPI_PUBLIC_KEY = "pub_test_123";
    expect(getWompiCheckoutConfig()).toBeNull();

    process.env.WOMPI_INTEGRITY_SECRET = "   ";
    expect(getWompiCheckoutConfig()).toBeNull();

    process.env.WOMPI_PUBLIC_KEY = "   ";
    process.env.WOMPI_INTEGRITY_SECRET = "test_integrity_secret";
    expect(getWompiCheckoutConfig()).toBeNull();
  });

  it("lee dinámicamente WOMPI_PUBLIC_KEY y WOMPI_INTEGRITY_SECRET sin cachear y recortando espacios", () => {
    process.env.WOMPI_PUBLIC_KEY = "  pub_test_alpha  ";
    process.env.WOMPI_INTEGRITY_SECRET = "  integrity_alpha  ";
    expect(getWompiCheckoutConfig()).toEqual({
      publicKey: "pub_test_alpha",
      integritySecret: "integrity_alpha",
    });

    process.env.WOMPI_PUBLIC_KEY = "pub_test_beta";
    process.env.WOMPI_INTEGRITY_SECRET = "integrity_beta";
    expect(getWompiCheckoutConfig()).toEqual({
      publicKey: "pub_test_beta",
      integritySecret: "integrity_beta",
    });

    delete process.env.WOMPI_INTEGRITY_SECRET;
    expect(getWompiCheckoutConfig()).toBeNull();
  });

  it("lee WOMPI_EVENTS_SECRET por petición y devuelve null si falta o está en blanco", () => {
    expect(getWompiEventsSecret()).toBeNull();

    process.env.WOMPI_EVENTS_SECRET = "";
    expect(getWompiEventsSecret()).toBeNull();

    process.env.WOMPI_EVENTS_SECRET = "   \t\n ";
    expect(getWompiEventsSecret()).toBeNull();

    process.env.WOMPI_EVENTS_SECRET = "  events_secret_1  ";
    expect(getWompiEventsSecret()).toBe("events_secret_1");

    process.env.WOMPI_EVENTS_SECRET = "events_secret_2";
    expect(getWompiEventsSecret()).toBe("events_secret_2");
  });
});

describe("referencia de pago, firma de integridad y URL Web Checkout (RF-05, RNF-01)", () => {
  it("genera referencias de pago únicas con prefijo pv_", () => {
    const references = new Set(Array.from({ length: 50 }, () => generatePaymentReference()));
    expect(references.size).toBe(50);
    for (const ref of references) {
      expect(ref).toMatch(/^pv_[0-9a-f]{32}$/);
    }
  });

  it("calcula la firma SHA-256 concatenando reference + amountInCents + COP + WOMPI_INTEGRITY_SECRET", () => {
    const reference = "pv_0123456789abcdef0123456789abcdef";
    const amountInCents = 2_500_000;
    const integritySecret = "test_integrity_super_secret_value";

    const expected = sha256Hex(`${reference}${amountInCents}COP${integritySecret}`);
    const actual = computeCheckoutIntegritySignature(reference, amountInCents, integritySecret);

    expect(actual).toBe(expected);
    expect(actual).toMatch(/^[0-9a-f]{64}$/);
  });

  it("construye la URL de Web Checkout en https://checkout.wompi.co/p/ sin exponer el secreto de integridad", () => {
    const reference = "pv_abcdef0123456789abcdef0123456789";
    const amountInCents = 150_000;
    const publicKey = "pub_test_public_key_999";
    const integritySecret = "test_integrity_private_never_expose";

    const checkout = buildWompiCheckout({
      reference,
      amountInCents,
      config: { publicKey, integritySecret },
    });

    const expectedSignature = sha256Hex(`${reference}${amountInCents}COP${integritySecret}`);
    expect(checkout.publicKey).toBe(publicKey);
    expect(checkout.currency).toBe(WOMPI_CURRENCY);
    expect(checkout.currency).toBe("COP");
    expect(checkout.amountInCents).toBe(amountInCents);
    expect(checkout.reference).toBe(reference);
    expect(checkout.signatureIntegrity).toBe(expectedSignature);

    const parsedUrl = new URL(checkout.url);
    expect(`${parsedUrl.origin}${parsedUrl.pathname}`).toBe(WOMPI_CHECKOUT_BASE_URL);
    expect(parsedUrl.searchParams.get("public-key")).toBe(publicKey);
    expect(parsedUrl.searchParams.get("currency")).toBe("COP");
    expect(parsedUrl.searchParams.get("amount-in-cents")).toBe(String(amountInCents));
    expect(parsedUrl.searchParams.get("reference")).toBe(reference);
    expect(parsedUrl.searchParams.get("signature:integrity")).toBe(expectedSignature);
    expect(checkout.url).toContain("signature%3Aintegrity=");

    expect(checkout.url).not.toContain(integritySecret);
    expect(JSON.stringify(checkout)).not.toContain(integritySecret);

    const directUrl = buildWompiCheckoutUrl({
      publicKey,
      amountInCents,
      reference,
      signatureIntegrity: expectedSignature,
    });
    expect(directUrl).toBe(checkout.url);
  });
});

describe("verificación dinámica de checksum de webhooks de Wompi (RF-07, RNF-02)", () => {
  const eventsSecret = "test_events_secret_wompi_2027";
  const baseData = {
    transaction: {
      id: "12345-1700000000-99999",
      status: "APPROVED",
      amount_in_cents: 2_500_000,
      reference: "pv_0123456789abcdef0123456789abcdef",
      currency: "COP",
      is_test: false,
      zero_fee: 0,
      empty_note: "",
      nested: { code: "OK" },
      metadata: { source: "web" },
      tags: ["digital", "vip"],
      nullable_field: null,
    },
  };

  it("acepta checksum válido leyendo signature.properties dinámicamente en distintos órdenes", () => {
    const timestamp = 1700000000;

    const orderA = ["transaction.id", "transaction.status", "transaction.amount_in_cents"];
    const checksumA = sha256Hex(
      `${baseData.transaction.id}${baseData.transaction.status}${baseData.transaction.amount_in_cents}${timestamp}${eventsSecret}`,
    );
    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties: orderA, checksum: checksumA },
        },
        headerChecksum: checksumA,
        eventsSecret,
      }),
    ).toBe(true);

    const orderB = [
      "transaction.amount_in_cents",
      "transaction.reference",
      "transaction.nested.code",
      "transaction.is_test",
      "transaction.zero_fee",
      "transaction.empty_note",
    ];
    const checksumB = sha256Hex(
      `${baseData.transaction.amount_in_cents}${baseData.transaction.reference}OKfalse0${timestamp}${eventsSecret}`,
    );
    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties: orderB, checksum: checksumB },
        },
        headerChecksum: checksumB,
        eventsSecret,
      }),
    ).toBe(true);
  });

  it("acepta timestamp en payload.timestamp o en signature.timestamp y rechaza si falta en ambos", () => {
    const properties = ["transaction.id", "transaction.status"];
    const timestamp = "1700000123";
    const checksum = sha256Hex(
      `${baseData.transaction.id}${baseData.transaction.status}${timestamp}${eventsSecret}`,
    );

    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          signature: { properties, checksum, timestamp },
        },
        eventsSecret,
      }),
    ).toBe(true);

    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties, checksum },
        },
        eventsSecret,
      }),
    ).toBe(true);

    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          signature: { properties, checksum },
        },
        eventsSecret,
      }),
    ).toBe(false);

    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp: Number.NaN,
          signature: { properties, checksum },
        },
        eventsSecret,
      }),
    ).toBe(false);
  });

  it("valida coincidencia y discrepancia entre X-Event-Checksum y signature.checksum y soporta mayúsculas/minúsculas", () => {
    const properties = ["transaction.id", "transaction.status"];
    const timestamp = 1700000456;
    const checksum = sha256Hex(
      `${baseData.transaction.id}${baseData.transaction.status}${timestamp}${eventsSecret}`,
    );
    const otherChecksum = sha256Hex("otro-checksum-distinto");

    // Solo header válido (en mayúsculas)
    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties } },
        headerChecksum: checksum.toUpperCase(),
        eventsSecret,
      }),
    ).toBe(true);

    // Solo cuerpo válido
    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties, checksum } },
        headerChecksum: null,
        eventsSecret,
      }),
    ).toBe(true);

    // Ambos presentes con distinto caso pero mismo valor
    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties, checksum: checksum.toLowerCase() },
        },
        headerChecksum: checksum.toUpperCase(),
        eventsSecret,
      }),
    ).toBe(true);

    // Ambos ausentes
    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties } },
        headerChecksum: null,
        eventsSecret,
      }),
    ).toBe(false);

    // Discrepancia entre header y cuerpo (aunque uno sea el correcto)
    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties, checksum } },
        headerChecksum: otherChecksum,
        eventsSecret,
      }),
    ).toBe(false);

    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties, checksum: otherChecksum },
        },
        headerChecksum: checksum,
        eventsSecret,
      }),
    ).toBe(false);
  });

  it("rechaza formatos hex inválidos, longitudes distintas, secretos vacíos y checksums alterados sin lanzar errores", () => {
    const properties = ["transaction.id"];
    const timestamp = 1700000789;
    const valid = sha256Hex(`${baseData.transaction.id}${timestamp}${eventsSecret}`);
    const flipped = `${valid[0] === "a" ? "b" : "a"}${valid.slice(1)}`;

    for (const badChecksum of [
      flipped,
      valid.slice(0, 63),
      `${valid}0`,
      "g".repeat(64),
      "",
      "   ",
    ]) {
      expect(
        verifyWompiWebhookSignature({
          payload: { data: baseData, timestamp, signature: { properties, checksum: badChecksum } },
          eventsSecret,
        }),
      ).toBe(false);
    }

    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties, checksum: valid } },
        eventsSecret: "   ",
      }),
    ).toBe(false);

    expect(
      verifyWompiWebhookSignature({
        payload: { data: baseData, timestamp, signature: { properties, checksum: valid } },
        eventsSecret: "secreto-equivocado",
      }),
    ).toBe(false);

    const wompiSource = readFileSync("src/lib/wompi.ts", "utf8");
    expect(wompiSource).toContain("timingSafeEqual");
  });

  it("rechaza signature.properties vacío, rutas inexistentes y valores no escalares (objeto, array, null, NaN)", () => {
    const timestamp = 1700000999;

    // properties vacío
    const emptyChecksum = sha256Hex(`${timestamp}${eventsSecret}`);
    expect(
      verifyWompiWebhookSignature({
        payload: {
          data: baseData,
          timestamp,
          signature: { properties: [], checksum: emptyChecksum },
        },
        eventsSecret,
      }),
    ).toBe(false);

    // Rutas inválidas o inexistentes
    for (const badPath of [
      "transaction.does_not_exist",
      "missing.id",
      "",
      ".transaction.id",
      "transaction..id",
      "transaction.id.",
      "transaction.tags.0",
    ]) {
      const checksum = sha256Hex(`undefined${timestamp}${eventsSecret}`);
      expect(
        verifyWompiWebhookSignature({
          payload: {
            data: baseData,
            timestamp,
            signature: { properties: [badPath], checksum },
          },
          eventsSecret,
        }),
      ).toBe(false);
    }

    // Valores no escalares: objeto, array, null, undefined, NaN, Infinity
    const nonScalarData: Record<string, unknown> = {
      obj: { a: 1 },
      arr: ["x"],
      nil: null,
      undef: undefined,
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
    };

    for (const key of Object.keys(nonScalarData)) {
      const value = nonScalarData[key];
      const checksum = sha256Hex(`${String(value)}${timestamp}${eventsSecret}`);
      expect(
        verifyWompiWebhookSignature({
          payload: {
            data: nonScalarData,
            timestamp,
            signature: { properties: [key], checksum },
          },
          eventsSecret,
        }),
      ).toBe(false);
    }
  });

  it("bloquea intentos de prototype pollution (__proto__, constructor, prototype, toString)", () => {
    const timestamp = 1700001111;
    const ownProtoData = JSON.parse('{"__proto__":{"polluted":"yes"},"transaction":{"id":"tx_1"}}') as Record<
      string,
      unknown
    >;

    const prototypePaths = [
      "__proto__",
      "__proto__.polluted",
      "__proto__.toString",
      "constructor",
      "constructor.name",
      "prototype",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "transaction.constructor",
      "transaction.toString",
      "transaction.__proto__",
    ];

    for (const path of prototypePaths) {
      const checksum = sha256Hex(`yes${timestamp}${eventsSecret}`);
      expect(
        verifyWompiWebhookSignature({
          payload: {
            data: ownProtoData,
            timestamp,
            signature: { properties: [path], checksum },
          },
          eventsSecret,
        }),
      ).toBe(false);
    }
  });
});

describe("esquemas Zod y errores de pagos Wompi (RF-04, RF-07, RNF-03)", () => {
  it("checkoutSchema acepta UUID válido, ignora campos extra y rechaza productId inválido", () => {
    const validId = "550e8400-e29b-41d4-a716-446655440000";
    const parsed = checkoutSchema.safeParse({
      productId: validId,
      amountCents: 1,
      priceCents: 1,
      currency: "USD",
      userId: "otro-usuario",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ productId: validId });
    }

    expect(checkoutSchema.safeParse({}).success).toBe(false);
    expect(checkoutSchema.safeParse({ productId: "no-es-uuid" }).success).toBe(false);
    expect(checkoutSchema.safeParse({ productId: 123 }).success).toBe(false);
    expect(checkoutSchema.safeParse({ productId: `${validId}extra` }).success).toBe(false);
  });

  it("wompiWebhookEnvelopeSchema valida la estructura base del webhook", () => {
    const valid = wompiWebhookEnvelopeSchema.safeParse({
      event: "transaction.updated",
      data: { transaction: { id: "tx_1" } },
      timestamp: 1700000000,
      signature: {
        properties: ["transaction.id"],
        checksum: "a".repeat(64),
      },
    });
    expect(valid.success).toBe(true);

    // properties vacío pasa la envoltura para que la verificación de firma responda INVALID_WEBHOOK_SIGNATURE
    const emptyProps = wompiWebhookEnvelopeSchema.safeParse({
      event: "transaction.updated",
      data: {},
      signature: {
        properties: [],
        timestamp: "1700000000",
      },
    });
    expect(emptyProps.success).toBe(true);

    expect(
      wompiWebhookEnvelopeSchema.safeParse({
        event: "",
        data: {},
        signature: { properties: ["transaction.id"] },
      }).success,
    ).toBe(false);

    expect(
      wompiWebhookEnvelopeSchema.safeParse({
        event: "transaction.updated",
        data: "no-objeto",
        signature: { properties: ["transaction.id"] },
      }).success,
    ).toBe(false);

    expect(
      wompiWebhookEnvelopeSchema.safeParse({
        event: "transaction.updated",
        data: {},
        timestamp: Number.POSITIVE_INFINITY,
        signature: { properties: ["transaction.id"] },
      }).success,
    ).toBe(false);

    expect(
      wompiWebhookEnvelopeSchema.safeParse({
        event: "transaction.updated",
        data: {},
        signature: { properties: [""] },
      }).success,
    ).toBe(false);
  });

  it("wompiTransactionSchema valida data.transaction con campos obligatorios y opcionales", () => {
    expect(
      wompiTransactionSchema.safeParse({
        id: "tx_123",
        reference: "pv_abc",
        status: "APPROVED",
        amount_in_cents: 2500000,
        currency: "COP",
      }).success,
    ).toBe(true);

    expect(
      wompiTransactionSchema.safeParse({
        id: "tx_123",
        reference: "pv_abc",
        status: "DECLINED",
      }).success,
    ).toBe(true);

    expect(
      wompiTransactionSchema.safeParse({
        id: "",
        reference: "pv_abc",
        status: "APPROVED",
      }).success,
    ).toBe(false);

    expect(
      wompiTransactionSchema.safeParse({
        id: "tx_123",
        reference: "pv_abc",
        status: "APPROVED",
        amount_in_cents: -1,
      }).success,
    ).toBe(false);

    expect(
      wompiTransactionSchema.safeParse({
        id: "tx_123",
        reference: "pv_abc",
        status: "APPROVED",
        amount_in_cents: 12.5,
      }).success,
    ).toBe(false);
  });

  it("errorResponse('INVALID_WEBHOOK_SIGNATURE') devuelve 400 con mensaje en español", async () => {
    const response = errorResponse("INVALID_WEBHOOK_SIGNATURE");
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "INVALID_WEBHOOK_SIGNATURE",
        message: "La firma del webhook no es válida.",
      },
    });
  });
});
