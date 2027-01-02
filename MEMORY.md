# MEMORY.md

## Estado actual
- Proyecto: PassVault (plataforma de venta de pases y recursos digitales)
- Stack: Next.js 16.5.3 + React 19.3 + TS 5 + Tailwind 4 + Zod 4 + Prisma 6 + PostgreSQL + Wompi (COP, `node:crypto`) + Vitest 5
- Spec 001 (`specs/001-auth-modelo-base`, T1–T5): **cerrada** y **`APROBADO`** por `reviewer` (0 bloqueantes).
- Spec 002 (`specs/002-pagos-wompi`, T1–T4): **cerrada** y **`APROBADO`** por `reviewer` (0 bloqueantes; 250/250 tests, `npm run lint`, `npm run build` y `npm start` en verde; migración `20270102015948_wompi_payments` aplicada; dependencia `stripe` retirada).
  - T1–T4: esquema `Order` con `paymentReference` y `wompiTransactionId` únicos, `src/lib/wompi.ts` (`node:crypto` SHA-256 + verificación dinámica con `timingSafeEqual`), `POST /api/checkout` (`src/lib/checkout.ts`) y `POST /api/webhooks/wompi` (`src/lib/webhooks.ts`, independiente de `AUTH_SECRET`, `updateMany` atómico + idempotencia `P2002`).
  - Prueba E2E real contra PostgreSQL local (`npm start`, puerto 3005): flujo completo (`register`, `promote-admin`, `login`, `products`, `checkout`, webhook inválido/válido/duplicado y `orders` como `USER`/`ADMIN`) en verde y BD limpiada tras la prueba.
  - Carril rápido: `README.md` actualizado con Spec 002 completada (`POST /api/checkout`, `POST /api/webhooks/wompi`, variables `WOMPI_*`, moneda `COP`, `250/250` tests).

## Decisiones
- Kit SDD instalado para **Claude Code** (`CLAUDE.md` importa `@AGENTS.md`, reglas en `.claude/rules/`, subagentes en `.claude/agents/`, skills `coordinator` y `sdd`).
- Se preservan los bloques autogenerados de Next.js 16.5.3 en `AGENTS.md`.
- Prisma 6.19.3 genera el cliente en `src/generated/prisma` (ignorado en `.gitignore`).
- Zonas críticas definidas para auditoría del `reviewer` y revisión humana rápida de 3 min: pagos/Wompi, auth/permisos, migraciones/borrados DB y `.env*`.
- Pasarela Wompi Colombia (`COP`, Sandbox gratis, firma SHA-256 sin SDK propietario); `stripe` retirado por completo.

## Trampas
- Pruebas: `tests/setup.ts` sustituye `src/lib/db` por `tests/fakes/db.ts`, bloquea la red, limpia `DATABASE_URL`, `AUTH_SECRET` y `WOMPI_*`; `vitest.config.mts` no carga `.env*` (`envDir: false`).
- `npx prisma migrate dev` con advertencias `@unique` exige TTY interactivo (en shells no interactivas aborta; el usuario lo ejecuta en su terminal sin resetear la BD).
- No leer ni imprimir valores de `.env*`; nunca exponer `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `WOMPI_PRIVATE_KEY`, `AUTH_SECRET` ni `DATABASE_URL` en cliente ni logs.
- El 500 por `AUTH_SECRET` va antes que todo: en `guard.ts` se lee la cookie fuera de `try` y luego `getAuthSecret()` antes que `verifySessionToken`.
- Los módulos alcanzados por `scripts/promote-admin.ts` usan importaciones relativas con extensión `.ts` para ejecutarse en Node 24 (`--experimental-transform-types`).
- No editar `prisma/migrations` ni `src/generated/prisma` a mano.
- Zod sigue comprobando tras un `.max` fallido: usar `{ abort: true }` antes de una regex (aplicado en correo y campos de producto).
- U+0000 (RF-72): `.refine(withoutNul)` de `src/lib/validation.ts` aplicado a correo, `name` y `description` (`slug` lo excluye su regex).
- `isUuid` está exportado en `src/lib/validation.ts` (usado en `/api/products/[id]` y `/api/orders/[id]`).
- En Claude Code, usar `/model sonnet` y `/clear` entre specs para cuidar presupuesto de API.

## Siguiente
- Listo para revisión humana rápida / commit de Spec 002 y definición de la siguiente spec (p. ej. UI/catálogo/entrega digital).
