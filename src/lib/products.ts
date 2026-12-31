import { db } from "./db.ts";
import type { CreateProductInput, UpdateProductInput } from "./validation.ts";

const publicFields = {
  id: true,
  name: true,
  slug: true,
  description: true,
  priceCents: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

const getPrismaErrorCode = (error: unknown): string | undefined =>
  (error as { code?: string } | null)?.code;

export const listProducts = () =>
  db.product.findMany({
    orderBy: { createdAt: "desc" },
    select: publicFields,
  });

/** `null` si el `slug` ya pertenece a otro producto. */
export const createProduct = async (input: CreateProductInput) => {
  try {
    return await db.product.create({
      data: {
        name: input.name,
        slug: input.slug,
        description: input.description,
        priceCents: input.priceCents,
        active: input.active ?? false,
      },
      select: publicFields,
    });
  } catch (error) {
    if (getPrismaErrorCode(error) === "P2002") return null;
    throw error;
  }
};

export type PublicProduct = Awaited<ReturnType<typeof listProducts>>[number];

export type UpdateProductResult =
  | { ok: true; product: PublicProduct }
  | { ok: false; reason: "NOT_FOUND" | "SLUG_TAKEN" };

export const updateProduct = async (
  id: string,
  input: UpdateProductInput,
): Promise<UpdateProductResult> => {
  try {
    const product = await db.product.update({
      where: { id },
      data: input,
      select: publicFields,
    });
    return { ok: true, product };
  } catch (error) {
    const code = getPrismaErrorCode(error);
    if (code === "P2025") return { ok: false, reason: "NOT_FOUND" };
    if (code === "P2002") return { ok: false, reason: "SLUG_TAKEN" };
    throw error;
  }
};
