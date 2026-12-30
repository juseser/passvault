@AGENTS.md

## Adaptación a Claude Code

- El método SDD, la constitución y la memoria viven en `AGENTS.md`, `docs/constitution.md` y
  `MEMORY.md` (fuente única de verdad; no los dupliques aquí).
- Inicia el flujo en la sesión principal invocando `/coordinator`.
- Subagentes disponibles en `.claude/agents/`: `planner`, `implementer` y `reviewer` (con la
  skill `sdd` precargada).
- Los subagentes no invocan otros subagentes ni aprueban puertas: todo vuelve a la sesión
  principal (`/coordinator`), que para en cada puerta humana y entrega el cierre mínimo con
  evidencia.
