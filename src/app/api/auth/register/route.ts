import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { registerUser } from "@/lib/users";
import { parseBody, registerSchema } from "@/lib/validation";

export const POST = async (request: Request): Promise<Response> => {
  try {
    const body = await parseBody(request, registerSchema);
    if (!body) return errorResponse("VALIDATION_ERROR");

    const user = await registerUser(body.email, body.password);
    if (!user) return errorResponse("EMAIL_TAKEN");

    return Response.json({ user }, { status: 201 });
  } catch (error) {
    return unexpectedError(error);
  }
};
