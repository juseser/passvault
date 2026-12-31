import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth/guard";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { createProduct, listProducts } from "@/lib/products";
import { createProductSchema, parseBody } from "@/lib/validation";

export const GET = async (request: NextRequest): Promise<Response> => {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const products = await listProducts();
    return Response.json({ products }, { status: 200 });
  } catch (error) {
    return unexpectedError(error);
  }
};

export const POST = async (request: NextRequest): Promise<Response> => {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await parseBody(request, createProductSchema);
    if (!body) return errorResponse("VALIDATION_ERROR");

    const product = await createProduct(body);
    if (!product) return errorResponse("SLUG_TAKEN");

    return Response.json({ product }, { status: 201 });
  } catch (error) {
    return unexpectedError(error);
  }
};
