import type { OrderStatus } from "../generated/prisma/client.ts";
import type { AuthenticatedUser } from "./auth/guard.ts";
import { db } from "./db.ts";

const userOrderSelect = {
  id: true,
  userId: true,
  productId: true,
  amountCents: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  product: { select: { name: true } },
} as const;

const adminOrderSelect = {
  ...userOrderSelect,
  user: { select: { email: true } },
} as const;

interface UserOrderRow {
  id: string;
  userId: string;
  productId: string;
  amountCents: number;
  status: OrderStatus;
  createdAt: Date;
  updatedAt: Date;
  product: { name: string };
}

interface AdminOrderRow extends UserOrderRow {
  user: { email: string };
}

export interface UserOrderView {
  id: string;
  userId: string;
  productId: string;
  productName: string;
  amountCents: number;
  status: OrderStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminOrderView extends UserOrderView {
  userEmail: string;
}

export type OrderView = UserOrderView | AdminOrderView;

const formatUserOrder = (row: UserOrderRow): UserOrderView => ({
  id: row.id,
  userId: row.userId,
  productId: row.productId,
  productName: row.product.name,
  amountCents: row.amountCents,
  status: row.status,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const formatAdminOrder = (row: AdminOrderRow): AdminOrderView => ({
  ...formatUserOrder(row),
  userEmail: row.user.email,
});

export const listOrders = async (actor: AuthenticatedUser): Promise<OrderView[]> => {
  if (actor.role === "ADMIN") {
    const rows = await db.order.findMany({
      orderBy: { createdAt: "desc" },
      select: adminOrderSelect,
    });
    return rows.map(formatAdminOrder);
  }

  const rows = await db.order.findMany({
    where: { userId: actor.id },
    orderBy: { createdAt: "desc" },
    select: userOrderSelect,
  });
  return rows.map(formatUserOrder);
};

export const getOrderById = async (
  id: string,
  actor: AuthenticatedUser,
): Promise<OrderView | null> => {
  if (actor.role === "ADMIN") {
    const row = await db.order.findFirst({
      where: { id },
      select: adminOrderSelect,
    });
    return row ? formatAdminOrder(row) : null;
  }

  const row = await db.order.findFirst({
    where: { id, userId: actor.id },
    select: userOrderSelect,
  });
  return row ? formatUserOrder(row) : null;
};
