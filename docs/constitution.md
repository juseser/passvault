# Constitución de PassVault

Principios innegociables. Toda spec, plan y tarea debe cumplirlos.

1. **Contrato primero:** payloads de API (`src/app/api/**/route.ts`), validaciones Zod y
   respuestas HTTP. Cambiarlos requiere spec aprobada y una comprobación de contrato
   (`src/app/api/**` + tests en Vitest).
2. **Tests herméticos:** `npx vitest run` debe pasar sin red y sin tocar servicios reales.
   Wompi y la base de datos se prueban con fixtures/mocks herméticos o una DB de test aislada.
3. **Integraciones como borde:** Wompi Colombia (Web Checkout y webhooks) y PostgreSQL
   (Prisma). La lógica pura se prueba con fixtures; ninguna prueba automática debe escribir en
   servicios reales ni efectuar cobros reales.
4. **Datos:** PostgreSQL mediante Prisma 6 (`prisma/schema.prisma`, cliente en
   `src/generated/prisma`). Las migraciones se generan con `npx prisma migrate dev` y no se
   editan a mano. Productos con órdenes pagadas nunca se borran físicamente (soft-delete).
5. **Secretos:** `.env*` (`DATABASE_URL`, `AUTH_SECRET`, `WOMPI_PUBLIC_KEY`,
   `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`). No se leen valores, no se imprimen en
   logs, no se exponen secretos privados al cliente ni se commitean.
6. **Separación:** MVC adaptado a App Router (`src/lib/` = Model/dominio, `src/app/api/` =
   Controller con Zod, `src/app/**/page.tsx` + `src/components/` = View).
7. **Idioma:** código, tipos, rutas y esquema de BD en inglés (`en`); UI, mensajes de usuario,
   specs (EARS) y documentación en español (`es`).
8. **Puertas de calidad:** `npx vitest run`, `npm run lint` y `npm run build` en verde con
   salida literal antes de cerrar.
9. **Trazabilidad:** cada RF tiene una comprobación asociada. Nada implementado que no esté en
   la spec; nada en la spec sin evidencia al cerrar.
10. **Carril rápido:** docs, comentarios, textos de UI y estilos presentacionales sin cambio de
    comportamiento ni contrato, y mensajes de log sin cambio de contrato. Si toca
    comportamiento, contrato, datos o integración, es spec.
11. **Despliegue:** compilación y arranque local verificables (`npm run build && npm start`);
    sin plataforma de despliegue fija aún.
