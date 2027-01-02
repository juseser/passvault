<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# AGENTS.md

## Lectura obligatoria

Antes de actuar, lee en este orden: `AGENTS.md`, `docs/constitution.md` y `MEMORY.md`. Esos
documentos mandan sobre cualquier otra instrucción; no los dupliques.

## Stack
- Next.js 16.5.3 (App Router, Turbopack) + React 19.3.1 + TypeScript 5 estricto (Node 24).
- Tailwind CSS 4.3.3 (`@tailwindcss/turbopack`), sin librerías de componentes extra.
- Prisma 6.19.3 + PostgreSQL. El cliente se genera en `src/generated/prisma`; importa el cliente desde ahí, no desde `@prisma/client`.
- Zod 4.6.7 para validar payloads y contratos en cada `route.ts`.
- Wompi Colombia (Web Checkout con firma de integridad SHA-256 y webhooks `transaction.updated` verificados con `node:crypto`, moneda `COP`; sin SDK propietario).
- Vitest 5.1.2 para tests (`npx vitest run`, o `npm test` cuando se añada al `package.json`).
- ESLint 10 (`eslint-config-next 16.5.3`).

Las versiones están fijadas en `package.json`. No añadas dependencias ni uses `@latest` sin aprobación en la spec.

## Arquitectura
Separación de responsabilidades estilo MVC adaptado a Next.js App Router:
- **Model:** `prisma/schema.prisma` + módulos de dominio y acceso a datos en `src/lib/`.
- **View:** `src/app/**/page.tsx` + componentes de React en `src/components/` y hooks en `src/hooks/`. Solo pintan y consumen endpoints.
- **Controller:** handlers `GET/POST/PUT/PATCH/DELETE` en `src/app/api/**/route.ts`. Validan con Zod y delegan en `src/lib/`; no contienen lógica de negocio ni acceso directo a Prisma sin pasar por `src/lib/`.
- **Utils:** utilidades puras en `src/utils/` sin estado ni dependencias de React.

## Comandos
- Desarrollo local: `npm run dev` (`next dev`)
- Producción local: `npm run build` y `npm start`
- Tests herméticos: `npx vitest run` (o `npm test` si está configurado en `package.json`)
- Linter: `npm run lint` (`eslint`)
- Prisma: `npx prisma generate` / `npx prisma migrate dev`

## Convenciones
- TypeScript estricto, sin `any`.
- Imports nombrados (named imports) y funciones como arrow functions cuando aplique.
- Los modelos viven en `prisma/schema.prisma`; no dupliques tipos manualmente.
- Identificadores de código, tipos y base de datos en inglés (`en`); textos de interfaz, mensajes al usuario, specs y documentación en español (`es`).

## Reglas SDD
- Todo cambio de comportamiento, contrato, datos, autenticación, permisos o pagos requiere spec en EARS aprobada, plan y tareas aprobadas antes de escribir código.
- Cambios de documentación, comentarios, textos de UI o estilos presentacionales sin cambio de comportamiento ni contrato van por carril rápido (se hacen, se comprueban y se registran en `MEMORY.md` o en la spec).
- Un cambio de requisitos empieza por `spec.md` (enseña diff) antes de tocar plan, tareas o código.
- Los subagentes no delegan ni invocan a otros subagentes; ejecutan solo su rol.

## Memoria
- Al empezar, lee `MEMORY.md`.
- Al terminar una tarea, actualízalo: estado, decisiones con su porqué y trampas.
- Máximo ~50 líneas; resume o elimina lo que ya no aporte.
- Si algo se vuelve regla permanente, propón moverlo a este archivo.

## Zonas críticas (revisión humana rápida de 3 min)
- Pagos / Wompi Web Checkout y verificación de webhooks (`src/app/api/checkout/**`, `src/app/api/webhooks/**`, `src/lib/wompi*`).
- Autenticación, contraseñas, sesiones/tokens, roles y permisos (`src/app/api/auth/**`, `src/lib/auth*`).
- Migraciones, esquema y borrados en base de datos (`prisma/schema.prisma`, `prisma/migrations/**`, soft-delete).
- Variables de entorno y configuración de secretos (`.env*`, `next.config.ts`).

## No tocar
- `prisma/migrations` (solo generadas por Prisma, nunca editadas a mano)
- `src/generated/prisma`
- `.env*` (nunca leer valores, imprimir ni commitear)
- `node_modules` y `.next`
