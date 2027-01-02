import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const schema = readFileSync("prisma/schema.prisma", "utf8").replace(/[ \t]+/g, " ");

const readMigrationSql = (): string => {
  const root = "prisma/migrations";
  if (!existsSync(root)) return "";
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readFileSync(join(root, entry.name, "migration.sql"), "utf8"))
    .join("\n");
};

const block = (kind: "model" | "enum", name: string): string =>
  schema.match(new RegExp(`^${kind} ${name} \\{([\\s\\S]*?)^\\}`, "m"))?.[1] ?? "";

describe("esquema Prisma", () => {
  it("RF-01: el usuario tiene exactamente un rol, USER o ADMIN", () => {
    expect(block("enum", "Role").trim().split(/\s+/)).toEqual(["USER", "ADMIN"]);
    expect(block("model", "User")).toMatch(/^ ?role Role @default\(USER\)/m);
  });

  it("RF-02 y RF-03: la orden exige usuario y producto, sin borrado en cascada", () => {
    const order = block("model", "Order");
    expect(order).toMatch(/^ ?userId String @db\.Uuid$/m);
    expect(order).toMatch(/^ ?productId String @db\.Uuid$/m);
    expect(order).toMatch(/user User @relation\(fields: \[userId\], references: \[id\], onDelete: Restrict\)/);
    expect(order).toMatch(/product Product @relation\(fields: \[productId\], references: \[id\], onDelete: Restrict\)/);
  });

  it("RF-01 (Spec 002): los identificadores de Wompi son opcionales y únicos y no quedan campos de Stripe", () => {
    const order = block("model", "Order");
    expect(order).toMatch(/^ ?paymentReference String\? @unique$/m);
    expect(order).toMatch(/^ ?wompiTransactionId String\? @unique$/m);
    expect(schema).not.toMatch(/stripe/i);
  });

  it("RNF-04 (Spec 002): package.json no incluye dependencia de stripe", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.stripe).toBeUndefined();
    expect(pkg.devDependencies?.stripe).toBeUndefined();
  });

  it("declara correo y slug únicos, valores por defecto e índices de órdenes", () => {
    expect(block("model", "User")).toMatch(/^ ?email String @unique$/m);
    expect(block("model", "Product")).toMatch(/^ ?slug String @unique$/m);
    expect(block("model", "Product")).toMatch(/^ ?active Boolean @default\(false\)$/m);
    expect(block("model", "Product")).toMatch(/^ ?deletedAt DateTime\?$/m);
    const order = block("model", "Order");
    expect(order).toMatch(/status OrderStatus @default\(PENDING\)/);
    expect(order).toContain("@@index([userId, createdAt])");
    expect(order).toContain("@@index([createdAt])");
    expect(order).toContain("@@index([productId])");
  });
});

describe("migración generada", () => {
  const sql = readMigrationSql();

  it("RF-01: crea el enum Role y la columna no nula", () => {
    expect(sql).toContain(`CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN')`);
    expect(sql).toContain(`"role" "Role" NOT NULL DEFAULT 'USER'`);
  });

  it("RF-02 y RF-03: columnas obligatorias con claves foráneas restrictivas", () => {
    expect(sql).toContain(`"userId" UUID NOT NULL`);
    expect(sql).toContain(`"productId" UUID NOT NULL`);
    expect(sql).toContain(`FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT`);
    expect(sql).toContain(`FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT`);
  });

  it.each([
    ["User", "email"],
    ["Product", "slug"],
    ["Order", "paymentReference"],
    ["Order", "wompiTransactionId"],
  ])("crea el índice único de %s.%s", (table, column) => {
    expect(sql).toContain(`CREATE UNIQUE INDEX "${table}_${column}_key" ON "${table}"("${column}")`);
  });
});
