import type { OrderStatus } from "../generated/prisma/client.ts";
import { db } from "./db.ts";
import {
  WOMPI_CURRENCY,
  buildWompiCheckout,
  generatePaymentReference,
  type WompiCheckoutConfig,
  type WompiCheckoutData,
} from "./wompi.ts";

export interface CreateCheckoutParams {
  userId: string;
  productId: string;
  wompiConfig: WompiCheckoutConfig;
}

export interface CheckoutOrderSummary {
  id: string;
  productId: string;
  amountCents: number;
  currency: typeof WOMPI_CURRENCY;
  status: OrderStatus;
  paymentReference: string;
}

export interface CreateCheckoutResult {
  order: CheckoutOrderSummary;
  checkout: WompiCheckoutData;
}

/**
 * Crea una orden en estado `PENDING` usando el precio actual en `COP` del producto activo y
 * devuelve los datos firmados para el Web Checkout de Wompi, o `null` si el producto no está
 * disponible.
 */
export const createCheckout = async ({
  userId,
  productId,
  wompiConfig,
}: CreateCheckoutParams): Promise<CreateCheckoutResult | null> => {
  const product = await db.product.findFirst({
    where: { id: productId, active: true, deletedAt: null },
    select: { id: true, priceCents: true },
  });

  if (!product) return null;

  const paymentReference = generatePaymentReference();

  const order = await db.order.create({
    data: {
      userId,
      productId: product.id,
      amountCents: product.priceCents,
      status: "PENDING",
      paymentReference,
    },
    select: {
      id: true,
      productId: true,
      amountCents: true,
      status: true,
    },
  });

  const checkout = buildWompiCheckout({
    reference: paymentReference,
    amountInCents: order.amountCents,
    config: wompiConfig,
  });

  return {
    order: {
      id: order.id,
      productId: order.productId,
      amountCents: order.amountCents,
      currency: WOMPI_CURRENCY,
      status: order.status,
      paymentReference,
    },
    checkout,
  };
};
