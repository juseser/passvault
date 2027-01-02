# Tareas 002 — Pagos con Wompi Colombia

Estado: aprobado

Orden estricto, una tarea por sesión (máximo 4 tareas). En cada una: tests primero (se pega la
salida en rojo), código, `npm test` en verde con salida literal pegada, `npm run lint` en
verde, marcar y parar. Detalle técnico en `plan.md`.

- [x] **T1. Migración de esquema a Wompi (`COP`), retiro de `stripe` y adaptación de dobles/tests base.** RF-01, RF-11, RF-12
  - Alcance: retirar `stripe` de `package.json` (y lockfile), sustituir `stripeSessionId` y
    `stripeEventId` por `paymentReference` y `wompiTransactionId` (opcionales, únicos) en
    `prisma/schema.prisma`, generar/aplicar migración `npx prisma migrate dev --name wompi_payments`
    y `npx prisma generate`, actualizar `tests/setup.ts` (`WOMPI_*`), `tests/fakes/db.ts`
    (campos Wompi + `updateMany` con `assertUnique`), `tests/schema.test.ts`,
    `tests/harness.test.ts` y `tests/orders.test.ts` (omisión de campos Wompi).
  - Requiere: PostgreSQL local activo y `DATABASE_URL` configurada por el usuario.
  - Hecho cuando: los tests actualizados fallan en rojo antes del cambio; tras aplicar cambios
    y migración, `npm test` y `npm run lint` pasan con salida literal; se pega la salida de
    `npx prisma migrate dev`; `package.json` no contiene `stripe`; y el SQL generado contiene
    `Order_paymentReference_key` y `Order_wompiTransactionId_key`.

- [x] **T2. Módulo puro de Wompi, errores y validaciones Zod.** RF-05, RF-06, RF-07, RF-12
  - Alcance: `src/lib/wompi.ts` (lectura de configuración `WOMPI_*`, generación de
    `paymentReference`, firma SHA-256 de checkout, construcción de URL Web Checkout y
    verificación dinámica de webhooks por `signature.properties` + `Object.hasOwn` +
    `timingSafeEqual`), `src/lib/http-errors.ts` (`INVALID_WEBHOOK_SIGNATURE`),
    `src/lib/validation.ts` (`checkoutSchema`, `wompiWebhookEnvelopeSchema`,
    `wompiTransactionSchema`) y `tests/wompi.test.ts`.
  - Hecho cuando: `tests/wompi.test.ts` falla en rojo primero y luego pasa con salida literal
    cubriendo firma de integridad, URL Web Checkout, `signature.properties` en distintos
    órdenes, rechazo de `properties` vacío/ruta inexistente/valor no escalar/prototype
    pollution, discrepancia entre `X-Event-Checksum` y `signature.checksum`, comparación en
    tiempo constante y secretos faltantes; `npm test` y `npm run lint` en verde.

- [x] **T3. Endpoint `POST /api/checkout` (orden `PENDING` desde BD y Web Checkout).** RF-02, RF-03, RF-04, RF-05, RF-06, RF-12
  - Alcance: `src/lib/checkout.ts`, `src/app/api/checkout/route.ts` y `tests/checkout.test.ts`.
  - Hecho cuando: `tests/checkout.test.ts` falla en rojo primero y luego pasa con salida
    literal cubriendo precedencia `AUTH_SECRET` (`500`) → sesión (`401`) → secretos Wompi
    (`500`) → cuerpo inválido (`400`) → producto inexistente/inactivo/eliminado (`404`),
    creación de `Order` en `PENDING` con `priceCents` de BD en `COP` para `USER` y `ADMIN`
    ignorando precio/moneda/usuario del cliente, firma SHA-256 verificable y cero exposición
    de secretos en respuesta o logs; `npm test` y `npm run lint` en verde.

- [x] **T4. Endpoint `POST /api/webhooks/wompi` (idempotente) y cierre con verificación final.** RF-06, RF-07, RF-08, RF-09, RF-10, RF-11, RF-12
  - Alcance: `src/lib/webhooks.ts`, `src/app/api/webhooks/wompi/route.ts`,
    `tests/webhooks-wompi.test.ts` y gates finales de calidad y despliegue local.
  - Hecho cuando: `tests/webhooks-wompi.test.ts` falla en rojo primero y luego pasa con salida
    literal cubriendo independencia de `AUTH_SECRET`, `WOMPI_EVENTS_SECRET` ausente (`500`
    antes que `400`), firma/payload inválidos (`400`), evento distinto de
    `transaction.updated` y referencia inexistente (`200`), `APPROVED` con monto/`COP` válidos
    (`PAID`) y discrepantes (`400` sin mutar), `DECLINED`/`VOIDED`/`ERROR` (`CANCELED`),
    `PENDING` y estado desconocido (`200` sin mutar), reenvíos/estados finales/`wompiTransactionId`
    ya asociado a otra orden (`200` idempotente sin `500`); `npm test`, `npm run lint` y
    `npm run build` en verde con salida literal; y arranque local (`npm start`) verificado y
    detenido con salida literal.

Después de T4: auditoría del `reviewer` (con foco en zonas críticas: pagos/Wompi, auth,
migración y secretos) y cierre con evidencia.
