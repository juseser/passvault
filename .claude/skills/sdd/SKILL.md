---
name: sdd
description: Metodología Spec-Driven Development para PassVault: escribir specs en EARS, planes, tareas, implementar una tarea por vez, auditar puntos ciegos y cerrar con evidencia.
---

# Spec-Driven Development (SDD)

## Flujo

Constitución → Spec → Clarificación → Plan → Tareas → Implementación → Validación y auditoría
→ Cierre con evidencia.

- Nunca pases a la siguiente fase sin aprobación explícita del usuario.
- Si algo no está en la spec, no se implementa. Si falta una decisión, para y pregunta.
- Un cambio de requisitos empieza por `spec.md`, luego plan/tareas y por último código.
- Cada spec vive en `specs/NNN-nombre/` con `spec.md`, `plan.md` y `tasks.md`.

## Plantilla de spec

```markdown
# Spec NNN — <nombre>
Estado: borrador | aprobada | completada

## Objetivo
## Alcance
## Requisitos funcionales (EARS)
**RF-01** — CUANDO ..., EL SISTEMA DEBE ...
## Requisitos no funcionales
## Casos límite
| Caso | Comportamiento | RF |
## Fuera de alcance
## Criterios de finalización
## Decisiones delegadas al plan
```

La spec describe el QUÉ y el POR QUÉ. Nada de stack, arquitectura ni nombres de archivos.

## Requisitos en EARS (español)

- `EL SISTEMA DEBE ...` (ubicuo)
- `CUANDO ..., EL SISTEMA DEBE ...` (evento)
- `MIENTRAS ..., EL SISTEMA DEBE ...` (estado)
- `SI ..., ENTONCES EL SISTEMA DEBE ...` (no deseado)
- `DONDE ..., EL SISTEMA DEBE ...` (opcional)

Cada RF debe ser atómico y verificable: nada de «rápido», «bonito» o «fácil» sin criterio.
No mezcles dos comportamientos con «y». No incluyas implementación.

## Plan

Archivos y responsabilidades · contratos · decisiones con alternativa descartada · estrategia
de tests · riesgos (incluyendo zonas críticas) · `## Desviaciones` al final · cobertura RF.

## Tareas

- [ ] **Tn. <título>.** RF-x, RF-y
- Hecho cuando: <comprobación observable>.

Máximo 10 tareas, 20–30 min cada una, en orden de dependencia.

## Implementación

Una tarea cada vez: tests primero (en rojo), después el código, `npx vitest run` en verde,
marcar la tarea y parar.

## Validación y auditoría de puntos ciegos

Recorre RF por RF, ejecuta las comprobaciones, revisa contratos y desviaciones, y audita:
- Seguridad/auth/permisos y verificación de checksum SHA-256 en webhooks de Wompi.
- Fugas de credenciales o variables privadas al cliente/logs.
- Manejo de errores, condiciones de carrera e idempotencia.
- Consultas Prisma/SQL lentas (N+1) y regresiones en módulos existentes.
- Zonas críticas tocadas (pagos/Wompi, auth/permisos, migraciones/borrados DB, `.env*`) con
  `archivo:líneas` para revisión rápida.

Empieza con `VEREDICTO: APROBADO` o `VEREDICTO: CAMBIOS NECESARIOS`. Un test omitido no es
verde.

## Cierre con evidencia

`Estado: completada`; criterios marcados o justificados; plan y código coincidentes o
desviaciones registradas; `MEMORY.md` actualizado; resumen ejecutivo (~5 líneas) con archivos
modificados, salida de gates, auditoría del `reviewer`, zonas críticas tocadas y qué probar.
