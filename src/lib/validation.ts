import { z } from "zod";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

// PostgreSQL no admite U+0000 en texto (RF-72). Se aplica a todo texto que se persista o consulte.
const withoutNul = (value: string): boolean => !value.includes("\u0000");

// El orden importa (plan): la longitud se mide ya en minúsculas y, si se supera, se corta
// antes de la expresión regular, que desborda la pila con textos enormes.
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, { abort: true })
  .regex(EMAIL_PATTERN)
  .refine(withoutNul);

export const registerSchema = z.object({ email, password: z.string().min(8).max(128) });

export const loginSchema = z.object({ email, password: z.string().max(128) });

/** `null` si el cuerpo no es JSON o no cumple el esquema. */
export const parseBody = async <T>(request: Request, schema: z.ZodType<T>): Promise<T | null> => {
  const body: unknown = await request.json().catch(() => undefined);
  const result = schema.safeParse(body);
  return result.success ? result.data : null;
};
