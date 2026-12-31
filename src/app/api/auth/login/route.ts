import { NextResponse } from "next/server";
import {
  createSessionToken,
  getAuthSecret,
  SESSION_COOKIE,
  SESSION_SECONDS,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { authenticateUser } from "@/lib/users";
import { loginSchema, parseBody } from "@/lib/validation";

export const POST = async (request: Request): Promise<Response> => {
  // El secreto se comprueba antes que cualquier otra cosa.
  if (!getAuthSecret()) return errorResponse("SERVER_MISCONFIGURED");

  try {
    const body = await parseBody(request, loginSchema);
    if (!body) return errorResponse("VALIDATION_ERROR");

    const user = await authenticateUser(body.email, body.password);
    if (!user) return errorResponse("INVALID_CREDENTIALS");

    const token = createSessionToken(user.id);
    if (!token) return errorResponse("SERVER_MISCONFIGURED");

    const response = NextResponse.json({ user });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(SESSION_SECONDS));
    return response;
  } catch (error) {
    return unexpectedError(error);
  }
};
