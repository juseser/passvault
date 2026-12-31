import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth/guard";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { updateProduct } from "@/lib/products";
import { isUuid, parseBody, updateProductSchema } from "@/lib/validation";

export const PATCH = async (
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await parseBody(request, updateProductSchema);
    if (!body) return errorResponse("VALIDATION_ERROR");

    const { id } = await context.params;
    if (!isUuid(id)) return errorResponse("PRODUCT_NOT_FOUND");

    const result = await updateProduct(id, body);
    if (!result.ok) {
      return errorResponse(result.reason === "NOT_FOUND" ? "PRODUCT_NOT_FOUND" : "SLUG_TAKEN");
    }

    return Response.json({ product: result.product }, { status: 200 });
  } catch (error) {
    return unexpectedError(error);
  }
};
