# Spec 002 — Pagos con Wompi Colombia

Estado: aprobada

Los identificadores de RF son estables dentro de esta spec (RF-01 a RF-12).

## Objetivo

Permitir que una persona autenticada compre un producto digital activo de PassVault mediante
Wompi Colombia en pesos colombianos (`COP`), asegurando que el precio se determine siempre
desde el servidor y que el estado de cada orden se actualice de forma verificada e
idempotente al recibir la confirmación de pago. Esto sustituye la preparación inicial de
Stripe de la Spec 001 por una pasarela utilizable en entorno de pruebas y producción local.

## Alcance

Solo API, sin pantallas.

- Migración de los campos reservados de pago en las órdenes de Stripe a Wompi y cambio de
  moneda de `EUR` a `COP`, retirando la dependencia de Stripe.
- Inicio de pago autenticado: creación de una orden en `PENDING` a partir de un producto
  activo, cálculo de la firma de integridad en el servidor y entrega de los datos y la URL
  del Web Checkout de Wompi.
- Recepción de notificaciones (webhooks) de Wompi: verificación dinámica del checksum en
  tiempo constante y actualización atómica e idempotente del estado de la orden.
- Preservación del contrato existente de consulta de órdenes y pruebas automáticas 100%
  herméticas.

## Modelo de datos / cambios respecto a Spec 001

Respecto al modelo acordado en la Spec 001:

- **Moneda:** `Product.priceCents` y `Order.amountCents` pasan a expresarse en centavos de
  peso colombiano (`COP`) en lugar de `EUR`, manteniendo el rango entero positivo de la
  Spec 001 (de `1` a `99999999`).
- **Orden (`Order`):** se eliminan los campos reservados `stripeSessionId` y `stripeEventId`
  y se añaden:
  - `paymentReference` (texto, opcional, único): referencia de pago única generada por
    PassVault al crear la orden en el checkout.
  - `wompiTransactionId` (texto, opcional, único): identificador de la transacción reportado
    por Wompi al confirmar un resultado final.
- **Compatibilidad:** `User`, `Product` y el resto de campos y relaciones de `Order`
  permanecen sin cambios. Se retira por completo cualquier referencia o dependencia de
  Stripe.

## Requisitos funcionales (EARS)

### Modelo de datos y moneda

**RF-01** — EL SISTEMA DEBE expresar los precios de productos y los montos de órdenes en
centavos de peso colombiano (`COP`) y sustituir en cada orden los campos reservados de Stripe
por `paymentReference` (opcional, único) y `wompiTransactionId` (opcional, único), rechazando
cualquier intento de duplicar un valor ya registrado.

### Inicio de pago (Web Checkout)

**RF-02** — SI una persona sin sesión válida solicita iniciar un pago, ENTONCES EL SISTEMA
DEBE responder 401 sin crear ninguna orden (preservando la precedencia de Spec 001 cuando
`AUTH_SECRET` falta o es inválido, que responde 500 antes que 401); cualquier cuenta
autenticada (`USER` o `ADMIN`) puede iniciar un pago para sí misma.

**RF-03** — CUANDO una persona autenticada solicita iniciar el pago de un producto existente,
activo y no eliminado, EL SISTEMA DEBE crear una orden en estado `PENDING` asociada a su
cuenta con un `paymentReference` único y con el `priceCents` actual del producto en `COP`
—ignorando cualquier monto, moneda o usuario enviado por el cliente—, y responder 201 con los
datos y la URL del Web Checkout de Wompi.

**RF-04** — TRAS verificar la sesión y la configuración de Wompi, SI la solicitud de inicio
de pago contiene datos no válidos, ENTONCES EL SISTEMA DEBE responder 400 sin crear ninguna
orden; SI el producto indicado no existe, está inactivo o está eliminado, ENTONCES EL SISTEMA
DEBE responder 404 sin crear ninguna orden.

**RF-05** — CUANDO el sistema prepara los datos del Web Checkout, EL SISTEMA DEBE calcular en
el servidor la firma de integridad SHA-256 concatenando en orden estricto `paymentReference`,
el monto en centavos, la moneda `COP` y `WOMPI_INTEGRITY_SECRET`, entregando al cliente
únicamente la clave pública (`WOMPI_PUBLIC_KEY`), los parámetros del checkout, la firma
calculada y la URL lista para redirigir.

**RF-06** — SI falta `WOMPI_PUBLIC_KEY` o `WOMPI_INTEGRITY_SECRET` al procesar un inicio de
pago autenticado, ENTONCES EL SISTEMA DEBE responder 500 antes de validar el cuerpo (400) o
buscar el producto (404), sin crear ninguna orden ni revelar secretos; SI falta
`WOMPI_EVENTS_SECRET` al recibir un webhook, ENTONCES EL SISTEMA DEBE responder 500 antes de
validar el payload o el checksum (400), sin depender de `AUTH_SECRET`, sin modificar órdenes
ni revelar secretos.

### Recepción de notificaciones (Webhooks)

**RF-07** — CUANDO se recibe una notificación de webhook de Wompi con `WOMPI_EVENTS_SECRET`
configurado, EL SISTEMA DEBE verificar su autenticidad comparando en tiempo constante el
checksum recibido contra el hash SHA-256 calculado en el servidor a partir de los valores
escalares extraídos dinámicamente en el orden indicado por `signature.properties`, seguidos de
la marca de tiempo del evento y de `WOMPI_EVENTS_SECRET`; SI el payload no es válido, falta
la firma, `signature.properties` está vacío, referencia una ruta inexistente o no escalar en
`data`, llegan checksums distintos en cabecera y cuerpo, o el checksum no coincide, ENTONCES
EL SISTEMA DEBE responder 400 sin modificar ninguna orden.

**RF-08** — CUANDO se recibe una notificación verificada cuyo tipo de evento es distinto de
`transaction.updated` o cuya referencia de pago no coincide con ninguna orden registrada, EL
SISTEMA DEBE responder 200 sin modificar ninguna orden.

**RF-09** — CUANDO se recibe una notificación verificada de tipo `transaction.updated` para
una orden en estado `PENDING`, EL SISTEMA DEBE: si el estado de la transacción es `APPROVED`,
comprobar que el monto reportado (`amount_in_cents`) coincide con `order.amountCents` y la
moneda (`currency`) es `COP` (si discrepan, responder 400 sin modificar la orden; si
coinciden, pasar atómicamente la orden a `PAID` registrando `wompiTransactionId` y responder
200); si el estado es `DECLINED`, `VOIDED` o `ERROR`, pasar atómicamente la orden a
`CANCELED` registrando `wompiTransactionId` y responder 200; si es `PENDING` o un estado
desconocido, responder 200 sin modificar la orden.

**RF-10** — CUANDO se recibe una notificación verificada de tipo `transaction.updated`
repetida, dirigida a una orden que ya se encuentra en estado final (`PAID` o `CANCELED`), o
con un `wompiTransactionId` ya asociado a otra orden distinta, EL SISTEMA DEBE mantener sin
cambios el estado y el `wompiTransactionId` registrados y responder 200 de forma idempotente
sin producir error.

### Compatibilidad y pruebas

**RF-11** — CUANDO una persona consulta el listado o el detalle de órdenes, EL SISTEMA DEBE
omitir `paymentReference` y `wompiTransactionId` de la respuesta, preservando el contrato de
consulta vigente.

**RF-12** — CUANDO se ejecuta la suite de pruebas de pagos y webhooks, EL SISTEMA DEBE
completarla sin acceso a la red ni a servicios reales de Wompi o base de datos, validando
firmas, rechazos y transiciones con fixtures y dobles locales.

## Requisitos no funcionales

- **RNF-01** Ningún secreto privado (`WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`,
  `AUTH_SECRET`, credenciales de base de datos) aparece en respuestas, URLs de checkout ni
  registros.
- **RNF-02** La comparación de checksums de webhooks se ejecuta en tiempo constante para
  evitar filtración por tiempos.
- **RNF-03** Toda entrada externa (solicitud de checkout y payload de webhook) se valida
  antes de procesarse; los mensajes de error están en español y los identificadores de
  contrato y datos en inglés.
- **RNF-04** El procesamiento de pagos no depende de SDKs propietarios de pasarela ni realiza
  llamadas reales a servicios externos durante las pruebas automáticas.

## Casos límite

| Caso | Comportamiento | RF |
|---|---|---|
| Dos órdenes con el mismo `paymentReference` o el mismo `wompiTransactionId` | Rechazado por restricción de unicidad | RF-01 |
| Varias órdenes en `PENDING` sin `wompiTransactionId` | Permitidas; la unicidad aplica solo a valores presentes | RF-01 |
| Inicio de pago sin sesión o con sesión manipulada/caducada | 401 sin crear orden (500 si `AUTH_SECRET` falta o es inválido) | RF-02 |
| Inicio de pago por cuenta `USER` o `ADMIN` autenticada | Ambos roles permitidos; la orden queda asociada a la cuenta de la sesión | RF-02, RF-03 |
| Inicio de pago enviando `amountCents`, `priceCents`, `currency` o `userId` manipulados | Se ignoran; la orden usa el usuario autenticado, `COP` y `priceCents` del producto | RF-03 |
| Inicio de pago sobre un producto inactivo, eliminado (`deletedAt` presente) o inexistente | 404 sin crear orden | RF-04 |
| Inicio de pago con `productId` ausente o mal formado | 400 sin crear orden | RF-04 |
| Falta `WOMPI_PUBLIC_KEY` o `WOMPI_INTEGRITY_SECRET` en checkout autenticado (incluso con cuerpo inválido) | 500 antes que 400/404, sin crear orden ni revelar secretos | RF-06 |
| Falta `WOMPI_EVENTS_SECRET` al recibir un webhook (incluso con payload o firma inválidos) | 500 antes que 400, sin procesar ni revelar secretos | RF-06 |
| `AUTH_SECRET` ausente o inválido al recibir un webhook | El webhook sigue operativo (no depende de `AUTH_SECRET`) | RF-06 |
| Webhook con JSON inválido, sin firma/checksum, con checksum alterado o con `X-Event-Checksum` distinto de `signature.checksum` | 400 sin modificar órdenes | RF-07 |
| Webhook con `signature.properties` vacío (`[]`), ruta inexistente en `data` o valor no escalar | 400 sin modificar órdenes | RF-07 |
| Webhook con `signature.properties` en orden o campos distintos al caso habitual | Se evalúan dinámicamente en el orden recibido; si coincide el checksum, se acepta | RF-07 |
| Webhook verificado con evento distinto de `transaction.updated` | 200 sin modificar órdenes | RF-08 |
| Webhook verificado `transaction.updated` con referencia que no existe en el sistema | 200 sin modificar órdenes | RF-08 |
| Webhook verificado `transaction.updated` con `APPROVED` pero `amount_in_cents` distinto de `order.amountCents` o `currency` distinta de `COP` | 400 sin modificar la orden | RF-09 |
| Webhook verificado `transaction.updated` con estado `PENDING` o estado desconocido sobre orden `PENDING` | 200; la orden permanece en `PENDING` sin cambios | RF-09 |
| Webhook verificado `transaction.updated` con `APPROVED` (monto y `COP` válidos), `DECLINED`, `VOIDED` o `ERROR` | Transición atómica desde `PENDING` a `PAID` o `CANCELED` con `wompiTransactionId` y 200 | RF-09 |
| Reenvío del mismo webhook, llegada de evento sobre orden ya `PAID`/`CANCELED`, o `wompiTransactionId` ya asociado a otra orden | 200 idempotente sin alterar estado ni `wompiTransactionId` y sin error 500 | RF-10 |
| Consulta de listado o detalle de órdenes con datos de Wompi almacenados | No se exponen `paymentReference` ni `wompiTransactionId` | RF-11 |

## Fuera de alcance

- Pantallas de interfaz web (catálogo, botón de compra, vista de retorno o historial).
- Reembolsos, anulaciones iniciadas desde PassVault, suscripciones, pagos recurrentes y
  tokenización de tarjetas.
- Consulta activa a la API de Wompi por polling para reconciliar órdenes pendientes.
- Expiración automática de órdenes `PENDING` o fecha de expiración en el checkout.
- Carrito de múltiples productos por orden (cada orden corresponde a un único producto).
- Impuestos adicionales, cupones de descuento o monedas distintas de `COP`.
- Pruebas automáticas contra la API real de Wompi o contra una base de datos real.

## Criterios de finalización

- [x] Cada RF (RF-01 a RF-12) tiene una comprobación asociada en verde (prueba automática
      hermética o, para unicidad y migración de esquema en RF-01, revisión del esquema y la
      migración generada).
- [x] Cada RNF (RNF-01 a RNF-04) tiene una comprobación verificada.
- [x] La dependencia de Stripe queda retirada y no quedan referencias activas a Stripe en el
      código ni en el esquema.
- [x] La migración de datos se genera de forma limpia y es aplicable sobre PostgreSQL local.
- [x] Suite completa de pruebas, lint, compilación y arranque local (`npm run build` y
      `npm start`) en verde con salida literal.
- [x] Ningún secreto queda versionado, impreso ni expuesto al cliente.
- [x] Auditoría independiente en `APROBADO` con revisión de las zonas críticas afectadas
      (pagos/Wompi, autenticación, migración de esquema y manejo de secretos).

## Decisiones delegadas al plan

Restricciones ya fijadas por el usuario, que el plan debe respetar:

- Tope de alcance: máximo 4 tareas de implementación ordenadas.
- Endpoints a exponer: `POST /api/checkout` (autenticado) y `POST /api/webhooks/wompi`.
- Retirar la dependencia `stripe` de las dependencias del proyecto y no añadir SDKs
  propietarios de Wompi (usar criptografía nativa SHA-256 y comparación en tiempo constante).
- Tests 100% herméticos con Vitest sin red ni base de datos real.

Delegado expresamente al plan, para aprobarse en la siguiente puerta:

- Forma exacta de los payloads de entrada y respuesta de `POST /api/checkout` (campos
  devueltos y construcción de la URL de Web Checkout) y de los errores HTTP.
- Códigos de error específicos en checkout y webhook.
- Fuente exacta del checksum y la marca de tiempo en el webhook (cabecera HTTP y/o cuerpo
  del evento) y estructura del payload esperado de Wompi.
- Formato de generación de `paymentReference`, migración de esquema en PostgreSQL y
  adaptación de los dobles de prueba existentes.
