import type { NextRequest } from "next/server";
import type { Role } from "../../generated/prisma/client.ts";
import { db } from "../db.ts";
import { errorResponse, unexpectedError } from "../http-errors.ts";
import { getAuthSecret, SESSION_COOKIE, verifySessionToken } from "./session.ts";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
}

export type AuthResult =
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; response: Response };

export const requireAuth = async (
  request: NextRequest,
  requiredRole?: Role,
): Promise<AuthResult> => {
  // Leer la cookie fuera de `try` marca las rutas GET como dinámicas en Next 16 (cacheComponents)
  // sin capturar la interrupción que usa el framework durante el prerenderizado.
  const token = request.cookies.get(SESSION_COOKIE)?.value;

  if (!getAuthSecret()) {
    return { ok: false, response: errorResponse("SERVER_MISCONFIGURED") };
  }

  const session = verifySessionToken(token);
  if (!session) {
    return { ok: false, response: errorResponse("UNAUTHENTICATED") };
  }

  try {
    const user = await db.user.findUnique({
      where: { id: session.sub },
      select: { id: true, email: true, role: true },
    });

    if (!user) {
      return { ok: false, response: errorResponse("UNAUTHENTICATED") };
    }

    if (requiredRole && user.role !== requiredRole) {
      return { ok: false, response: errorResponse("FORBIDDEN") };
    }

    return { ok: true, user };
  } catch (error) {
    return { ok: false, response: unexpectedError(error) };
  }
};

export const requireAdmin = (request: NextRequest): Promise<AuthResult> =>
  requireAuth(request, "ADMIN");
