# MEMORY.md

## Estado actual
- Proyecto: PassVault (plataforma de venta de pases y recursos digitales)
- Stack: Next.js 16.5.3 + React 19.3 + TS 5 + Tailwind 4 + Zod 4 + Prisma 6 + PostgreSQL + Stripe 23 + Vitest 5
- Spec 001 (modelo base y auth): spec, plan y tareas aprobados.
- T1 hecha: esquema y migración `20261230234258_init` aplicada a la base local `passvault`;
  `npm test` 17/17, lint y build en verde.
- T2 hecha: registro, login y logout (`src/lib/auth/{password,session}.ts`, `src/lib/users.ts`,
  `/api/auth/*`); `npm test` 94/94, lint y build en verde (incluye RF-72 en el correo). Sin probar contra la base real.

## Decisiones
- Kit SDD instalado para **Claude Code** (`CLAUDE.md` importa `@AGENTS.md`, reglas en `.claude/rules/`, subagentes en `.claude/agents/`, skills `coordinator` y `sdd`).
- Se preservan los bloques autogenerados de Next.js 16.5.3 en `AGENTS.md`.
- Prisma 6.19.3 genera el cliente en `src/generated/prisma` (ignorado en `.gitignore`).
- Zonas críticas definidas para auditoría del `reviewer` y revisión humana rápida de 3 min: pagos/Stripe, auth/permisos, migraciones/borrados DB y `.env*`.

## Trampas
- Pruebas: `tests/setup.ts` sustituye `src/lib/db` por `tests/fakes/db.ts`, bloquea la red y
  `vitest.config.mts` no carga `.env*` (`envDir: false`).
- No leer ni imprimir valores de `.env*`; nunca exponer `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `AUTH_SECRET` ni `DATABASE_URL` en cliente ni logs.
- El 500 por `AUTH_SECRET` va antes que todo: en el `guard` (T3) usar `getAuthSecret()` primero
  (`verifySessionToken` devuelve `null` sin secreto, que no distingue 500 de 401).
- No editar `prisma/migrations` ni `src/generated/prisma` a mano.
- Zod sigue comprobando tras un `.max` fallido: usar `{ abort: true }` antes de una regex (en T4,
  igual con `name`, `description` y `slug`).
- U+0000 (RF-72): en T4, aplicar `.refine(withoutNul)` de `src/lib/validation.ts` a `name` y
  `description` (el `slug` ya lo excluye su expresión, pero hace falta su test).
- En Claude Code, usar `/model sonnet` y `/clear` entre specs para cuidar presupuesto de API.

## Siguiente
- T3 (control de acceso y promoción de ADMIN), previa aprobación del usuario.
