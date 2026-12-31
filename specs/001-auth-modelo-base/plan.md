# Plan 001 — Modelo base, autenticación y control de acceso

Estado: aprobado

## Contexto real

- No existen `src/app/api/`, `src/lib/`, tests ni modelos; `prisma/schema.prisma` solo tiene
  generador y datasource. `prisma.config.ts` carga `.env` con `dotenv` (motor `classic`).
- `package.json` no tiene script `test`. Todas las dependencias necesarias ya están: **ninguna
  nueva**.
- `next.config.ts` activa `cacheComponents` (no se toca). Según
  `node_modules/next/dist/docs/app/getting-started/route-handlers.md`: un `GET` que no accede a
  datos de la petición **se prerenderiza en el build**; no se admite `export const dynamic`;
  `params` es una promesa; un método no definido da 405 automático.

## Contrato de la API

JSON en UTF-8. Fechas en ISO 8601. Los campos no listados en el cuerpo se ignoran.

| Método y ruta | Acceso | Cuerpo | Éxito | Errores |
|---|---|---|---|---|
| `POST /api/auth/register` | público | `{email, password}` | 201 `{user}` | 400, 409, 500 |
| `POST /api/auth/login` | público | `{email, password}` | 200 `{user}` + cookie | 500, 400, 401 |
| `POST /api/auth/logout` | público | ninguno | 200 `{ok: true}` + borra cookie | 500 |
| `GET /api/products` | ADMIN | — | 200 `{products: Product[]}` | 500, 401, 403 |
| `POST /api/products` | ADMIN | `{name, slug, description, priceCents, active?}` | 201 `{product}` | 500, 401, 403, 400, 409 |
| `PATCH /api/products/[id]` | ADMIN | al menos uno de los cinco campos | 200 `{product}` | 500, 401, 403, 400, 404, 409 |
| `GET /api/orders` | sesión | — | 200 `{orders: Order[]}` | 500, 401 |
| `GET /api/orders/[id]` | sesión | — | 200 `{order}` | 500, 401, 404 |

Objetos devueltos (lista cerrada):

- `user`: `id`, `email`, `role`.
- `Product`: `id`, `name`, `slug`, `description`, `priceCents`, `active`, `createdAt`,
  `updatedAt`.
- `Order`: `id`, `userId`, `productId`, `productName`, `amountCents`, `status`, `createdAt`,
  `updatedAt`; solo para `ADMIN`, además `userEmail`.

Error: `{"error": {"code": "VALIDATION_ERROR", "message": "Los datos enviados no son válidos."}}`

| Código | HTTP | Mensaje |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Los datos enviados no son válidos. |
| `UNAUTHENTICATED` | 401 | Debes iniciar sesión. |
| `INVALID_CREDENTIALS` | 401 | Correo o contraseña incorrectos. |
| `FORBIDDEN` | 403 | No tienes permiso para esta operación. |
| `PRODUCT_NOT_FOUND` | 404 | Producto no encontrado. |
| `ORDER_NOT_FOUND` | 404 | Orden no encontrada. |
| `EMAIL_TAKEN` | 409 | Ese correo ya está registrado. |
| `SLUG_TAKEN` | 409 | Ese identificador de producto ya existe. |
| `SERVER_MISCONFIGURED` | 500 | El servicio no está configurado correctamente. |
| `INTERNAL_ERROR` | 500 | Se ha producido un error inesperado. |

Validación (Zod):

- Correo: recortar, minúsculas, máximo 254, `^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$`.
- Contraseña: sin recortar; registro 8 a 128; login hasta 128.
- `name` 1 a 200 y `description` 1 a 5000, tras recortar. `slug` `^[a-z0-9-]{1,100}$` (solo
  ASCII). `priceCents` entero 1 a 99999999. `active` booleano. `null` no es válido.
- Las longitudes se cuentan como `string.length`.
- Correo (registro y login), `name`, `description` y `slug` rechazan U+0000 con
  `VALIDATION_ERROR` (RF-72); ni el recorte ni la expresión del correo lo excluyen por sí solos.
  La contraseña queda fuera: no se persiste en claro.
- Cuerpo que no sea un objeto JSON: 400.
- `id` de ruta: UUID; otro formato responde 404.

## Diseño de seguridad

**scrypt** (`node:crypto`): N=32768, r=8, p=3, `maxmem` 64 MiB, sal aleatoria de 16 bytes,
clave de 64 bytes. Se guarda `scrypt$N$r$p$sal$hash` (base64url). Comparación con
`timingSafeEqual`. En login sin cuenta se verifica contra un hash señuelo con los mismos
parámetros (RF-49).

**Cookie** `pv_session` = `base64url(payload).base64url(HMAC-SHA256(payload, AUTH_SECRET))`, con
`payload = {sub, iat, exp}` en segundos y `exp = iat + 604800`. Sin rol: se lee de la base en
cada petición. Opciones: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=604800`, `Secure` si
`NODE_ENV=production`. La firma se compara en tiempo constante antes de interpretar el
payload; caducada si `ahora >= exp`. El cierre de sesión la reescribe con `Max-Age=0`.

**AUTH_SECRET:** válido si existe y tiene 32 caracteres o más; se comprueba por petición, no al
importar. Registro y cierre de sesión no lo consultan.

**Orden en un handler protegido:** leer la cookie de `request.cookies` (fuera de `try`) →
secreto (500) → firma y caducidad (401) → cuenta existente (401) → rol (403) → cuerpo (400) →
existencia y propiedad (404) → escritura (409 ante `P2002`). En login: secreto → cuerpo →
credenciales.

Leer la cookie primero no comprueba nada: marca el `GET` como dinámico. Sin ello, el 500 por
secreto podría quedar prerenderizado. Va fuera de `try` para no capturar la interrupción que
usa Next durante el prerenderizado.

Los registros solo incluyen nombre o código del error; nunca cuerpos, cookies ni objetos de
error completos.

## Modelo de datos y migración

| Modelo | Campos y restricciones |
|---|---|
| `Role` | `USER`, `ADMIN` |
| `OrderStatus` | `PENDING`, `PAID`, `CANCELED` |
| `User` | `id` UUID PK; `email` único; `passwordHash`; `role` por defecto `USER`; `createdAt`; `updatedAt` |
| `Product` | `id` UUID PK; `name`; `slug` único; `description`; `priceCents` Int; `active` por defecto `false`; `deletedAt?`; `createdAt`; `updatedAt` |
| `Order` | `id` UUID PK; `userId` y `productId` obligatorios, FK con `onDelete: Restrict`; `amountCents` Int; `status` por defecto `PENDING`; `stripeSessionId?` único; `stripeEventId?` único; `createdAt`; `updatedAt` |

Índices de `Order`: `(userId, createdAt)`, `createdAt`, `productId`. PostgreSQL admite varios
`NULL` en un índice único.

Migración inicial: `npx prisma migrate dev --name init` contra la base local del usuario, que
configura `DATABASE_URL`. Nunca se escribe ni edita a mano. Si Prisma pide reiniciar la base o
falla la conexión, se para y se pregunta. Después, `npx prisma generate`.

## Comando de promoción

`npm run promote-admin -- correo@ejemplo.com`, definido como
`node --experimental-transform-types --env-file-if-exists=.env scripts/promote-admin.ts`.

- Normaliza el correo, promueve, es idempotente; sale con 0 si tiene éxito y con 1 ante
  cualquier error.
- Para que Node ejecute el cliente generado: `importFileExtension = "ts"` en el generador y
  `allowImportingTsExtensions` en `tsconfig.json`. Los módulos que alcanza el script usan
  importaciones relativas con extensión `.ts` (Node no resuelve `@/`).

## Archivos y responsabilidades

| Archivo | Responsabilidad |
|---|---|
| `package.json` | Scripts `test` (`vitest run`) y `promote-admin` |
| `vitest.config.mts`, `tests/setup.ts`, `tests/fakes/db.ts` | Entorno Node, alias `@`, doble en memoria, red bloqueada |
| `prisma/schema.prisma`, `tsconfig.json` | Modelos, generador y ajuste de importaciones |
| `src/lib/db.ts` | Cliente Prisma único |
| `src/lib/auth/{password,session,guard}.ts` | Hash, cookie firmada, sesión y rol |
| `src/lib/{users,products,orders}.ts` | Dominio, acceso a datos y selección de campos |
| `src/lib/validation.ts`, `src/lib/http-errors.ts` | Esquemas Zod y formato de error |
| `src/lib/promote-admin.ts`, `scripts/promote-admin.ts` | Lógica comprobable y entrada de consola |
| `src/app/api/**/route.ts` | Controladores de la tabla de contrato |
| `tests/*.test.ts` | Comprobaciones por área |

## Decisiones

| Decisión | Alternativa descartada |
|---|---|
| Doble en memoria que sustituye `src/lib/db` | Base de datos de test: la spec la excluye |
| Ejecución nativa de TypeScript en Node para el comando | `tsx` (dependencia nueva); usar `vite` sin declararlo |
| `request.cookies` y cookies sobre la respuesta | `cookies()` de `next/headers`: obliga a simularlo en pruebas |
| Comprobación en cada handler mediante `guard` | `proxy` global: separa la autorización de la operación |
| IDs UUID | Enteros correlativos: enumerables |
| scrypt N=32768, p=3 | N=131072: 128 MiB por intento sin límite de intentos |
| `onDelete: Restrict` | Cascada: borraría órdenes |

## Estrategia de tests

Tests primero en cada tarea, en rojo por el motivo esperado. Los handlers se invocan con
`NextRequest`, sin servidor. El doble reproduce `P2002` para probar la respuesta 409; **no
demuestra** las restricciones. El tiempo se controla con relojes falsos y el secreto con
variables simuladas. La suite no carga `.env*` ni usa red.

**Revisión de esquema y migración** (RF-01 a RF-05, parte de almacenamiento de RF-11, RF-33 y
RF-61): el `reviewer` verifica en `schema.prisma` y en el SQL generado el enum `Role` no nulo,
las FK obligatorias y los índices únicos de `email`, `slug`, `stripeSessionId` y
`stripeEventId`. Un test que lee esos archivos como texto ayuda a detectar regresiones.

**RNF:** RNF-01 tests de cuerpos y registros más revisión; RNF-02 y RNF-03 tests de contrato
más revisión; RNF-04 tests de rol y propiedad.

**Arranque local:** se cumple cuando, tras `npm run build`, `npm start` hace que **el servidor
arranque y quede listo** (se pega la salida y se detiene). El build debe listar como dinámicas
las rutas `GET` de la API.

## Riesgos y zonas críticas

| Riesgo | Mitigación |
|---|---|
| **Auth/permisos** (`src/lib/auth/**`, `src/app/api/auth/**`, handlers protegidos) | Tests por rol; revisión humana con líneas exactas |
| **Migración/esquema** (`prisma/**`) | Generada por Prisma; base vacía o confirmación antes de reiniciar |
| **Secretos `.env*`** | No se leen ni imprimen; solo los cargan las herramientas en ejecución |
| El cliente generado no carga en Node sin empaquetador | T3 lo prueba contra la base local; si falla, desviación y consulta antes de cambiar de enfoque |
| `--experimental-transform-types` cambia en versiones mayores de Node | Fijado a Node 24 |
| Fallos que solo aparecen con base real | Riesgo aceptado en la spec |
| CSRF | `SameSite=Lax` y ningún cambio de datos por `GET` |

Pagos/Stripe no se toca (solo dos columnas reservadas). `next.config.ts` no se modifica.

## Cobertura RF ↔ comprobación

T = test automático; R = revisión de esquema/migración o código; M = comprobación manual.

| RF | Tarea | Comprobación |
|---|---|---|
| RF-01 a RF-05 | T1 | R (+ test de texto del esquema) |
| RF-44, RF-68 | T1 | T: `npm test` sin red ni base |
| RF-06 a RF-12, RF-47, RF-48, RF-69 | T2 | T: `auth-register` (RF-11 concurrencia: R) |
| RF-13 a RF-16, RF-49, RF-50 | T2 | T: `auth-login`, `session` |
| RF-17 a RF-21 | T2 | T: `session`, `auth-logout` |
| RF-52 a RF-54 | T2, T3 | T: login y `guard` |
| RF-70, RF-71 | T2 | T: registro y cierre sin secreto |
| RF-62 | T2 | T: cuerpo exacto |
| RF-22, RF-23, RF-51 | T3 | T: `guard` |
| RF-24, RF-25, RF-55 a RF-57 | T3 | T: `promote-admin`; M: ejecución contra la base local |
| RF-26 a RF-35, RF-45, RF-58 a RF-60, RF-63 | T4 | T: `products` |
| RF-61 | T4 | T: `P2002` a 409; R: índice único |
| RF-36 a RF-41, RF-46, RF-64, RF-65 | T5 | T: `orders` |
| RF-42 | T5 | T: sin export `DELETE`; R |
| RF-43, RF-66, RF-67 | T2, T4, T5 | T: forma, precedencia e id mal formado |
| RF-72 | T2, T4 | T: U+0000 responde 400 en `auth-register`, `auth-login` (T2) y `products` (T4) |

## Desviaciones

Ninguna.
