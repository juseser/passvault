import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { createCheckout } from "@/lib/checkout";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { checkoutSchema, parseBody } from "@/lib/validation";
import { getWompiCheckoutConfig } from "@/lib/wompi";

export const POST = async (request: NextRequest): Promise<Response> => {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  const wompiConfig = getWompiCheckoutConfig();
  if (!wompiConfig) return errorResponse("SERVER_MISCONFIGURED");

  try {
    const body = await parseBody(request, checkoutSchema);
    if (!body) return errorResponse("VALIDATION_ERROR");

    const result = await createCheckout({
      userId: auth.user.id,
      productId: body.productId,
      wompiConfig,
    });

    if (!result) return errorResponse("PRODUCT_NOT_FOUND");

    return Response.json(result, { status: 201 });
  } catch (error) {
    return unexpectedError(error);
  }
};
