import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/logout/route";
import { SECRET_31, SECRET_32 } from "./helpers.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/auth/logout", () => {
  it.each([
    ["válido", SECRET_32],
    ["ausente", undefined],
    ["de 31 caracteres", SECRET_31],
  ])("RF-19 y RF-71: responde 200 y borra la cookie (AUTH_SECRET %s)", async (_case, secret) => {
    vi.stubEnv("AUTH_SECRET", secret);

    const response = await POST();
    const cookie = response.headers.get("set-cookie") ?? "";

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ ok: true });
    expect(cookie).toMatch(/^pv_session=;/);
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
  });
});
