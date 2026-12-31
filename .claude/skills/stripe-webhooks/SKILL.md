---
name: stripe-webhooks
description: Reglas críticas para implementar y auditar Stripe Checkout y webhooks idempotentes en Next.js App Router + Prisma sin tocar servicios reales en tests.
---

# Stripe Checkout y Webhooks (PassVault)

Aplica estas reglas en cualquier ruta, servicio o test que toque pagos o webhooks de Stripe:

1. **Cuerpo crudo obligatorio:** en `POST /api/webhooks/stripe`, lee siempre `await request.text()` antes de validar. Nunca uses `request.json()` ni parsees antes de verificar la firma.
2. **Verificación de firma criptográfica:** exige el header `stripe-signature` y valida con `stripe.webhooks.constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET)`. Si falta `STRIPE_WEBHOOK_SECRET` → `500` sin filtrar secretos; si falta firma o es inválida → `400`.
3. **Precio siempre desde el servidor:** al crear una sesión de Checkout, consulta el producto activo (`active: true`, `deletedAt: null`) en PostgreSQL y toma `priceCents` de la BD. Nunca confíes en precios o montos enviados por el cliente.
4. **Idempotencia obligatoria:** guarda `stripeEventId` (único en `Order`) al marcar `PAID` y haz la transición de forma atómica (`PENDING` → `PAID`). Si llega un evento ya procesado (`stripeEventId` repetido o la orden ya está `PAID`), responde `200` sin duplicar efectos ni lanzar `500`.
5. **Eventos no manejados:** otros tipos de eventos de Stripe deben responder `200` de forma segura sin mutar datos.
6. **Secretos y tests herméticos:** `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` solo viven en servidor (jamás en cliente ni logs). En Vitest, nunca hagas llamadas reales a Stripe: usa dobles/fixtures y firmas generadas en memoria (`stripe.webhooks.generateTestHeaderString`).
