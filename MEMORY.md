# MEMORY.md

## Estado actual
- Proyecto: PassVault (plataforma de venta de pases y recursos digitales)
- Stack: Next.js 16.5.3 + React 19.3 + TS 5 + Tailwind 4 + Zod 4 + Prisma 6 + PostgreSQL + Wompi (COP, `node:crypto`) + Vitest 5
- Spec 001 (`specs/001-auth-modelo-base`, T1–T5): **cerrada** y **`APROBADO`** por `reviewer` (0 bloqueantes).
  - Modelo base y migración `20261230234258_init` aplicada a PostgreSQL local; auth (`/api/auth/*`, scrypt + cookie firmada), control de acceso (`guard.ts`) y promoción de `ADMIN` (`scripts/promote-admin.ts`, verificada contra PostgreSQL local); CRUD de productos (`/api/products`, `/api/products/[id]`) y consulta de órdenes (`/api/orders`, `/api/orders/[id]`).
  - Evidencia final en verde: `npm test` (197/197), `npm run lint`, `npm run build` y arranque local (`npm start`).

## Decisiones
- Kit SDD instalado para **Claude Code** (`CLAUDE.md` importa `@AGENTS.md`, reglas en `.claude/rules/`, subagentes en `.claude/agents/`, skills `coordinator` y `sdd`).
- Se preservan los bloques autogenerados de Next.js 16.5.3 en `AGENTS.md`.
- Prisma 6.19.3 genera el cliente en `src/generated/prisma` (ignorado en `.gitignore`).
- Zonas críticas definidas para auditoría del `reviewer` y revisión humana rápida de 3 min: pagos/Wompi, auth/permisos, migraciones/borrados DB y `.env*`.
- Pasarela cambiada de Stripe a **Wompi Colombia** (COP, Sandbox gratis, firma SHA-256 sin SDK propietario); Spec 002 migrará los campos reservados de Stripe a Wompi y retirará el paquete `stripe`.

## Trampas
- Pruebas: `tests/setup.ts` sustituye `src/lib/db` por `tests/fakes/db.ts`, bloquea la red y `vitest.config.mts` no carga `.env*` (`envDir: false`).
- No leer ni imprimir valores de `.env*`; nunca exponer `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `AUTH_SECRET` ni `DATABASE_URL` en cliente ni logs.
- El 500 por `AUTH_SECRET` va antes que todo: en `guard.ts` se lee la cookie fuera de `try` y luego `getAuthSecret()` antes que `verifySessionToken`.
- Los módulos alcanzados por `scripts/promote-admin.ts` usan importaciones relativas con extensión `.ts` para ejecutarse en Node 24 (`--experimental-transform-types`).
- No editar `prisma/migrations` ni `src/generated/prisma` a mano.
- Zod sigue comprobando tras un `.max` fallido: usar `{ abort: true }` antes de una regex (aplicado en correo y campos de producto).
- U+0000 (RF-72): `.refine(withoutNul)` de `src/lib/validation.ts` aplicado a correo, `name` y `description` (`slug` lo excluye su regex).
- `isUuid` está exportado en `src/lib/validation.ts` (usado en `/api/products/[id]` y `/api/orders/[id]`).
- En Claude Code, usar `/model sonnet` y `/clear` entre specs para cuidar presupuesto de API.

## Siguiente
- Arrancar **Spec 002** (pagos con Wompi Web Checkout + webhook idempotente, migración de campos de pago a Wompi/COP y limpieza de dependencia `stripe`).
