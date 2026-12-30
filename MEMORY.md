# MEMORY.md

## Estado actual
- Proyecto: PassVault (plataforma de venta de pases y recursos digitales)
- Stack: Next.js 16.5.3 + React 19.3 + TS 5 + Tailwind 4 + Zod 4 + Prisma 6 + PostgreSQL + Stripe 23 + Vitest 5
- Specs: ninguna creada aún (proyecto nuevo inicializado; specs se pasan una a una)
- Tests: `npx vitest run` — pendiente de primera spec

## Decisiones
- Kit SDD instalado para **Claude Code** (`CLAUDE.md` importa `@AGENTS.md`, reglas en `.claude/rules/`, subagentes en `.claude/agents/`, skills `coordinator` y `sdd`).
- Se preservan los bloques autogenerados de Next.js 16.5.3 en `AGENTS.md`.
- Prisma 6.19.3 genera el cliente en `src/generated/prisma` (ignorado en `.gitignore`).
- Zonas críticas definidas para auditoría del `reviewer` y revisión humana rápida de 3 min: pagos/Stripe, auth/permisos, migraciones/borrados DB y `.env*`.

## Trampas
- No leer ni imprimir valores de `.env*`; nunca exponer `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `AUTH_SECRET` ni `DATABASE_URL` en cliente ni logs.
- No editar `prisma/migrations` ni `src/generated/prisma` a mano.
- En Claude Code, usar `/model sonnet` y `/clear` entre specs para cuidar presupuesto de API.

## Siguiente
- Abrir `claude` en `D:\Programacion\Proyectos\passvault`, ejecutar `/coordinator` y pasar la **Spec 001** (auth, permisos y modelo base en Prisma).
