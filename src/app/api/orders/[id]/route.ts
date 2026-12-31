import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import { getOrderById } from "@/lib/orders";
import { isUuid } from "@/lib/validation";

export const GET = async (
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    if (!isUuid(id)) return errorResponse("ORDER_NOT_FOUND");

    const order = await getOrderById(id, auth.user);
    if (!order) return errorResponse("ORDER_NOT_FOUND");

    return Response.json({ order }, { status: 200 });
  } catch (error) {
    return unexpectedError(error);
  }
};
