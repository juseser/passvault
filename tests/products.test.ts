import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/products/[id]/route";
import { GET, POST } from "@/app/api/products/route";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { SECRET_31, SECRET_32 } from "./helpers.ts";

const START = new Date("2026-01-01T00:00:00.000Z");
const MISSING_UUID = "00000000-0000-4000-8000-000000000099";

const VALID_PRODUCT = {
  name: "Pase Anual",
  slug: "pase-anual",
  description: "Acceso completo durante un año.",
  priceCents: 4900,
};

const PRODUCT_KEYS = [
  "active",
  "createdAt",
  "description",
  "id",
  "name",
  "priceCents",
  "slug",
  "updatedAt",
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

const getRequest = (token?: string): NextRequest =>
  new NextRequest("http://localhost/api/products", {
    method: "GET",
    headers: token === undefined ? {} : { cookie: `${SESSION_COOKIE}=${token}` },
  });

const jsonRequest = (
  method: "POST" | "PATCH",
  path: string,
  options: { token?: string; body?: unknown; raw?: string } = {},
): NextRequest => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token !== undefined) headers.cookie = `${SESSION_COOKIE}=${options.token}`;
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
};

const patchProduct = (
  id: string,
  options: { token?: string; body?: unknown; raw?: string } = {},
): Promise<Response> =>
  PATCH(jsonRequest("PATCH", `/api/products/${id}`, options), {
    params: Promise.resolve({ id }),
  });

const seedProduct = async (overrides: Partial<typeof VALID_PRODUCT & { active: boolean }> = {}) =>
  db.product.create({
    data: { ...VALID_PRODUCT, ...overrides },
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

describe("GET /api/products", () => {
  it("RF-66: con AUTH_SECRET inválido responde 500 antes que 401 o 403", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");
    vi.stubEnv("AUTH_SECRET", SECRET_31);

    for (const req of [getRequest(), getRequest(token)]) {
      const response = await GET(req);
      expect(response.status).toBe(500);
      expect(await response.json()).toStrictEqual({
        error: {
          code: "SERVER_MISCONFIGURED",
          message: "El servicio no está configurado correctamente.",
        },
      });
    }
  });

  it("RF-22 y RF-34: sin sesión responde 401 y con rol USER responde 403", async () => {
    const { token } = await createAccount("user@ejemplo.com", "USER");

    const unauth = await GET(getRequest());
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toStrictEqual({
      error: { code: "UNAUTHENTICATED", message: "Debes iniciar sesión." },
    });

    const forbidden = await GET(getRequest(token));
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toStrictEqual({
      error: { code: "FORBIDDEN", message: "No tienes permiso para esta operación." },
    });
  });

  it("RF-26 y RF-63: ADMIN obtiene activos e inactivos del más reciente al más antiguo sin deletedAt", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");

    const first = await seedProduct({ name: "Primero", slug: "primero", active: false });
    vi.setSystemTime(new Date(START.getTime() + 1000));
    const second = await seedProduct({ name: "Segundo", slug: "segundo", active: true });
    vi.setSystemTime(new Date(START.getTime() + 2000));
    const third = await seedProduct({ name: "Tercero", slug: "tercero", active: false });

    const response = await GET(getRequest(token));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { products: Record<string, unknown>[] };

    expect(body.products.map((p) => p.id)).toStrictEqual([third.id, second.id, first.id]);
    expect(body.products.map((p) => p.active)).toStrictEqual([false, true, false]);
    for (const product of body.products) {
      expect(Object.keys(product).sort()).toStrictEqual(PRODUCT_KEYS);
      expect(product).not.toHaveProperty("deletedAt");
    }
  });

  it("RF-26: devuelve lista vacía cuando no hay productos", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const response = await GET(getRequest(token));
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ products: [] });
  });

  it("RF-43 y RNF-01: fallo inesperado devuelve 500 INTERNAL_ERROR sin filtrar datos en logs", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.product, "findMany").mockRejectedValueOnce(new Error("detalle interno secreto"));

    const response = await GET(getRequest(token));
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("detalle interno secreto");
  });
});

describe("POST /api/products", () => {
  it("RF-66: respeta precedencia 500 -> 401 -> 403 -> 400 -> 409", async () => {
    const { token: userToken } = await createAccount("user@ejemplo.com", "USER");
    const { token: adminToken } = await createAccount("admin@ejemplo.com", "ADMIN");
    await seedProduct({ slug: "duplicado" });

    // 500 antes que 401 y 400
    vi.stubEnv("AUTH_SECRET", SECRET_31);
    const r500 = await POST(jsonRequest("POST", "/api/products", { body: {} }));
    expect(r500.status).toBe(500);
    expect((await r500.json()).error.code).toBe("SERVER_MISCONFIGURED");

    vi.stubEnv("AUTH_SECRET", SECRET_32);

    // 401 antes que 400
    const r401 = await POST(jsonRequest("POST", "/api/products", { body: {} }));
    expect(r401.status).toBe(401);
    expect((await r401.json()).error.code).toBe("UNAUTHENTICATED");

    // 403 antes que 400
    const r403 = await POST(jsonRequest("POST", "/api/products", { token: userToken, body: {} }));
    expect(r403.status).toBe(403);
    expect((await r403.json()).error.code).toBe("FORBIDDEN");

    // 400 antes que 409
    const r400 = await POST(
      jsonRequest("POST", "/api/products", {
        token: adminToken,
        body: { ...VALID_PRODUCT, slug: "duplicado", priceCents: 0 },
      }),
    );
    expect(r400.status).toBe(400);
    expect((await r400.json()).error.code).toBe("VALIDATION_ERROR");

    // 409 cuando los datos son válidos pero el slug ya existe
    const r409 = await POST(
      jsonRequest("POST", "/api/products", {
        token: adminToken,
        body: { ...VALID_PRODUCT, slug: "duplicado" },
      }),
    );
    expect(r409.status).toBe(409);
    expect(await r409.json()).toStrictEqual({
      error: { code: "SLUG_TAKEN", message: "Ese identificador de producto ya existe." },
    });
  });

  it("RF-27, RF-45, RF-59, RF-60 y RF-63: crea producto con 201, active=false por defecto, recorta name/description e ignora campos extra", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");

    const response = await POST(
      jsonRequest("POST", "/api/products", {
        token,
        body: {
          id: MISSING_UUID,
          deletedAt: "2026-01-01T00:00:00.000Z",
          extra: "ignorado",
          name: "  Pase Pro  ",
          slug: "pase-pro-2026",
          description: "  Incluye soporte prioritario.  ",
          priceCents: 1,
        },
      }),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as { product: Record<string, unknown> };
    expect(Object.keys(body.product).sort()).toStrictEqual(PRODUCT_KEYS);
    expect(body.product).not.toHaveProperty("deletedAt");
    expect(body.product.id).not.toBe(MISSING_UUID);
    expect(body.product.name).toBe("Pase Pro");
    expect(body.product.slug).toBe("pase-pro-2026");
    expect(body.product.description).toBe("Incluye soporte prioritario.");
    expect(body.product.priceCents).toBe(1);
    expect(body.product.active).toBe(false);
  });

  it("RF-27 y RF-32: acepta active=true y valores límite máximos exactos", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");

    const response = await POST(
      jsonRequest("POST", "/api/products", {
        token,
        body: {
          name: `  ${"a".repeat(200)}  `,
          slug: "a".repeat(100),
          description: `  ${"b".repeat(5000)}  `,
          priceCents: 99_999_999,
          active: true,
        },
      }),
    );

    expect(response.status).toBe(201);
    const { product } = (await response.json()) as { product: Record<string, unknown> };
    expect(product.name).toBe("a".repeat(200));
    expect(product.slug).toBe("a".repeat(100));
    expect(product.description).toBe("b".repeat(5000));
    expect(product.priceCents).toBe(99_999_999);
    expect(product.active).toBe(true);
  });

  it.each([
    ["cuerpo array", { body: [] }],
    ["cuerpo texto", { body: "texto" }],
    ["cuerpo null", { body: null }],
    ["JSON mal formado", { raw: "{invalido" }],
    ["name vacío", { body: { ...VALID_PRODUCT, name: "" } }],
    ["name solo espacios", { body: { ...VALID_PRODUCT, name: "   " } }],
    ["name de 201 caracteres", { body: { ...VALID_PRODUCT, name: "a".repeat(201) } }],
    ["name null", { body: { ...VALID_PRODUCT, name: null } }],
    ["description vacía", { body: { ...VALID_PRODUCT, description: "" } }],
    ["description solo espacios", { body: { ...VALID_PRODUCT, description: " \t\n " } }],
    ["description de 5001 caracteres", { body: { ...VALID_PRODUCT, description: "a".repeat(5001) } }],
    ["description null", { body: { ...VALID_PRODUCT, description: null } }],
    ["slug vacío", { body: { ...VALID_PRODUCT, slug: "" } }],
    ["slug de 101 caracteres", { body: { ...VALID_PRODUCT, slug: "a".repeat(101) } }],
    ["slug con mayúsculas", { body: { ...VALID_PRODUCT, slug: "Pase-Anual" } }],
    ["slug con espacios", { body: { ...VALID_PRODUCT, slug: " pase-anual " } }],
    ["slug con guion bajo", { body: { ...VALID_PRODUCT, slug: "pase_anual" } }],
    ["slug con carácter no ASCII", { body: { ...VALID_PRODUCT, slug: "pase-año" } }],
    ["slug null", { body: { ...VALID_PRODUCT, slug: null } }],
    ["priceCents 0", { body: { ...VALID_PRODUCT, priceCents: 0 } }],
    ["priceCents negativo", { body: { ...VALID_PRODUCT, priceCents: -10 } }],
    ["priceCents decimal", { body: { ...VALID_PRODUCT, priceCents: 10.5 } }],
    ["priceCents mayor que 99999999", { body: { ...VALID_PRODUCT, priceCents: 100_000_000 } }],
    ["priceCents texto", { body: { ...VALID_PRODUCT, priceCents: "100" } }],
    ["priceCents null", { body: { ...VALID_PRODUCT, priceCents: null } }],
    ["active null", { body: { ...VALID_PRODUCT, active: null } }],
    ["active texto", { body: { ...VALID_PRODUCT, active: "true" } }],
    ["U+0000 en name (RF-72)", { body: { ...VALID_PRODUCT, name: "Pase\u0000Anual" } }],
    ["U+0000 en description (RF-72)", { body: { ...VALID_PRODUCT, description: "Desc\u0000ripción" } }],
    ["U+0000 en slug (RF-72)", { body: { ...VALID_PRODUCT, slug: "pase\u0000anual" } }],
  ])("RF-31, RF-32, RF-60 y RF-72: rechaza con 400 cuando %s", async (_case, payload) => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");

    const response = await POST(jsonRequest("POST", "/api/products", { token, ...payload }));
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error: { code: "VALIDATION_ERROR", message: "Los datos enviados no son válidos." },
    });
    expect(await db.product.findMany()).toHaveLength(0);
  });

  it("RF-61: ante P2002 concurrente en create responde 409 SLUG_TAKEN", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    vi.spyOn(db.product, "create").mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );

    const response = await POST(jsonRequest("POST", "/api/products", { token, body: VALID_PRODUCT }));
    expect(response.status).toBe(409);
    expect(await response.json()).toStrictEqual({
      error: { code: "SLUG_TAKEN", message: "Ese identificador de producto ya existe." },
    });
  });

  it("RF-43 y RNF-01: fallo inesperado en create responde 500 sin filtrar datos", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.product, "create").mockRejectedValueOnce(new Error("boom secreto"));

    const response = await POST(jsonRequest("POST", "/api/products", { token, body: VALID_PRODUCT }));
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("boom secreto");
  });
});

describe("PATCH /api/products/[id]", () => {
  it("RF-66 y RF-67: respeta precedencia completa 500 -> 401 -> 403 -> 400 -> 404 -> 409", async () => {
    const { token: userToken } = await createAccount("user@ejemplo.com", "USER");
    const { token: adminToken } = await createAccount("admin@ejemplo.com", "ADMIN");
    const first = await seedProduct({ slug: "slug-uno" });
    await seedProduct({ slug: "slug-dos" });

    // 500 antes que 401, 400 y 404
    vi.stubEnv("AUTH_SECRET", SECRET_31);
    const r500 = await patchProduct("no-es-uuid", { body: {} });
    expect(r500.status).toBe(500);
    expect((await r500.json()).error.code).toBe("SERVER_MISCONFIGURED");

    vi.stubEnv("AUTH_SECRET", SECRET_32);

    // 401 antes que 400 y 404
    const r401 = await patchProduct("no-es-uuid", { body: {} });
    expect(r401.status).toBe(401);
    expect((await r401.json()).error.code).toBe("UNAUTHENTICATED");

    // 403 antes que 400 y 404
    const r403 = await patchProduct("no-es-uuid", { token: userToken, body: {} });
    expect(r403.status).toBe(403);
    expect((await r403.json()).error.code).toBe("FORBIDDEN");

    // 400 antes que 404 (id mal formado e id inexistente)
    const r400Malformed = await patchProduct("no-es-uuid", { token: adminToken, body: {} });
    expect(r400Malformed.status).toBe(400);
    expect((await r400Malformed.json()).error.code).toBe("VALIDATION_ERROR");

    const r400Missing = await patchProduct(MISSING_UUID, {
      token: adminToken,
      body: { priceCents: 0 },
    });
    expect(r400Missing.status).toBe(400);
    expect((await r400Missing.json()).error.code).toBe("VALIDATION_ERROR");

    // 404 antes que 409 (producto inexistente con slug duplicado)
    const r404Malformed = await patchProduct("no-es-uuid", {
      token: adminToken,
      body: { slug: "slug-dos" },
    });
    expect(r404Malformed.status).toBe(404);
    expect(await r404Malformed.json()).toStrictEqual({
      error: { code: "PRODUCT_NOT_FOUND", message: "Producto no encontrado." },
    });

    const r404Missing = await patchProduct(MISSING_UUID, {
      token: adminToken,
      body: { slug: "slug-dos" },
    });
    expect(r404Missing.status).toBe(404);
    expect(await r404Missing.json()).toStrictEqual({
      error: { code: "PRODUCT_NOT_FOUND", message: "Producto no encontrado." },
    });

    // 409 cuando el producto existe pero el slug pertenece a otro
    const r409 = await patchProduct(first.id as string, {
      token: adminToken,
      body: { slug: "slug-dos" },
    });
    expect(r409.status).toBe(409);
    expect(await r409.json()).toStrictEqual({
      error: { code: "SLUG_TAKEN", message: "Ese identificador de producto ya existe." },
    });
  });

  it("RF-28, RF-59, RF-60 y RF-63: edita parcialmente solo los campos editables enviados e ignora campos no editables", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct();

    const response = await patchProduct(product.id as string, {
      token,
      body: {
        id: MISSING_UUID,
        deletedAt: "2026-01-01T00:00:00.000Z",
        extra: "ignorado",
        name: "  Pase Renombrado  ",
        priceCents: 9900,
      },
    });

    expect(response.status).toBe(200);
    const { product: updated } = (await response.json()) as { product: Record<string, unknown> };
    expect(Object.keys(updated).sort()).toStrictEqual(PRODUCT_KEYS);
    expect(updated).not.toHaveProperty("deletedAt");
    expect(updated.id).toBe(product.id);
    expect(updated.name).toBe("Pase Renombrado");
    expect(updated.priceCents).toBe(9900);
    expect(updated.slug).toBe(VALID_PRODUCT.slug);
    expect(updated.description).toBe(VALID_PRODUCT.description);
    expect(updated.active).toBe(false);
  });

  it("RF-28: permite enviar el propio slug del producto sin error 409", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct({ slug: "mismo-slug" });

    const response = await patchProduct(product.id as string, {
      token,
      body: { slug: "mismo-slug" },
    });
    expect(response.status).toBe(200);
    const { product: updated } = (await response.json()) as { product: Record<string, unknown> };
    expect(updated.slug).toBe("mismo-slug");
  });

  it("RF-29 y RF-30: activar ya activo y desactivar ya inactivo devuelven 200 sin borrar el producto", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct({ active: false });
    const id = product.id as string;

    // Desactivar ya inactivo
    const rInactive = await patchProduct(id, { token, body: { active: false } });
    expect(rInactive.status).toBe(200);
    expect((await rInactive.json()).product.active).toBe(false);

    // Activar
    const rActive1 = await patchProduct(id, { token, body: { active: true } });
    expect(rActive1.status).toBe(200);
    expect((await rActive1.json()).product.active).toBe(true);

    // Activar ya activo
    const rActive2 = await patchProduct(id, { token, body: { active: true } });
    expect(rActive2.status).toBe(200);
    expect((await rActive2.json()).product.active).toBe(true);

    // Desactivar de nuevo sin borrar
    const rDeactivate = await patchProduct(id, { token, body: { active: false } });
    expect(rDeactivate.status).toBe(200);
    expect((await rDeactivate.json()).product.active).toBe(false);

    const remaining = await db.product.findUnique({ where: { id } });
    expect(remaining).not.toBeNull();
    expect(remaining?.deletedAt).toBeNull();
  });

  it.each([
    ["objeto vacío", { body: {} }],
    ["solo campos no editables y desconocidos", { body: { id: MISSING_UUID, deletedAt: null, extra: 1 } }],
    ["cuerpo array", { body: [] }],
    ["JSON mal formado", { raw: "{mal" }],
    ["name vacío", { body: { name: "   " } }],
    ["name de 201 caracteres", { body: { name: "a".repeat(201) } }],
    ["description vacía", { body: { description: "  " } }],
    ["description de 5001 caracteres", { body: { description: "a".repeat(5001) } }],
    ["slug inválido", { body: { slug: "Mayusculas" } }],
    ["slug de 101 caracteres", { body: { slug: "a".repeat(101) } }],
    ["priceCents 0", { body: { priceCents: 0 } }],
    ["priceCents mayor que 99999999", { body: { priceCents: 100_000_000 } }],
    ["active null", { body: { active: null } }],
    ["U+0000 en name (RF-72)", { body: { name: "Nombre\u0000" } }],
    ["U+0000 en description (RF-72)", { body: { description: "Desc\u0000" } }],
    ["U+0000 en slug (RF-72)", { body: { slug: "slug\u0000uno" } }],
  ])("RF-31, RF-32, RF-58, RF-59 y RF-72: rechaza PATCH con 400 sin modificar cuando %s", async (_case, payload) => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct();
    const id = product.id as string;

    const response = await patchProduct(id, { token, ...payload });
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error: { code: "VALIDATION_ERROR", message: "Los datos enviados no son válidos." },
    });

    const unchanged = await db.product.findUnique({ where: { id } });
    expect(unchanged?.name).toBe(VALID_PRODUCT.name);
    expect(unchanged?.slug).toBe(VALID_PRODUCT.slug);
    expect(unchanged?.description).toBe(VALID_PRODUCT.description);
    expect(unchanged?.priceCents).toBe(VALID_PRODUCT.priceCents);
    expect(unchanged?.active).toBe(false);
  });

  it("RF-61: ante P2002 concurrente en update responde 409 SLUG_TAKEN", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct();
    vi.spyOn(db.product, "update").mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );

    const response = await patchProduct(product.id as string, {
      token,
      body: { slug: "nuevo-slug" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toStrictEqual({
      error: { code: "SLUG_TAKEN", message: "Ese identificador de producto ya existe." },
    });
  });

  it("RF-43 y RNF-01: fallo inesperado en update responde 500 sin filtrar datos", async () => {
    const { token } = await createAccount("admin@ejemplo.com", "ADMIN");
    const product = await seedProduct();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.product, "update").mockRejectedValueOnce(new Error("error secreto db"));

    const response = await patchProduct(product.id as string, {
      token,
      body: { name: "Nuevo" },
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: { code: "INTERNAL_ERROR", message: "Se ha producido un error inesperado." },
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("error secreto db");
  });
});
