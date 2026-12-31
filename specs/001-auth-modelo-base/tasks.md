# Tareas 001 — Modelo base, autenticación y control de acceso

Estado: aprobado

Orden estricto, una tarea por sesión. En cada una: tests primero (se pega la salida en rojo),
código, `npx vitest run` en verde con salida literal pegada, `npm run lint` en verde, marcar y
parar. Detalle en `plan.md`.

- [x] **T1. Base de pruebas, esquema y migración.** RF-01 a RF-05, RF-44, RF-68
  - Alcance: `vitest.config.mts`, script `test`, `tests/setup.ts`, `tests/fakes/db.ts`, test de
    texto del esquema, modelos y generador, `tsconfig.json`, `src/lib/db.ts`, migración `init`
    con `npx prisma migrate dev`, `npx prisma generate`.
  - Requiere: PostgreSQL local activo y `DATABASE_URL` configurada por el usuario.
  - Hecho cuando: `npm test` pasa (salida literal) sin red ni base; la salida de la migración
    está pegada y el SQL generado contiene las FK y los cuatro índices únicos.

- [x] **T2. Registro, inicio y cierre de sesión.** RF-06 a RF-21, RF-43, RF-47 a RF-50,
  RF-52 a RF-54, RF-62, RF-66, RF-69 a RF-72 (RF-72: correo)
  - Alcance: `password`, `session`, `users`, `validation`, `http-errors` y las tres rutas de
    `/api/auth`.
  - Hecho cuando: pasan `auth-register`, `auth-login`, `auth-logout` y `session` (salida
    literal), incluidos secreto de 31 y 32 caracteres, caducidad a los 7 días, hash señuelo y
    U+0000 en el correo (400 en registro y login).

- [ ] **T3. Control de acceso y promoción de ADMIN.** RF-22 a RF-25, RF-51 a RF-57
  - Alcance: `guard`, `src/lib/promote-admin.ts`, `scripts/promote-admin.ts`, script
    `promote-admin`.
  - Hecho cuando: pasan `guard` y `promote-admin` (salida literal) y, contra la base local,
    el comando sale con 0 para una cuenta registrada (dos veces seguidas) y con 1 sin argumento
    y con un correo inexistente (salidas pegadas, sin secretos).

- [ ] **T4. Gestión de productos.** RF-26 a RF-35, RF-43, RF-45, RF-58 a RF-61, RF-63, RF-66,
  RF-67, RF-72 (productos)
  - Alcance: `src/lib/products.ts`, `/api/products` y `/api/products/[id]`.
  - Hecho cuando: pasa `products` (salida literal), con precedencia 500/401/403/400/404/409,
    máximos, `P2002` a 409 y U+0000 en `name`, `description` y `slug` a 400.

- [ ] **T5. Consulta de órdenes y cierre.** RF-36 a RF-43, RF-46, RF-64 a RF-67
  - Alcance: `src/lib/orders.ts`, `/api/orders` y `/api/orders/[id]`; comprobaciones finales.
  - Hecho cuando: pasa `orders` (salida literal); `npm test`, `npm run lint` y
    `npm run build` en verde con salida literal y las rutas `GET` de la API como dinámicas;
    tras `npm start`, el servidor arranca y queda listo (salida pegada y servidor detenido).

Después de T5: auditoría del `reviewer` y cierre con evidencia.
