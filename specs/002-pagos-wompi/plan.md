# Plan 002 — Pagos con Wompi Colombia

Estado: aprobado

## Contexto real

- **Spec 001 cerrada** (`197/197` tests herméticos en Vitest, `eslint` y `next build` en verde).
- **`package.json`:** mantiene `"stripe": "^23.4.0"` en `dependencies`; ningún archivo bajo
  `src/` importa `stripe`. No se añaden dependencias nuevas; se retira `stripe`.
- **`prisma/schema.prisma`:** el modelo `Order` tiene `stripeSessionId String? @unique` y
  `stripeEventId String? @unique`. Existe la migración `prisma/migrations/20261230234258_init`
  aplicada en PostgreSQL local.
- **Consulta de órdenes (`src/lib/orders.ts`):** usa `select` explícito (`userOrderSelect` y
  `adminOrderSelect`) que ya omite los campos de pasarela, por lo que `GET /api/orders` y
  `GET /api/orders/[id]` preservan su contrato intacto (RF-11).
- **Guardia de autenticación (`src/lib/auth/guard.ts`):** `requireAuth` comprueba primero
  `AUTH_SECRET` (`500 SERVER_MISCONFIGURED`), luego la cookie firmada y existencia del usuario
  (`401 UNAUTHENTICATED`), y permite tanto `USER` como `ADMIN` cuando no se pasa `requiredRole`.
- **Errores y validación (`src/lib/http-errors.ts`, `src/lib/validation.ts`):** ya existen
  `VALIDATION_ERROR` (400), `UNAUTHENTICATED` (401), `PRODUCT_NOT_FOUND` (404),
  `SERVER_MISCONFIGURED` (500), `INTERNAL_ERROR` (500), `isUuid` y `parseBody`.
- **Referencias a Stripe en tests existentes (a migrar en T1):**
  - `tests/setup.ts`: elimina `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` (se sustituyen por
    `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET` y `WOMPI_EVENTS_SECRET`).
  - `tests/fakes/db.ts`: tabla `orders` usa `stripeSessionId` y `stripeEventId` y no implementa
    todavía `updateMany` (necesario para transiciones atómicas condicionales desde `PENDING`).
  - `tests/schema.test.ts`: valida `stripeSessionId` y `stripeEventId` en el esquema y SQL.
  - `tests/harness.test.ts`: prueba nulabilidad/unicidad con `stripeSessionId` y `stripeEventId`.
  - `tests/orders.test.ts`: siembra `stripeSessionId` y `stripeEventId` y verifica su omisión.

## Contrato de la API

JSON en UTF-8. Los campos extra no listados en `POST /api/checkout` se ignoran.

| Método y ruta | Acceso | Cuerpo | Éxito | Errores (en orden de precedencia) |
|---|---|---|---|---|
| `POST /api/checkout` | sesión (`USER` o `ADMIN`) | `{ productId }` | `201` `{ order, checkout }` | `500` (`AUTH_SECRET`), `401`, `500` (Wompi), `400`, `404`, `500` |
| `POST /api/webhooks/wompi` | público (verificado por checksum) | Evento Wompi JSON + header opcional `X-Event-Checksum` | `200` `{ received: true }` | `500` (`WOMPI_EVENTS_SECRET`), `400`, `500` |
| `GET /api/orders` | sesión | — | `200` `{ orders }` (sin campos Wompi) | Sin cambios respecto a Spec 001 |
| `GET /api/orders/[id]` | sesión | — | `200` `{ order }` (sin campos Wompi) | Sin cambios respecto a Spec 001 |

### Respuesta de `POST /api/checkout` (`201 Created`)

```json
{
  "order": {
    "id": "uuid",
    "productId": "uuid",
    "amountCents": 2500000,
    "currency": "COP",
    "status": "PENDING",
    "paymentReference": "pv_0123456789abcdef0123456789abcdef"
  },
  "checkout": {
    "url": "https://checkout.wompi.co/p/?public-key=...&currency=COP&amount-in-cents=2500000&reference=pv_...&signature%3Aintegrity=...",
    "publicKey": "pub_test_...",
    "currency": "COP",
    "amountInCents": 2500000,
    "reference": "pv_0123456789abcdef0123456789abcdef",
    "signatureIntegrity": "sha256-hex-64-chars"
  }
}
```

### Respuesta de `POST /api/webhooks/wompi` (`200 OK`)

```json
{ "received": true }
```

### Códigos de error

Formato estándar heredado de Spec 001: `{ "error": { "code": "...", "message": "..." } }`.

| Código | HTTP | Mensaje | Uso en Spec 002 |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Los datos enviados no son válidos. | Cuerpo inválido en checkout, JSON/estructura base de webhook inválida, o discrepancia de `amount_in_cents`/`currency` en `APPROVED` |
| `INVALID_WEBHOOK_SIGNATURE` | 400 | La firma del webhook no es válida. | Falta checksum, `X-Event-Checksum` ≠ `signature.checksum`, `signature.properties` vacío/ruta inexistente/valor no escalar, o checksum SHA-256 inválido |
| `UNAUTHENTICATED` | 401 | Debes iniciar sesión. | Checkout sin sesión válida |
| `PRODUCT_NOT_FOUND` | 404 | Producto no encontrado. | Producto inexistente, `active: false` o `deletedAt !== null` |
| `SERVER_MISCONFIGURED` | 500 | El servicio no está configurado correctamente. | Falta `AUTH_SECRET` (< 32) en checkout, falta `WOMPI_PUBLIC_KEY`/`WOMPI_INTEGRITY_SECRET` en checkout, o falta `WOMPI_EVENTS_SECRET` en webhook |
| `INTERNAL_ERROR` | 500 | Se ha producido un error inesperado. | Fallo inesperado de base de datos o runtime |

### Validación (Zod)

- `checkoutSchema`: `{ productId: z.string().regex(UUID_PATTERN) }` (Zod descarta por defecto
  campos extra como `amountCents`, `priceCents`, `currency`, `userId`).
- `wompiWebhookEnvelopeSchema`: valida que el cuerpo sea un objeto JSON con:
  - `event`: `z.string().min(1)`
  - `data`: `z.record(z.string(), z.unknown())`
  - `timestamp`: `z.union([z.number().finite(), z.string().min(1)]).optional()`
  - `signature`: objeto con `properties: z.array(z.string().min(1))`,
    `checksum: z.string().optional()`, `timestamp: z.union([z.number().finite(), z.string().min(1)]).optional()`.
- `wompiTransactionSchema` (solo cuando `event === "transaction.updated"` tras verificar firma):
  valida `data.transaction` con `id: z.string().min(1)`, `reference: z.string().min(1)`,
  `status: z.string().min(1)`, `amount_in_cents: z.number().int().nonnegative().optional()`,
  `currency: z.string().min(1).optional()`.

## Diseño de seguridad y Wompi

1. **Sin SDK propietario:** toda la criptografía usa `node:crypto` (`createHash`, `randomUUID`,
   `timingSafeEqual`).
2. **Lectura dinámica de variables de entorno:** `getWompiCheckoutConfig()` lee
   `WOMPI_PUBLIC_KEY?.trim()` y `WOMPI_INTEGRITY_SECRET?.trim()`; `getWompiEventsSecret()` lee
   `WOMPI_EVENTS_SECRET?.trim()`. Se evalúan por petición (sin caché en import) y jamás se
   registran ni devuelven secretos privados.
3. **Precio desde el servidor (`COP`):** `createCheckout` consulta el producto en PostgreSQL con
   `where: { id: productId, active: true, deletedAt: null }`. Usa `product.priceCents` como
   `amountCents` de la orden y moneda fija `"COP"`.
4. **Referencia única (`paymentReference`):** generada en el servidor como
   `pv_${randomUUID().replace(/-/g, "")}`.
5. **Firma de integridad del Web Checkout:**
   `SHA-256("${reference}${amountInCents}COP${WOMPI_INTEGRITY_SECRET}")` en hexadecimal en
   minúsculas. La URL se arma con `new URL("https://checkout.wompi.co/p/")` y parámetros
   `public-key`, `currency`, `amount-in-cents`, `reference` y `signature:integrity`.
6. **Verificación dinámica de webhooks (`POST /api/webhooks/wompi`):**
   - No consulta `AUTH_SECRET` ni cookies (independiente de la sesión de usuario).
   - Comprueba primero `WOMPI_EVENTS_SECRET` → `500 SERVER_MISCONFIGURED` antes de leer/validar
     cuerpo o firmas.
   - Acepta checksum desde cabecera `X-Event-Checksum` y/o `signature.checksum`:
     - Si faltan ambos → `400 INVALID_WEBHOOK_SIGNATURE`.
     - Ambos (los presentes) deben cumplir `/^[0-9a-f]{64}$/i`.
     - Si llegan ambos, se comparan en tiempo constante con `timingSafeEqual` tras normalizar a
       minúsculas; si difieren → `400 INVALID_WEBHOOK_SIGNATURE`.
   - Toma la marca de tiempo de `payload.timestamp ?? payload.signature.timestamp` (debe existir).
   - Recorre `signature.properties` (debe ser un arreglo no vacío): para cada ruta `a.b.c`,
     navega `payload.data` segmento a segmento usando `Object.hasOwn` (bloquea prototype
     pollution) y exige que el valor final sea escalar (`string`, `number` finito o `boolean`).
     Si `properties` está vacío, la ruta no existe o el valor no es escalar → `400 INVALID_WEBHOOK_SIGNATURE`.
   - Calcula `SHA-256(values.join("") + String(timestamp) + WOMPI_EVENTS_SECRET)` en hex y lo
     compara contra el checksum recibido usando `timingSafeEqual` sobre buffers de 32 bytes.
7. **Validación de monto/moneda e idempotencia atómica:**
   - Si `event !== "transaction.updated"` o no existe ninguna `Order` con `paymentReference` →
     `200 { received: true }`.
   - Si la orden ya está en estado final (`PAID` o `CANCELED`) → `200 { received: true }`.
   - Si `transaction.status` es `"PENDING"` o cualquier valor fuera de
     `APPROVED | DECLINED | VOIDED | ERROR` → `200 { received: true }` sin mutar.
   - Si `transaction.status === "APPROVED"`: verifica
     `transaction.amount_in_cents === order.amountCents && transaction.currency === "COP"`; si
     discrepan → `400 VALIDATION_ERROR` sin modificar la orden.
   - Mapeo a estado final: `APPROVED` → `PAID`; `DECLINED | VOIDED | ERROR` → `CANCELED`.
   - Actualización atómica en BD:
     `db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: nextStatus, wompiTransactionId: transaction.id } })`.
     - `count === 1`: transición aplicada → `200 { received: true }`.
     - `count === 0`: otra petición concurrente cerró la orden primero → `200 { received: true }`.
     - Error `P2002` (`wompiTransactionId` ya pertenece a otra orden) → se captura sin mutar la
       orden destino y responde `200 { received: true }` (RF-10).

## Modelo de datos y migración Prisma

En `prisma/schema.prisma`, modelo `Order`:

```prisma
  paymentReference   String?     @unique
  wompiTransactionId String?     @unique
```

(sustituyendo `stripeSessionId String? @unique` y `stripeEventId String? @unique`).

- Migración generada con `npx prisma migrate dev --name wompi_payments` seguida de
  `npx prisma generate` (sin editar `prisma/migrations/**` ni `src/generated/prisma/**` a mano).
- Retiro de `stripe`: `npm uninstall stripe` (limpia `package.json` y `package-lock.json` sin
  añadir dependencias).

## Archivos y responsabilidades

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `package.json` (+ lockfile) | Modificar | Retirar la dependencia `stripe` |
| `prisma/schema.prisma` | Modificar | Sustituir campos Stripe por `paymentReference` y `wompiTransactionId` únicos en `Order` |
| `prisma/migrations/*_wompi_payments/` | Generar | Migración SQL generada por Prisma |
| `src/lib/http-errors.ts` | Modificar | Añadir `INVALID_WEBHOOK_SIGNATURE` (`400`) |
| `src/lib/validation.ts` | Modificar | Añadir `checkoutSchema`, `wompiWebhookEnvelopeSchema` y `wompiTransactionSchema` |
| `src/lib/wompi.ts` | Crear | Config Wompi, `generatePaymentReference`, firma SHA-256 de checkout, URL Web Checkout y verificación dinámica de checksum con `timingSafeEqual` |
| `src/lib/checkout.ts` | Crear | Lógica de dominio: validar producto activo/no eliminado, crear `Order` en `PENDING` y construir respuesta del Web Checkout |
| `src/lib/webhooks.ts` | Crear | Lógica de dominio: procesar `transaction.updated`, validar monto/`COP` en `APPROVED`, transición atómica `updateMany` e idempotencia (`P2002`, estados finales) |
| `src/app/api/checkout/route.ts` | Crear | Controller `POST /api/checkout` (precedencia auth → config Wompi → Zod → dominio) |
| `src/app/api/webhooks/wompi/route.ts` | Crear | Controller `POST /api/webhooks/wompi` (precedencia secreto → verificación firma → dominio) |
| `tests/setup.ts` | Modificar | Eliminar `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET` y `WOMPI_EVENTS_SECRET` (retirar `STRIPE_*`) |
| `tests/fakes/db.ts` | Modificar | Cambiar campos de `orders` a `paymentReference`/`wompiTransactionId` y añadir `updateMany` con `assertUnique` |
| `tests/schema.test.ts` | Modificar | Verificar campos Wompi en `schema.prisma` y SQL de migración (`Order_paymentReference_key`, `Order_wompiTransactionId_key`) |
| `tests/harness.test.ts` | Modificar | Verificar nulabilidad y unicidad (`P2002`) de `paymentReference` y `wompiTransactionId` y limpieza de env `WOMPI_*` |
| `tests/orders.test.ts` | Modificar | Sembrar `paymentReference`/`wompiTransactionId` y comprobar que no se exponen en `GET /api/orders` ni `GET /api/orders/[id]` |
| `tests/wompi.test.ts` | Crear | Tests unitarios puros de `src/lib/wompi.ts` |
| `tests/checkout.test.ts` | Crear | Tests de integración herméticos de `POST /api/checkout` |
| `tests/webhooks-wompi.test.ts` | Crear | Tests de integración herméticos de `POST /api/webhooks/wompi` |

## Decisiones con alternativa descartada

1. **Criptografía nativa (`node:crypto`) vs SDK externo de Wompi:** descartado SDK propietario
   por constitución #3, habilidad `wompi-webhooks` y cero dependencias adicionales.
2. **Transición atómica con `db.order.updateMany({ where: { id, status: "PENDING" } })` vs
   `findUnique` + `update` por `id`:** descartado `update` sin condición de estado porque bajo
   webhooks concurrentes podría sobrescribir un estado final; `updateMany` es atómico en BD.
3. **`paymentReference` y `wompiTransactionId` opcionales (`String? @unique`) vs
   `paymentReference` obligatorio (`NOT NULL`):** descartado `NOT NULL` para compatibilidad
   limpia con migraciones sobre filas previas y múltiples `NULL` permitidos por PostgreSQL; el
   endpoint de checkout siempre asigna una referencia única no nula.
4. **Resolución de `signature.properties` con `Object.hasOwn` vs indexación directa `obj[key]`:**
   descartada indexación directa para impedir lecturas del prototipo (`__proto__`, `constructor`,
   `toString`) desde payloads maliciosos.
5. **Aceptar `X-Event-Checksum` y/o `signature.checksum` exigiendo igualdad si llegan ambos vs
   leer solo uno:** descartado leer solo uno porque Wompi envía ambos y exigir coherencia cierra
   vectores de ambigüedad en proxies o pruebas manipuladas.

## Estrategia de tests

- **100% herméticos (Vitest):** `tests/setup.ts` mantiene bloqueados `Socket.prototype.connect`
  y `globalThis.fetch`, reemplaza `src/lib/db.ts` por `tests/fakes/db.ts` y limpia `DATABASE_URL`,
  `AUTH_SECRET` y `WOMPI_*`.
- **Firmas reales en memoria:** los tests generan checksums y firmas SHA-256 válidos e inválidos
  con `node:crypto` y fixtures locales (incluyendo órdenes/campos distintos en
  `signature.properties`).
- **TDD estricto por tarea:** escribir tests primero (salida en rojo), implementar código mínimo,
  verificar `npm test` y `npm run lint` en verde. En T4 añadir `npm run build` y arranque local
  con `npm start`.

## Riesgos y zonas críticas

- **Pagos / Wompi (`src/lib/wompi.ts`, `src/lib/checkout.ts`, `src/lib/webhooks.ts`,
  `src/app/api/checkout/route.ts`, `src/app/api/webhooks/wompi/route.ts`):**
  - *Manipulación de precio/moneda:* mitigado leyendo `priceCents` de BD en checkout y validando
    `amount_in_cents === order.amountCents` y `currency === "COP"` antes de marcar `PAID`.
  - *Suplantación de webhook:* mitigado con `signature.properties` dinámico + `Object.hasOwn` +
    `timingSafeEqual`.
  - *Duplicados y carreras:* mitigado con `updateMany` desde `PENDING` y captura idempotente de
    `P2002`.
- **Autenticación y permisos (`src/app/api/checkout/route.ts`):** delega en `requireAuth` para
  garantizar precedencia `AUTH_SECRET` (`500`) → sesión (`401`) y asociar la orden al actor.
- **Migraciones y esquema (`prisma/schema.prisma`, `prisma/migrations/**`):** los campos de
  Stripe eran reservados sin datos productivos; la migración se genera solo con Prisma CLI.
- **Variables de entorno y secretos (`.env*`):** nunca se leen valores en tests ni se exponen
  `WOMPI_INTEGRITY_SECRET` o `WOMPI_EVENTS_SECRET` en respuestas, URLs ni logs (`unexpectedError`
  solo registra `name` y `code`).

## Desviaciones

Ninguna.

## Cobertura RF ↔ comprobación

| Requisito | Comprobación |
|---|---|
| RF-01 | `tests/schema.test.ts` (esquema + SQL migración `Order_paymentReference_key`, `Order_wompiTransactionId_key`), `tests/harness.test.ts` (`P2002` y `null` múltiples), salida de `npx prisma migrate dev` |
| RF-02 | `tests/checkout.test.ts` (sin cookie, inválida, caducada → 401; `AUTH_SECRET` inválido → 500 antes que 401; `USER` y `ADMIN` permitidos) |
| RF-03 | `tests/checkout.test.ts` (201, orden `PENDING` en BD con `userId` de sesión, `priceCents` de BD en `COP`, `paymentReference` único, ignora precio/moneda/usuario del cliente) |
| RF-04 | `tests/checkout.test.ts` (`productId` ausente/no UUID → 400; producto inexistente, `active: false` o `deletedAt` no nulo → 404; sin crear orden) |
| RF-05 | `tests/wompi.test.ts` y `tests/checkout.test.ts` (SHA-256 `reference + amountInCents + "COP" + WOMPI_INTEGRITY_SECRET`, URL `https://checkout.wompi.co/p/?...`, solo `WOMPI_PUBLIC_KEY` expuesto) |
| RF-06 | `tests/checkout.test.ts` (`WOMPI_PUBLIC_KEY`/`WOMPI_INTEGRITY_SECRET` ausentes → 500 antes que 400/404) y `tests/webhooks-wompi.test.ts` (`WOMPI_EVENTS_SECRET` ausente → 500 antes que 400; operativo sin `AUTH_SECRET`) |
| RF-07 | `tests/wompi.test.ts` y `tests/webhooks-wompi.test.ts` (`signature.properties` dinámico en distintos órdenes, vacío/ruta inexistente/no escalar/prototype pollution → 400, falta firma o `X-Event-Checksum` ≠ `signature.checksum` → 400, checksum alterado → 400) |
| RF-08 | `tests/webhooks-wompi.test.ts` (evento ≠ `transaction.updated` → 200 sin mutar; referencia inexistente → 200 sin mutar) |
| RF-09 | `tests/webhooks-wompi.test.ts` (`APPROVED` válido → `PAID` + `wompiTransactionId`; `APPROVED` con monto o moneda distintos → 400 sin mutar; `DECLINED`/`VOIDED`/`ERROR` → `CANCELED`; `PENDING` y estado desconocido → 200 sin mutar) |
| RF-10 | `tests/webhooks-wompi.test.ts` (reenvío repetido, evento sobre orden ya `PAID`/`CANCELED`, `wompiTransactionId` ya usado en otra orden → 200 idempotente sin mutar ni 500) |
| RF-11 | `tests/orders.test.ts` (`GET /api/orders` y `GET /api/orders/[id]` para `USER` y `ADMIN` omiten `paymentReference` y `wompiTransactionId`) |
| RF-12 | `tests/harness.test.ts` (red bloqueada, env `WOMPI_*` limpias) y ejecución completa de `npm test` sin red ni BD |
| RNF-01 | `tests/checkout.test.ts` y `tests/webhooks-wompi.test.ts` (respuestas, URLs y `console.error` sin `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `AUTH_SECRET`) |
| RNF-02 | `src/lib/wompi.ts` (`timingSafeEqual` en comparación de checksums) + `tests/wompi.test.ts` |
| RNF-03 | `tests/checkout.test.ts` y `tests/webhooks-wompi.test.ts` (validación Zod en entradas, mensajes en español, campos en inglés) |
| RNF-04 | `package.json` sin `stripe` ni SDKs de Wompi; `npm test` hermético |
