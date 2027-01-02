// Doble en memoria de `src/lib/db`. Cubre solo las operaciones que usa la aplicación y
// no demuestra las restricciones de la base real.
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Select = { [field: string]: boolean | { select: Select } };
type OrderBy = Record<string, "asc" | "desc">;

interface Table {
  rows: Row[];
  defaults: Row;
  unique: string[];
  relations: Record<string, { table: () => Table; key: string }>;
}

const createTable = (
  defaults: Row,
  unique: string[],
  relations: Table["relations"] = {},
): Table => ({ rows: [], defaults, unique: ["id", ...unique], relations });

const users = createTable({ role: "USER" }, ["email"]);
const products = createTable({ active: false, deletedAt: null }, ["slug"]);
const orders = createTable(
  { status: "PENDING", paymentReference: null, wompiTransactionId: null },
  ["paymentReference", "wompiTransactionId"],
  {
    user: { table: () => users, key: "userId" },
    product: { table: () => products, key: "productId" },
  },
);

const dbError = (code: string): Error => Object.assign(new Error(code), { code });

const defined = (data: Row): Row =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));

const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(defined(where)).every(([field, value]) => row[field] === value);

const project = (table: Table, row: Row, select?: Select): Row => {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.entries(select)
      .filter(([, wanted]) => wanted)
      .map(([field, wanted]) => {
        const relation = table.relations[field];
        if (!relation || typeof wanted !== "object") return [field, row[field]];
        const target = relation.table();
        const related = target.rows.find((item) => item.id === row[relation.key]);
        return [field, related ? project(target, related, wanted.select) : null];
      }),
  );
};

const assertUnique = (table: Table, candidate: Row, current?: Row, rows = table.rows): void => {
  const repeated = table.unique.some(
    (field) =>
      candidate[field] !== null &&
      candidate[field] !== undefined &&
      rows.some((row) => row !== current && row[field] === candidate[field]),
  );
  if (repeated) throw dbError("P2002");
};

const delegate = (table: Table) => ({
  create: async ({ data, select }: { data: Row; select?: Select }) => {
    const now = new Date();
    const row: Row = {
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...table.defaults,
      ...defined(data),
    };
    assertUnique(table, row);
    table.rows.push(row);
    return project(table, row, select);
  },
  findUnique: async ({ where, select }: { where: Row; select?: Select }) => {
    const row = table.rows.find((item) => matches(item, where));
    return row ? project(table, row, select) : null;
  },
  findFirst: async ({ where, select }: { where?: Row; select?: Select } = {}) => {
    const row = table.rows.find((item) => matches(item, where));
    return row ? project(table, row, select) : null;
  },
  findMany: async ({
    where,
    orderBy,
    select,
  }: { where?: Row; orderBy?: OrderBy; select?: Select } = {}) => {
    const found = table.rows.filter((row) => matches(row, where));
    const [field, direction] = Object.entries(orderBy ?? {})[0] ?? [];
    if (field) {
      const sign = direction === "desc" ? -1 : 1;
      found.sort((a, b) => sign * (Number(a[field]) - Number(b[field])));
    }
    return found.map((row) => project(table, row, select));
  },
  update: async ({ where, data, select }: { where: Row; data: Row; select?: Select }) => {
    const row = table.rows.find((item) => matches(item, where));
    if (!row) throw dbError("P2025");
    const next: Row = { ...row, updatedAt: new Date(), ...defined(data) };
    assertUnique(table, next, row);
    Object.assign(row, next);
    return project(table, row, select);
  },
  updateMany: async ({ where, data }: { where?: Row; data: Row }) => {
    const targets = table.rows.filter((row) => matches(row, where));
    if (targets.length === 0) return { count: 0 };
    const now = new Date();
    const updates = defined(data);
    const staged = targets.map((row) => ({
      row,
      next: { ...row, updatedAt: now, ...updates },
    }));
    const targetSet = new Set(targets);
    const projected = [
      ...table.rows.filter((row) => !targetSet.has(row)),
      ...staged.map((item) => item.next),
    ];
    for (const { next } of staged) {
      assertUnique(table, next, next, projected);
    }
    for (const { row, next } of staged) {
      Object.assign(row, next);
    }
    return { count: staged.length };
  },
});

export const db = {
  user: delegate(users),
  product: delegate(products),
  order: delegate(orders),
};

export const resetDb = (): void => {
  for (const table of [users, products, orders]) table.rows.length = 0;
};
