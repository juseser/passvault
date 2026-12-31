import { hashPassword, verifyPassword } from "./auth/password.ts";
import { db } from "./db.ts";

const publicFields = { id: true, email: true, role: true } as const;

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === "P2002";

/** `null` si el correo ya está registrado. El rol siempre es el predeterminado. */
export const registerUser = async (email: string, password: string) => {
  const passwordHash = await hashPassword(password);
  try {
    return await db.user.create({ data: { email, passwordHash }, select: publicFields });
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
};

/** `null` si las credenciales no son correctas, exista o no la cuenta. */
export const authenticateUser = async (email: string, password: string) => {
  const account = await db.user.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
  const valid = await verifyPassword(password, account?.passwordHash);
  if (!account || !valid) return null;
  return { id: account.id, email: account.email, role: account.role };
};
