# PassVault

Plataforma Full-Stack para la venta y gestión de pases y recursos digitales, construida con **Next.js 16 (App Router)**, **TypeScript estricto**, **Prisma + PostgreSQL**, **Zod**, **Wompi (Colombia)** y **Vitest**, siguiendo la metodología **Spec-Driven Development (SDD)** con **Claude Code**.

---

## Stack tecnológico

| Capa | Tecnología |
|---|---|
| **Framework** | Next.js `16.5` (App Router, Turbopack) + React `19` |
| **Lenguaje** | TypeScript `5` (modo estricto, sin `any`) |
| **Estilos** | Tailwind CSS `4` |
| **Base de datos y ORM** | PostgreSQL + Prisma `6` (cliente generado en `src/generated/prisma`) |
| **Validación** | Zod `4` |
| **Pagos** | Wompi Colombia (`COP`, Web Checkout + webhooks con firma SHA-256 nativa) |
| **Testing** | Vitest `5` (pruebas unitarias y de integración 100% herméticas) |
| **Calidad** | ESLint `10` (`eslint-config-next`) |

---

## Arquitectura

Separación de responsabilidades estilo **MVC adaptado a Next.js App Router**:

```text
├── prisma/                  # Esquema y migraciones de PostgreSQL
├── scripts/                 # Comandos locales (ej. promoción de ADMIN)
├── specs/                   # Especificaciones SDD (spec.md, plan.md, tasks.md)
├── src/
│   ├── app/api/             # Controllers: rutas REST validadas con Zod
│   ├── lib/                 # Models y dominio: auth, productos, órdenes, errores HTTP
│   └── generated/prisma/    # Cliente generado por Prisma
├── tests/                   # Suite hermética en Vitest (sin red ni BD real)
├── .claude/                 # Configuración SDD para Claude Code (rules, agents, skills)
├── AGENTS.md                # Convenciones, stack y zonas críticas
├── CLAUDE.md                # Entrada principal para Claude Code (@AGENTS.md)
└── docs/constitution.md     # Principios técnicos del proyecto
```

---

## Estado y roadmap por specs

- [x] **Spec 001 — Modelo base, autenticación y control de acceso** (`specs/001-auth-modelo-base/`)
  - Modelo de datos en Prisma (`User` con roles `USER` / `ADMIN`, `Product` y `Order` con relación `RESTRICT` y campo `deletedAt` para soft-delete).
  - Registro, inicio y cierre de sesión con `node:crypto` (`scrypt` con sal y cookies firmadas).
  - Comando local idempotente para promover el primer `ADMIN` (`npm run promote-admin`).
  - API de gestión de productos protegida por rol `ADMIN` y consulta de órdenes con aislamiento estricto por usuario (anti-IDOR).
- [x] **Spec 002 — Pagos con Wompi Colombia (Web Checkout + webhooks idempotentes en `COP`)** (`specs/002-pagos-wompi/`)
  - Esquema `Order` actualizado para Wompi (`paymentReference` y `wompiTransactionId` únicos; dependencia `stripe` retirada).
  - Creación de órdenes `PENDING` en pesos colombianos (`COP`) con firma de integridad SHA-256 (`node:crypto`) y URL firmada de Web Checkout (`POST /api/checkout`).
  - Recepción de webhooks `transaction.updated` (`POST /api/webhooks/wompi`) con verificación dinámica de firma SHA-256 (`timingSafeEqual`), transiciones atómicas (`PENDING` → `PAID` / `FAILED`) e idempotencia ante reenvíos.
  - Suite actual de **250/250 tests herméticos** en Vitest, `eslint`, `next build` y verificación E2E contra PostgreSQL local en verde.
- [ ] **Spec 003 — Interfaz web (Catálogo, Auth, Mis compras / Admin) y borrado lógico (soft-delete)** *(planificada)*

---

## Endpoints disponibles (Spec 001 y Spec 002)

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `POST` | `/api/auth/register` | Público | Registra cuenta (`USER`) con correo normalizado y contraseña hasheada |
| `POST` | `/api/auth/login` | Público | Valida credenciales y emite cookie de sesión firmada |
| `POST` | `/api/auth/logout` | Público | Limpia la cookie de sesión |
| `GET` | `/api/products` | `ADMIN` | Lista productos ordenados del más reciente al más antiguo |
| `POST` | `/api/products` | `ADMIN` | Crea un producto validado con Zod |
| `PATCH` | `/api/products/[id]` | `ADMIN` | Edita o activa/desactiva un producto existente |
| `POST` | `/api/checkout` | Autenticado | Crea orden `PENDING` en `COP` y devuelve URL firmada de Wompi Web Checkout |
| `POST` | `/api/webhooks/wompi` | Webhook firmado | Verifica firma SHA-256 de Wompi y actualiza la orden (`PAID`/`FAILED`) de forma idempotente |
| `GET` | `/api/orders` | Autenticado | Lista solo las órdenes del usuario (`USER`) o todas (`ADMIN`) |
| `GET` | `/api/orders/[id]` | Autenticado | Detalle de orden con aislamiento anti-IDOR (`404` si es ajena) |

---

## Instalación y ejecución local

### 1. Instalar dependencias

```bash
npm install
```

### 2. Configurar variables de entorno

Crea un archivo `.env` en la raíz definiendo las siguientes variables (moneda `COP` para Wompi Colombia):

```env
DATABASE_URL="postgresql://usuario:clave@localhost:5432/passvault"
AUTH_SECRET="cadena-aleatoria-de-al-menos-32-caracteres"
WOMPI_PUBLIC_KEY=""
WOMPI_INTEGRITY_SECRET=""
WOMPI_EVENTS_SECRET=""
```

- `DATABASE_URL`: cadena de conexión a PostgreSQL.
- `AUTH_SECRET`: secreto de servidor para firmar cookies de sesión (mínimo 32 caracteres).
- `WOMPI_PUBLIC_KEY`: llave pública de Wompi Colombia (Sandbox o Producción) usada en Web Checkout (`COP`).
- `WOMPI_INTEGRITY_SECRET`: secreto de servidor para calcular la firma de integridad SHA-256 del checkout.
- `WOMPI_EVENTS_SECRET`: secreto de servidor para verificar el checksum SHA-256 de los webhooks `transaction.updated`.

### 3. Aplicar migraciones y generar cliente Prisma

```bash
npx prisma migrate dev
npx prisma generate
```

### 4. Comandos principales

```bash
npm run dev                              # Servidor de desarrollo (Next.js Turbopack)
npm test                                 # Suite completa en Vitest (hermética)
npm run lint                             # Verificación con ESLint
npm run build                            # Build de producción y chequeo de tipos
npm start                                # Arranque en producción local
npm run promote-admin -- correo@dom.com  # Promover una cuenta registrada a ADMIN
```

---

## Metodología de desarrollo (SDD + Claude Code)

El proyecto se desarrolla con **Spec-Driven Development** (especificaciones en formato **EARS**, plan técnico, tareas ordenadas con TDD y auditoría independiente de seguridad/regresiones antes de cerrar cada spec):

- Roles definidos en `.claude/agents/`: `planner`, `implementer` y `reviewer` (solo lectura).
- Flujo orquestado por `.claude/skills/coordinator/SKILL.md` con puertas de aprobación humana y cierre mínimo con evidencia.
- Revisión enfocada en **zonas críticas**: autenticación y permisos, pagos/Wompi, migraciones/borrados en base de datos y manejo de variables de entorno.
