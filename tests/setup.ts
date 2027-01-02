import { Socket } from "node:net";
import { beforeEach, vi } from "vitest";
import { resetDb } from "./fakes/db.ts";

vi.mock("../src/lib/db.ts", () => import("./fakes/db.ts"));

const blockNetwork = (): never => {
  throw new Error("Red bloqueada en las pruebas");
};

Socket.prototype.connect = blockNetwork;
globalThis.fetch = async () => blockNetwork();

delete process.env.DATABASE_URL;
delete process.env.AUTH_SECRET;
delete process.env.WOMPI_PUBLIC_KEY;
delete process.env.WOMPI_INTEGRITY_SECRET;
delete process.env.WOMPI_EVENTS_SECRET;
delete process.env.WOMPI_PRIVATE_KEY;

beforeEach(resetDb);
