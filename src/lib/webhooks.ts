import type { OrderStatus } from "../generated/prisma/client.ts";
import { db } from "./db.ts";
import type { WompiTransaction } from "./validation.ts";
import { WOMPI_CURRENCY } from "./wompi.ts";

export type ProcessWompiTransactionResult =
  | { ok: true }
  | { ok: false; reason: "VALIDATION_ERROR" };

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === "P2002";

const mapWompiStatusToOrderStatus = (status: string): OrderStatus | null => {
  if (status === "APPROVED") return "PAID";
  if (status === "DECLINED" || status === "VOIDED" || status === "ERROR") return "CANCELED";
  return null;
};

/**
 * Procesa de forma atómica e idempotente una transacción reportada por Wompi en
 * `transaction.updated`. Devuelve `{ ok: false, reason: "VALIDATION_ERROR" }` únicamente cuando
 * un evento `APPROVED` para una orden `PENDING` discrepa en monto o moneda (`COP`).
 */
export const processWompiTransaction = async (
  transaction: WompiTransaction,
): Promise<ProcessWompiTransactionResult> => {
  const order = await db.order.findUnique({
    where: { paymentReference: transaction.reference },
    select: { id: true, amountCents: true, status: true },
  });

  if (!order || order.status !== "PENDING") {
    return { ok: true };
  }

  const nextStatus = mapWompiStatusToOrderStatus(transaction.status);
  if (!nextStatus) {
    return { ok: true };
  }

  if (
    nextStatus === "PAID" &&
    (transaction.amount_in_cents !== order.amountCents || transaction.currency !== WOMPI_CURRENCY)
  ) {
    return { ok: false, reason: "VALIDATION_ERROR" };
  }

  try {
    await db.order.updateMany({
      where: { id: order.id, status: "PENDING" },
      data: {
        status: nextStatus,
        wompiTransactionId: transaction.id,
      },
    });
    return { ok: true };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: true };
    }
    throw error;
  }
};
