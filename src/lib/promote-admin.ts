import type { Role } from "../generated/prisma/client.ts";
import { db } from "./db.ts";
import { emailSchema } from "./validation.ts";

const publicFields = { id: true, email: true, role: true } as const;

export interface PromotedUser {
  id: string;
  email: string;
  role: Role;
}

export type PromoteAdminResult =
  | { ok: true; alreadyAdmin: boolean; user: PromotedUser; message: string }
  | { ok: false; reason: "MISSING_EMAIL" | "INVALID_EMAIL" | "NOT_FOUND"; message: string };

export const promoteAdmin = async (rawEmail?: string): Promise<PromoteAdminResult> => {
  if (!rawEmail || rawEmail.trim().length === 0) {
    return {
      ok: false,
      reason: "MISSING_EMAIL",
      message: "Debes indicar un correo. Uso: npm run promote-admin -- <correo>",
    };
  }

  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "INVALID_EMAIL",
      message: "El correo indicado no es válido.",
    };
  }

  const email = parsed.data;
  const user = await db.user.findUnique({ where: { email }, select: publicFields });

  if (!user) {
    return {
      ok: false,
      reason: "NOT_FOUND",
      message: "No existe ninguna cuenta registrada con ese correo.",
    };
  }

  if (user.role === "ADMIN") {
    return {
      ok: true,
      alreadyAdmin: true,
      user,
      message: `La cuenta ${user.email} ya tiene el rol ADMIN.`,
    };
  }

  const updated = await db.user.update({
    where: { id: user.id },
    data: { role: "ADMIN" },
    select: publicFields,
  });

  return {
    ok: true,
    alreadyAdmin: false,
    user: updated,
    message: `Cuenta ${updated.email} promovida a ADMIN.`,
  };
};
