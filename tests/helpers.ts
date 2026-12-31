import { NextRequest } from "next/server";

export const SECRET_32 = "s".repeat(32);
export const SECRET_31 = "s".repeat(31);
export const WEEK_SECONDS = 604800;

export const postRequest = (path: string, body?: unknown, raw?: string): NextRequest =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });

// Unos 6 MB: suficiente para desbordar la pila si la expresión regular llega a evaluarlo.
export const HUGE_EMAIL = `a@${"a.".repeat(3_000_000)}a@`;

// 212 caracteres que pasan a 412 en minúsculas, porque «İ» se convierte en dos.
export const EXPANDING_EMAIL = `${"\u0130".repeat(200)}@example.com`;
