import { z } from "zod";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const SLUG_PATTERN = /^[a-z0-9-]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// PostgreSQL no admite U+0000 en texto (RF-72). Se aplica a todo texto que se persista o consulte.
const withoutNul = (value: string): boolean => !value.includes("\u0000");

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

// El orden importa (plan): la longitud se mide ya en minúsculas y, si se supera, se corta
// antes de la expresión regular, que desborda la pila con textos enormes.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, { abort: true })
  .regex(EMAIL_PATTERN)
  .refine(withoutNul);

export const registerSchema = z.object({ email: emailSchema, password: z.string().min(8).max(128) });

export const loginSchema = z.object({ email: emailSchema, password: z.string().max(128) });

const productNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200, { abort: true })
  .refine(withoutNul);

const productDescriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(5000, { abort: true })
  .refine(withoutNul);

const productSlugSchema = z
  .string()
  .min(1)
  .max(100, { abort: true })
  .regex(SLUG_PATTERN);

const productPriceCentsSchema = z.number().int().min(1).max(99_999_999);

export const createProductSchema = z.object({
  name: productNameSchema,
  slug: productSlugSchema,
  description: productDescriptionSchema,
  priceCents: productPriceCentsSchema,
  active: z.boolean().optional(),
});

export const updateProductSchema = z
  .object({
    name: productNameSchema.optional(),
    slug: productSlugSchema.optional(),
    description: productDescriptionSchema.optional(),
    priceCents: productPriceCentsSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined));

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/** `null` si el cuerpo no es JSON o no cumple el esquema. */
export const parseBody = async <T>(request: Request, schema: z.ZodType<T>): Promise<T | null> => {
  const body: unknown = await request.json().catch(() => undefined);
  const result = schema.safeParse(body);
  return result.success ? result.data : null;
};
