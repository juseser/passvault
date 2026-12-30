# Specs

Cada spec es una rebanada vertical y vive en `specs/NNN-nombre/`:

```text
specs/NNN-nombre/
├── spec.md    # qué y porqué; RF en EARS, RNF, casos límite, fuera de alcance, criterios
├── plan.md    # cómo; contexto, contratos, archivos, tests, riesgos, desviaciones
└── tasks.md   # orden estricto; una tarea por sesión, con RF y «hecho cuando»
```

Reglas:

- `NNN` es el siguiente número libre (001, 002…).
- El planner escribe solo dentro de `specs/`; no toca código.
- No se escribe `plan.md` ni `tasks.md` hasta que la spec esté aprobada.
- Cada tarea se implementa en una sesión y se cierra con la salida literal de
  `npx vitest run`.
- Los cambios que no tocan comportamiento, contrato, datos ni integración van por carril
  rápido y se registran en `spec.md`/`tasks.md` o en `MEMORY.md`.
- Un cambio de requisitos empieza por `spec.md` y enseña el diff antes de tocar plan, tareas
  o código.
- Si la tarea toca despliegue, incluye el gate que corresponda en `tasks.md`
  (`npm run build && npm start`).
- Proyecto nuevo inicializado con Next.js + Prisma + Vitest: la configuración inicial que falte
  (por ejemplo, `vitest.config.mts`, script `"test"` en `package.json` y el primer esquema de
  Prisma) se incluye como primera tarea (T1) de la Spec 001.

Primera spec: abre `claude` en esta carpeta, invoca `/coordinator` y pásale la petición.
