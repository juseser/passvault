---
name: wompi-webhooks
description: Reglas críticas para implementar y auditar Wompi Colombia (Web Checkout con firma de integridad SHA-256 y webhooks transaction.updated con verificación de checksum e idempotencia) en Next.js App Router + Prisma sin tocar servicios reales en tests.
---

# Wompi Colombia — Checkout y Webhooks (PassVault)

Aplica estas reglas en cualquier ruta, servicio o test que toque pagos o webhooks de Wompi:

1. **Sin SDK propietario:** usa `node:crypto` nativo (SHA-256 + `timingSafeEqual`) y `fetch` si aplica. No añadas SDKs de terceros innecesarios.
2. **Precio siempre desde el servidor (`COP` en centavos):** al crear una orden de checkout, consulta el producto activo (`active: true`, `deletedAt: null`) en PostgreSQL y usa `priceCents` de la BD (moneda `COP`). Nunca confíes en montos ni precios enviados por el cliente.
3. **Firma de integridad del Web Checkout (SHA-256):**
   - Genera una referencia única por orden (`paymentReference`).
   - Concatena en orden estricto sin separadores:
     `reference + amountInCents + "COP" + WOMPI_INTEGRITY_SECRET` (si hay fecha de expiración, va justo antes de `WOMPI_INTEGRITY_SECRET`).
   - Calcula el hash hexadecimal SHA-256 en el servidor y devuelve los parámetros/URL del checkout (`https://checkout.wompi.co/p/?...`) junto con `WOMPI_PUBLIC_KEY`. Jamás expongas `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET` ni `WOMPI_PRIVATE_KEY` al cliente.
4. **Verificación de checksum en `POST /api/webhooks/wompi`:**
   - Lee dinámicamente el arreglo `signature.properties` del payload (nunca lo hardcodees, porque varía según el evento).
   - Extrae los valores de `data` en ese orden exacto, concatena sin separadores + `signature.timestamp` (o `timestamp`) + `WOMPI_EVENTS_SECRET`, y calcula `SHA-256` en hexadecimal.
   - Compara en tiempo constante (`crypto.timingSafeEqual`) contra el header `X-Event-Checksum` (o `signature.checksum`). Si falta `WOMPI_EVENTS_SECRET` → `500` sin filtrar secretos; si falta firma o no coincide → `400`.
5. **Idempotencia y transiciones de estado:**
   - Solo procesa `transaction.updated`; otros eventos responden `200` sin mutar datos.
   - Mapeo: `APPROVED` → `PAID`; `DECLINED`, `VOIDED`, `ERROR` → `CANCELED`; `PENDING` → sin cambio.
   - Registra `wompiTransactionId` (único) y realiza la transición atómicamente desde `PENDING`. Si llega un evento repetido o la orden ya está en estado final (`PAID`/`CANCELED`), responde `200` sin duplicar efectos ni lanzar `500`.
6. **Tests 100% herméticos:** en Vitest, nunca hagas llamadas reales a Wompi; genera las firmas SHA-256 válidas e inválidas en memoria con `node:crypto` y fixtures locales.
