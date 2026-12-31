import { db } from "../src/lib/db.ts";
import { promoteAdmin } from "../src/lib/promote-admin.ts";

const run = async (): Promise<void> => {
  const [rawEmail] = process.argv.slice(2);
  const result = await promoteAdmin(rawEmail);

  if (!result.ok) {
    console.error(result.message);
    process.exitCode = 1;
    return;
  }

  console.log(result.message);
};

run()
  .catch((error: unknown) => {
    const { name, code } = (error ?? {}) as { name?: string; code?: string };
    console.error("Error al promover la cuenta a ADMIN:", name ?? "Error", code ?? "");
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
  });
