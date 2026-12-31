import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/guard";
import { unexpectedError } from "@/lib/http-errors";
import { listOrders } from "@/lib/orders";

export const GET = async (request: NextRequest): Promise<Response> => {
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const orders = await listOrders(auth.user);
    return Response.json({ orders }, { status: 200 });
  } catch (error) {
    return unexpectedError(error);
  }
};
