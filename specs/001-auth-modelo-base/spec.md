# Spec 001 — Modelo base, autenticación y control de acceso

Estado: aprobada

Los identificadores de RF son estables: los añadidos posteriormente se sitúan en su sección
sin renumerar.

## Objetivo

Dar a PassVault la base sobre la que vender pases y recursos digitales: personas usuarias con
rol, catálogo de productos y órdenes, con acceso identificado y con cada persona viendo solo
lo que le corresponde. Esto es requisito previo para añadir pagos sin exponer datos ajenos.

## Alcance

Solo API, sin pantallas.

- Modelo de datos de usuario, producto y orden.
- Registro, inicio de sesión y cierre de sesión.
- Promoción del primer `ADMIN` mediante un comando local.
- Gestión de productos por `ADMIN`: listar, crear, editar, activar y desactivar.
- Consulta de órdenes (listado y detalle).
- Control de acceso por rol y aislamiento de órdenes por usuario.
- Ejecución de pruebas automáticas herméticas.

## Modelo de datos acordado

**Usuario:** `id`, `email` (único), contraseña almacenada como hash, `role` (`USER` o
`ADMIN`), `createdAt`, `updatedAt`.

**Producto:** `id`, `name`, `slug` (único), `description`, `priceCents` (entero, en EUR),
`active` (booleano), `deletedAt` (opcional, reservado para borrado lógico futuro),
`createdAt`, `updatedAt`.

**Orden:** `id`, `userId`, `productId`, `amountCents` (entero, en EUR), `status` (`PENDING`,
`PAID`, `CANCELED`), `stripeSessionId` (opcional, único), `stripeEventId` (opcional, único),
`createdAt`, `updatedAt`. Los dos campos de Stripe quedan reservados para una spec posterior.

Campos editables de un producto: `name`, `slug`, `description`, `priceCents`, `active`.

## Requisitos funcionales (EARS)

### Datos

**RF-01** — EL SISTEMA DEBE asignar a cada usuario exactamente un rol: `USER` o `ADMIN`.

**RF-02** — EL SISTEMA DEBE asociar cada orden a exactamente un usuario existente.

**RF-03** — EL SISTEMA DEBE asociar cada orden a exactamente un producto existente.

**RF-04** — SI se intenta guardar una orden con un `stripeSessionId` ya usado, ENTONCES EL
SISTEMA DEBE rechazar la operación.

**RF-05** — SI se intenta guardar una orden con un `stripeEventId` ya usado, ENTONCES EL
SISTEMA DEBE rechazar la operación.

### Registro

**RF-06** — CUANDO una persona envía un correo válido no registrado con una contraseña de 8 a
128 caracteres, EL SISTEMA DEBE crear su cuenta respondiendo 201.

**RF-69** — SI el correo, una vez recortados sus espacios exteriores, tiene espacios
interiores, no contiene exactamente una `@`, carece de texto antes de ella o su dominio no
está formado por al menos dos partes no vacías separadas por puntos, ENTONCES EL SISTEMA DEBE
considerarlo no válido.

**RF-07** — EL SISTEMA DEBE tratar el correo sin distinguir mayúsculas ni espacios exteriores.

**RF-08** — CUANDO se crea una cuenta mediante registro, EL SISTEMA DEBE asignarle el rol
`USER`, ignorando cualquier `role` enviado.

**RF-09** — CUANDO el registro se completa, EL SISTEMA DEBE dejar a la persona sin sesión
iniciada.

**RF-10** — SI los datos de registro no son válidos, ENTONCES EL SISTEMA DEBE responder 400
sin crear la cuenta.

**RF-11** — SI el correo ya está registrado, ENTONCES EL SISTEMA DEBE responder 409 sin
modificar la cuenta existente.

**RF-12** — EL SISTEMA DEBE almacenar las contraseñas únicamente como hash con sal.

**RF-47** — SI el correo, una vez recortados sus espacios exteriores, supera 254 caracteres,
ENTONCES EL SISTEMA DEBE considerarlo no válido.

**RF-48** — EL SISTEMA DEBE tomar la contraseña tal como se envía, sin recortar espacios.

### Inicio y cierre de sesión

**RF-13** — CUANDO una persona envía credenciales correctas, EL SISTEMA DEBE iniciar una
sesión para su cuenta respondiendo 200.

**RF-14** — SI un inicio de sesión con datos de formato válido tiene credenciales incorrectas,
ENTONCES EL SISTEMA DEBE responder 401 con una respuesta que no revele si la cuenta existe.

**RF-15** — SI en el inicio de sesión falta el correo o la contraseña, alguno no es texto, el
correo no es válido o la contraseña supera 128 caracteres, ENTONCES EL SISTEMA DEBE responder
400.

**RF-49** — CUANDO se intenta iniciar sesión con una cuenta inexistente, EL SISTEMA DEBE
realizar un trabajo de hash equivalente al de una cuenta existente.

**RF-16** — CUANDO se inicia una sesión, EL SISTEMA DEBE entregarla en una cookie `HttpOnly`,
con `SameSite=Lax`.

**RF-50** — CUANDO se inicia una sesión, EL SISTEMA DEBE entregar una cookie persistente con
una vigencia de 7 días.

**RF-17** — DONDE el entorno sea de producción, EL SISTEMA DEBE marcar la cookie de sesión como
`Secure`.

**RF-18** — CUANDO han pasado 7 días desde el inicio de una sesión, EL SISTEMA DEBE
considerarla caducada, con independencia de su actividad.

**RF-19** — CUANDO una persona cierra sesión, EL SISTEMA DEBE borrar la cookie de sesión de su
cliente respondiendo 200, incluso si no había una sesión válida.

**RF-20** — SI la sesión está alterada o su firma no es válida, ENTONCES EL SISTEMA DEBE tratar
la petición como no autenticada.

**RF-21** — SI la sesión ha caducado, ENTONCES EL SISTEMA DEBE tratar la petición como no
autenticada.

**RF-51** — SI una sesión con firma válida corresponde a una cuenta inexistente, ENTONCES EL
SISTEMA DEBE tratar la petición como no autenticada.

**RF-22** — SI una petición a un recurso protegido no tiene sesión válida, ENTONCES EL SISTEMA
DEBE responder 401.

**RF-23** — CUANDO una petición autenticada requiere comprobar permisos, EL SISTEMA DEBE
aplicar el rol que la cuenta tiene en ese momento.

**RF-52** — SI `AUTH_SECRET` está ausente o tiene menos de 32 caracteres, ENTONCES EL SISTEMA
DEBE responder 500 a todo inicio de sesión y a toda petición a un recurso protegido, antes de
cualquier otra comprobación.

**RF-70** — MIENTRAS `AUTH_SECRET` esté ausente o tenga menos de 32 caracteres, EL SISTEMA
DEBE seguir atendiendo el registro según sus requisitos.

**RF-71** — MIENTRAS `AUTH_SECRET` esté ausente o tenga menos de 32 caracteres, EL SISTEMA
DEBE seguir atendiendo el cierre de sesión según RF-19.

**RF-53** — MIENTRAS `AUTH_SECRET` esté ausente o tenga menos de 32 caracteres, EL SISTEMA
DEBE abstenerse de emitir sesiones.

**RF-54** — MIENTRAS `AUTH_SECRET` esté ausente o tenga menos de 32 caracteres, EL SISTEMA
DEBE abstenerse de aceptar sesiones.

### Primer administrador

**RF-24** — CUANDO quien opera el sistema ejecuta el comando local de promoción con el correo
de una cuenta registrada, EL SISTEMA DEBE asignar el rol `ADMIN` a esa cuenta.

**RF-55** — CUANDO el comando de promoción recibe un correo, EL SISTEMA DEBE normalizarlo como
indica RF-07.

**RF-56** — CUANDO el comando de promoción recibe una cuenta que ya es `ADMIN`, EL SISTEMA DEBE
terminar con éxito sin cambiar su rol.

**RF-25** — SI el comando de promoción recibe un correo sin cuenta registrada, ENTONCES EL
SISTEMA DEBE informar del error sin modificar datos.

**RF-57** — SI el comando de promoción encuentra cualquier error, incluida la falta del
argumento o una cuenta inexistente, ENTONCES EL SISTEMA DEBE terminar con un código de salida
distinto de cero.

### Productos

**RF-26** — CUANDO un `ADMIN` solicita el listado de productos, EL SISTEMA DEBE entregarlos
todos, activos e inactivos, del más reciente al más antiguo, sin paginación.

**RF-27** — CUANDO un `ADMIN` envía datos válidos de un producto nuevo, incluido su `slug`, EL
SISTEMA DEBE crearlo respondiendo 201.

**RF-45** — CUANDO se crea un producto sin indicar `active`, EL SISTEMA DEBE dejarlo
inactivo.

**RF-28** — CUANDO un `ADMIN` envía una edición parcial válida, con al menos un campo editable,
sobre un producto existente, EL SISTEMA DEBE guardar solo los campos editables enviados
respondiendo 200.

**RF-58** — SI una edición no incluye ningún campo editable, ENTONCES EL SISTEMA DEBE responder
400 sin modificar datos.

**RF-59** — CUANDO la creación o la edición de un producto incluye campos no editables o
desconocidos, EL SISTEMA DEBE ignorarlos.

**RF-29** — CUANDO un `ADMIN` edita un producto con `active` verdadero, EL SISTEMA DEBE dejarlo
activo respondiendo 200, aunque ya lo estuviera.

**RF-30** — CUANDO un `ADMIN` edita un producto con `active` falso, EL SISTEMA DEBE dejarlo
inactivo respondiendo 200, aunque ya lo estuviera, sin borrarlo.

**RF-60** — CUANDO se reciben `name` o `description` de un producto, EL SISTEMA DEBE recortar
sus espacios exteriores antes de validarlos.

**RF-31** — SI los datos de un producto no son válidos según «Reglas de validez de un
producto», ENTONCES EL SISTEMA DEBE responder 400 sin modificar datos.

**RF-32** — SI `priceCents` no es un entero entre 1 y 99999999, ENTONCES EL SISTEMA DEBE
responder 400 sin modificar datos.

**RF-33** — SI el `slug` enviado ya pertenece a otro producto, ENTONCES EL SISTEMA DEBE
responder 409 sin modificar datos.

**RF-61** — SI varias altas o ediciones simultáneas piden el mismo `slug` libre, ENTONCES EL
SISTEMA DEBE permitir que prospere solo una, respondiendo 409 a las demás.

**RF-34** — SI una persona autenticada sin rol `ADMIN` intenta una operación sobre la gestión
de productos, ENTONCES EL SISTEMA DEBE responder 403 sin entregar ni modificar datos.

**RF-35** — SI un `ADMIN` opera sobre un producto inexistente, ENTONCES EL SISTEMA DEBE
responder 404 sin modificar datos.

#### Reglas de validez de un producto

| Campo | Regla |
|---|---|
| `name` | Obligatorio al crear; de 1 a 200 caracteres tras recortar |
| `description` | Obligatoria al crear; de 1 a 5000 caracteres tras recortar |
| `slug` | Obligatorio al crear; de 1 a 100 caracteres: minúsculas, números o guiones |
| `priceCents` | Obligatorio al crear; entero de 1 a 99999999 |
| `active` | Opcional; booleano |

En una edición, cada campo enviado cumple la misma regla.

### Órdenes

**RF-36** — CUANDO un `USER` solicita el listado de órdenes, EL SISTEMA DEBE entregar
únicamente las suyas, del más reciente al más antiguo, sin paginación.

**RF-37** — CUANDO un `USER` solicita el detalle de una orden propia, EL SISTEMA DEBE
entregarlo respondiendo 200.

**RF-38** — CUANDO un `ADMIN` solicita el listado de órdenes, EL SISTEMA DEBE entregar las de
todos los usuarios, del más reciente al más antiguo, sin paginación.

**RF-39** — CUANDO un `ADMIN` solicita el detalle de cualquier orden, EL SISTEMA DEBE
entregarlo respondiendo 200.

**RF-40** — SI un `USER` solicita el detalle de una orden ajena, ENTONCES EL SISTEMA DEBE
responder 404, igual que para una orden inexistente.

**RF-41** — SI se solicita el detalle de una orden inexistente, ENTONCES EL SISTEMA DEBE
responder 404.

**RF-42** — EL SISTEMA DEBE carecer de cualquier operación de borrado de órdenes.

### Datos devueltos

**RF-62** — CUANDO el sistema entrega datos de una cuenta, EL SISTEMA DEBE limitarlos a `id`,
`email`, `role`.

**RF-63** — CUANDO el sistema entrega un producto, EL SISTEMA DEBE incluir `id`, `name`,
`slug`, `description`, `priceCents`, `active`, `createdAt`, `updatedAt`, sin `deletedAt`.

**RF-64** — CUANDO el sistema entrega una orden, EL SISTEMA DEBE incluir `id`, `userId`,
`productId`, nombre del producto, importe, estado, `createdAt`, `updatedAt`.

**RF-65** — CUANDO el sistema entrega una orden a un `ADMIN`, EL SISTEMA DEBE incluir además el
correo de la persona dueña.

**RF-46** — CUANDO el sistema entrega órdenes a cualquier rol, EL SISTEMA DEBE omitir
`stripeSessionId` junto con `stripeEventId`.

### Errores y pruebas

**RF-43** — SI una petición a una operación definida de la API termina en error, ENTONCES EL
SISTEMA DEBE responder con un formato uniforme formado por un código en inglés más un mensaje
en español. Las respuestas automáticas del framework (405) quedan fuera de este formato.

**RF-66** — SI una petición incumple a la vez varias condiciones de error, ENTONCES EL SISTEMA
DEBE responder según esta precedencia: 500 por `AUTH_SECRET` no válido (solo en inicio de
sesión y recursos protegidos, según RF-52), 401, 403, 400, 404, 409.

**RF-67** — SI el identificador de un producto o de una orden está mal formado, ENTONCES EL
SISTEMA DEBE tratarlo como inexistente respondiendo 404, sujeto a la precedencia de RF-66.

**RF-72** — SI el correo de un registro o de un inicio de sesión, o el `name`, la `description`
o el `slug` de un producto, contiene el carácter nulo (U+0000), ENTONCES EL SISTEMA DEBE
responder 400 por dato no válido, sujeto a la precedencia de RF-66.

**RF-44** — CUANDO se ejecuta la suite de pruebas, EL SISTEMA DEBE completarla sin acceso a la
red ni a ninguna base de datos, usando solo dobles.

**RF-68** — CUANDO se ejecuta `npm test`, EL SISTEMA DEBE ejecutar la suite de pruebas.

## Requisitos no funcionales

- **RNF-01** Ninguna contraseña, hash, token de sesión ni secreto aparece en cuerpos de
  respuesta ni en registros (la credencial de sesión solo viaja en la cookie).
- **RNF-02** Toda entrada externa se valida antes de usarse.
- **RNF-03** Los mensajes para la persona usuaria están en español; los identificadores de
  datos y de contrato, en inglés.
- **RNF-04** Las comprobaciones de rol y propiedad se aplican en el servidor, no dependen de lo
  que muestre o envíe el cliente.

## Casos límite

| Caso | Comportamiento | RF |
|---|---|---|
| Registro con correo ya usado, con otras mayúsculas o espacios | 409; la cuenta no cambia | RF-07, RF-11 |
| Dos registros simultáneos con el mismo correo | Solo se crea una cuenta; el otro recibe 409 | RF-11 |
| Correo de más de 254 caracteres | No válido; 400 | RF-47, RF-10, RF-15 |
| Contraseña de 7 o de 129 caracteres en el registro | 400 | RF-06, RF-10 |
| Contraseña de 8 o de 128 caracteres sin mayúsculas ni símbolos | Aceptada | RF-06 |
| Contraseña con espacios exteriores | Se conservan | RF-48 |
| Registro que incluye `role: ADMIN` | Cuenta creada como `USER` | RF-08 |
| Contraseña incorrecta o cuenta inexistente | Misma respuesta 401, con trabajo de hash equivalente | RF-14, RF-49 |
| Inicio de sesión con contraseña de menos de 8 caracteres | 401 | RF-14 |
| Inicio de sesión con contraseña de más de 128 caracteres | 400 | RF-15 |
| Sesión manipulada | No autenticada | RF-20 |
| Sesión usada pasados 7 días | No autenticada | RF-18, RF-21 |
| Sesión válida de una cuenta que ya no existe | 401 | RF-51, RF-22 |
| `AUTH_SECRET` de 31 caracteres al iniciar sesión | 500; no se emite sesión | RF-52, RF-53 |
| `AUTH_SECRET` no válido e inicio de sesión con datos no válidos | 500, no 400 | RF-52, RF-66 |
| `AUTH_SECRET` no válido y recurso protegido sin cookie | 500, no 401 | RF-52, RF-66 |
| `AUTH_SECRET` no válido al registrarse o cerrar sesión | Funcionan con normalidad | RF-70, RF-71 |
| Correo `a@b`, `a@b..com`, `a b@c.com` o `a@@c.com` | No válido; 400 | RF-69, RF-10, RF-15 |
| Cambio de rol con sesión abierta | Se aplica en la siguiente petición | RF-23 |
| Token copiado antes del cierre de sesión | Sigue valiendo hasta caducar (riesgo aceptado) | RF-19, RF-18 |
| Cierre de sesión sin sesión válida | 200; se borra la cookie | RF-19 |
| Promoción de una cuenta que ya es `ADMIN` | Éxito sin cambios | RF-56 |
| Promoción sin argumento o con cuenta inexistente | Código de salida distinto de cero | RF-57 |
| `priceCents` igual a 0, negativo o mayor que 99999999 | 400 | RF-32 |
| `name` o `description` vacíos o solo con espacios | 400 | RF-60, RF-31 |
| `slug` con mayúsculas, espacios u otros símbolos | 400 | RF-31 |
| Producto creado sin indicar `active` | Queda inactivo | RF-45 |
| Edición solo con `id`, `deletedAt` o campos desconocidos | 400 | RF-58, RF-59 |
| Activar un producto ya activo | 200 | RF-29 |
| Dos altas o ediciones simultáneas con el mismo `slug` | Una prospera; la otra 409 | RF-61 |
| Edición no válida de un producto inexistente | 400 | RF-66 |
| `USER` envía datos no válidos a la gestión de productos | 403 | RF-34, RF-66 |
| Visitante sin sesión intenta gestionar productos | 401 sin cambios | RF-22 |
| Identificador mal formado | 404 | RF-67 |
| Carácter nulo (U+0000) en el correo, `name`, `description` o `slug` | 400 | RF-72 |
| `ADMIN` opera sobre un producto inexistente | 404 | RF-35 |
| `USER` pide una orden ajena | 404 | RF-40 |
| `USER` indica otro `userId` al listar | Solo obtiene sus órdenes | RF-36 |
| Intento de borrar una orden | No existe la operación; 405 automático posible | RF-42, RF-43 |
| `ADMIN` consulta una orden con identificadores de Stripe | No se entregan | RF-46 |
| Varias órdenes sin identificadores de Stripe | Permitidas; la unicidad solo aplica a valores presentes | RF-04, RF-05 |

## Riesgos aceptados

Confirmados por el usuario.

- **Enumeración de cuentas:** el 409 del registro revela que un correo ya está registrado.
- **Sin límite de intentos** en inicio de sesión ni en registro: queda expuesto a fuerza bruta
  y a altas masivas.
- **Cierre de sesión sin revocación en servidor:** un token copiado vale hasta caducar.
- **Restricciones de datos no ejecutadas en pruebas:** unicidad, relaciones y concurrencia se
  verifican revisando el esquema y la migración, no ejecutándolos. Un fallo que solo aparezca
  contra una base de datos real no lo detectará la suite.

## Fuera de alcance

- Stripe: Checkout, webhooks, cambios de estado por pago e idempotencia (solo campos
  reservados).
- Creación de órdenes y cambio de su estado; las pruebas usan datos de ejemplo.
- Borrado de productos, físico o lógico (`deletedAt` queda reservado).
- Borrado de órdenes.
- Catálogo de productos para `USER` o visitantes.
- Pantallas de interfaz.
- Recuperación de contraseña, verificación de correo, acceso con terceros y segundo factor.
- Límite de intentos y revocación de sesiones en servidor.
- Paginación y monedas distintas de EUR.
- Pruebas contra una base de datos.
- Despliegue en plataforma externa.

## Criterios de finalización

- [x] Cada RF tiene una comprobación asociada que se cumple: prueba automática con dobles o,
      para unicidad, relaciones y concurrencia (RF-02 a RF-05, RF-11, RF-33, RF-61 en lo que
      dependa del almacenamiento), revisión del esquema y la migración.
- [x] Cada RNF (RNF-01 a RNF-04) tiene una comprobación registrada que se cumple.
- [x] `npm test` ejecuta la suite y pasa con salida literal, sin red ni base de datos.
- [x] Lint y compilación pasan con salida literal.
- [x] El arranque local (`npm run build` y `npm start`) se completa, con salida literal.
- [x] El modelo de datos se puede aplicar a la base PostgreSQL local del usuario mediante una
      migración generada (comprobación manual, fuera de la suite de pruebas).
- [x] Ningún secreto queda versionado, impreso ni expuesto al cliente.
- [x] Auditoría del `reviewer` en `APROBADO`, con las zonas críticas señaladas (auth,
      permisos, esquema y migraciones, secretos).

## Decisiones delegadas al plan

Restricciones ya fijadas por el usuario, que el plan debe respetar:

- Hash de contraseñas y firma de sesión con `node:crypto` nativo (scrypt; cookie firmada con
  `AUTH_SECRET`), sin librerías adicionales.
- Persistencia en PostgreSQL local; `DATABASE_URL` la configura el usuario.
- Pruebas con Vitest y script `"test": "vitest run"`.

Delegado expresamente al plan, para aprobarse en esa puerta:

- Rutas y métodos de la API.
- Forma exacta de los payloads y de los errores.
- Lista de códigos de error.

También a decidir en el plan: parámetros de scrypt, formato del token, dobles usados en las
pruebas, forma de invocar el comando de promoción, índices y organización del código.
