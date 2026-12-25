# Memoria dev · lógica de citas con admin

Lo que se decidió y aprendió en la lógica de **Nails Art** (`nails-art-reserve`), escrito para reutilizarlo en los otros sistemas de citas con panel de administración. No es el manual de uso (README) ni la referencia de endpoints ([API.md](API.md)): aquí está el **porqué** de cada regla y sus trampas.

- Última actualización: 2026-12-24
- Código de referencia: `main` @ `e7e6f10` (PR #30, 2026-12-11) · 237 pruebas en verde · antes: `c4cc5f3` (PR #15)
- Cómo leerla: §1 y §3–§9 antes de tocar la agenda; §9 bis antes de tocar WhatsApp o diagnosticar por qué no salen mensajes; §11 al portar a otro sistema; §13 es el historial, lo más nuevo arriba.

## 0. Cómo se actualiza

Al terminar un cambio **lógico** importante (agenda, estados, concurrencia, cuentas, contadores, migraciones), en el mismo PR:

1. Añade una entrada arriba del Registro (§13) con la plantilla de abajo.
2. Si la regla sirve para otros sistemas, súbela a su sección (§3–§9) y al checklist (§11).
3. Cambia la fecha y el commit de referencia de arriba.
4. Si apareció una trampa nueva, apúntala en §12.

```
### AAAA-MM-DD · título corto (`hash`, PR #N)
- Qué cambió: el comportamiento visible.
- Por qué: el problema real o la orden de Tiago.
- Regla para otros sistemas: …
- Archivos: …
- Pruebas: nombre del `it(...)`.
- Trampa: … (si la hubo)
```

No va aquí: claves, contraseñas, `.env` ni datos reales de clientas.

## 1. Decisiones de Tiago (no cambiar sin su orden)

| Regla | Dónde vive | Desde |
|---|---|---|
| Cancelar solo con teléfono (poder hacerlo hasta la hora de inicio es un supuesto del brief) | `cancelByClient` | v1 |
| Máximo 3 citas activas por teléfono (`booking.maxActivePerPhone`), solo en el portal | `createAppointment` | v1 |
| Inicios cada 30 min por defecto (`slotDurationMinutes` de cada día) | `DEFAULT_WORKING_HOURS` + migración `2026-11-19-starts-every-30` | 2026-11-19 |
| Todas las cuentas del panel son superadmin; no hay alta web (se crean en «Cuentas» o con `npm run admin:create`) | `account.service.js` | 2026-11-16 |
| Contraseñas nuevas de 6+ caracteres | `shared/schemas.js` | 2026-11-16 |
| Modo superadmin oculto en todas sus plataformas: 4 toques en un título de sección → clave → borrar clientas y citas 15 min, con auditoría. La clave está fija en `super.service.js` (`SUPER_KEY`): no la copies a docs ni chats y no la cambies ni la pases a variable de entorno sin su orden explícita | `super.service.js` | 2026-11-17 |
| «Asistió» solo desde el día de la cita; una visita real es historia (no se mueve ni se cancela) | `completeAppointment`, `assertChangeable` | 2026-11-27 |
| Sin precios en la v1 (si se añaden, en USD) | `docs/BRIEF.md` | v1 |

Riesgo conocido y aceptado: la clave del superadmin vive en el código del repo. Solo sirve con una sesión de admin activa y con límite de 5 intentos cada 15 min.

## 2. Mapa rápido

| Capa | Archivo | Qué decide |
|---|---|---|
| Reglas puras (las usan el servidor y la pantalla) | `shared/schedule.js` | segmentos del día, inicios, ticks, `computeAvailability`, `checkSlot` |
| | `shared/time.js` | fechas y horas civiles en texto, `nowInTimezone`, hora escrita a mano |
| | `shared/phone.js`, `shared/search.js`, `shared/schemas.js` | teléfono, búsqueda sin acentos, validación (zod estricto) |
| | `shared/constants.js` | `TICK_MINUTES` (15), estados, límites, cookies, valores por defecto |
| Servicios | `server/services/appointment.service.js` | reservar, cita manual, bloqueo, mover, cancelar, asistencia, listar, ticket |
| | `availability.service.js`, `calendar.service.js` | ticks ocupados (con `excludeId`), ocupación por día |
| | `client.service.js` | directorio, contadores, historial, edición |
| | `settings.service.js` | ajustes (documento único), migraciones de una vez, `businessNow` |
| | `auth`, `account`, `super`, `rate-limit` `.service.js` | sesión, cuentas, superadmin oculto, límites de intentos |
| Datos | `server/models/*` | `Appointment`, `Client`, `Settings`, `AdminUser`, `AppSecret`, `RateLimit`, `PurgeLog` |
| WhatsApp | `server/services/notification.service.js`, `server/lib/evolution.js`, `server/routes/jobs.routes.js`, `shared/whatsapp-messages.js` | bandeja de salida, envío, cron, textos (§9 bis) |
| Pruebas | `server/test/api.test.js`, `scale.test.js`, `shared/test/shared.test.js` | ver §10 |

## 3. Datos y garantías

**Cita (`Appointment`)**

- `kind`: `booking` (clienta) o `block` (horario que el salón se reserva). Un bloqueo es una cita sin clienta: ocupa ticks igual, así la misma garantía antidoble reserva lo cubre. Nunca cuenta en las listas ni en los contadores de Citas.
- `source`: `online` (portal) o `admin` (creada desde el panel).
- `date` `YYYY-MM-DD`, `timeSlot` y `endTime` `HH:mm`: texto, sin `Date` ni zona.
- `occupiedTicks`: los tramos de 15 min que ocupa (`['08:30','08:45',…]`) más `holdsSlot: true`. El índice **único parcial** `unique_slot_ticks` sobre `{date, occupiedTicks}` (solo donde `holdsSlot: true`) hace imposible el doble reservado aunque dos personas confirmen a la vez: la segunda recibe el error 11000, que se traduce a `409 SLOT_TAKEN`.
- `status`: `confirmed`, `completed` (asistió) o `cancelled`. Una cita atendida **sigue ocupando** su horario; cancelar pone `holdsSlot: false` y lo libera.
- Huella del último movimiento: `rescheduledAt`, `rescheduledBy`, `previousDate`, `previousTimeSlot`, `rescheduleCount`. Solo el último, no un historial. Cancelación y asistencia: `cancelledAt/By`, `completedAt`.
- `bookingCode`: 6 caracteres con `crypto`, alfabeto sin ambiguos (sin `0 O 1 I L`), único; se reintenta hasta 6 veces si choca. `qrDataUrl` solo en reservas.

**Clienta (`Client`)**: llave = teléfono (dígitos con código de país). Guarda `totalAppointments` (reservas hechas; no baja, salvo en la purga), `completedAppointments`, `lastAppointmentDate`, `lastVisitDate`. Los contadores son de **mejor esfuerzo y reparables**: si falla la actualización del directorio, la cita ya está a salvo (se registra el error y se corrige en la siguiente reserva); nunca se deshace una cita por eso.

**Ajustes (`Settings`)**: un solo documento `{key: 'main'}` con `workingHours` (7 días: abierto, apertura, cierre, pausa, `slotDurationMinutes`), `services`, `booking` (`windowDays` 30, `minLeadMinutes` 60, `maxActivePerPhone` 3), `blockedDates`, `timezone` y `appliedMigrations`.

**Otras colecciones**: `AdminUser`; `AppSecret` (secreto de sesión generado una vez si no hay `ADMIN_SESSION_SECRET`); `RateLimit` (contadores de ventana fija con TTL, en la base para que valgan en serverless); `PurgeLog` (auditoría de borrados con copia).

Con `autoIndex: false`, los índices se aseguran al conectar (`ensureIndexes()` en `server/lib/db.js`) y con `npm run db:indexes`. **Sin el índice único no hay garantía**: en un sistema nuevo, créalo antes de abrir reservas.

## 4. Disponibilidad

- Un día tiene hasta 2 segmentos (antes y después de la pausa). Los inicios salen cada `slotDurationMinutes` desde el comienzo **de cada segmento**, no desde la medianoche.
- Un servicio se ofrece solo si **cabe entero** en un segmento (sin cruzar la pausa ni el cierre) y ninguno de sus ticks de 15 min está ocupado. Cada cita tapa los inicios que pisa.
- Hoy se omiten los inicios ya pasados o dentro de `minLeadMinutes`. Si no queda ninguno hoy, la razón es `ended` («Por hoy ya no quedan horarios»), no `full`.
- Fechas no reservables: `past`, `out_of_window` (más allá de `windowDays`), `blocked` (día bloqueado) y `closed`. Bloquear un día **no cancela** las citas que ya hay: el panel avisa cuántas son (`affectedAppointments`).
- `checkSlot` distingue `taken` (`409 SLOT_TAKEN`), `invalid_time` (`422 INVALID_TIME`) y las razones de fecha (`422 DATE_UNAVAILABLE`).
- Dos defensas: un chequeo amistoso antes (mensaje claro) y el índice único después (garantía). El mismo `shared/schedule.js` valida en el servidor y dibuja en la pantalla, así nunca discrepan por reglas; solo por carrera, y esa la cubre el índice.
- El panel (cita manual, reagendar del admin, ocupar horario) **ignora** horario de apertura, ventana, antelación mínima y límite por teléfono. **No ignora** el pasado, los solapes ni que el servicio quepa en el día. Las horas se escriben en tramos de 15 min, también fuera del horario.

## 5. Ciclo de vida de una cita

| Acción | Quién | Condición | Efecto | Errores |
|---|---|---|---|---|
| Reservar | clienta (portal) | servicio activo, hora libre, menos de 3 activas con ese teléfono | `confirmed`, código y QR, `recordBooking` | `SLOT_TAKEN`, `INVALID_TIME`, `DATE_UNAVAILABLE`, `MAX_ACTIVE_REACHED` |
| Cita manual | admin | no en el pasado, sin solape | igual, con `source: 'admin'` | `PAST_TIME`, `SLOT_TAKEN` |
| Ocupar horario | admin | día no pasado, sin solape | `kind: 'block'` | `PAST_DATE`, `TIME_TAKEN` |
| Cancelar | clienta | su teléfono, `confirmed`, no ha empezado | `cancelled`, `holdsSlot: false` | `APPOINTMENT_NOT_FOUND`, `NOT_ACTIVE`, `ALREADY_STARTED` |
| Cancelar | admin | no cancelada; si es una visita real, antes «Quitar asistencia» | igual; si estaba atendida (futura) corrige contadores | `NOT_ACTIVE`, `ATTENDED` |
| Reagendar | clienta o admin | ver §6 | mueve en el sitio | ver §6 |
| Asistió | admin o escáner | `confirmed`, no bloqueo, fecha ≤ hoy | `completed`, `recordVisit` | `FUTURE_DATE`, `ALREADY_COMPLETED`, `CANCELLED` |
| Quitar asistencia | admin | `completed` | vuelve a `confirmed`, `undoVisit` | `NOT_COMPLETED` |

- «Empezó» (`hasStarted`): la fecha es anterior a hoy, o es hoy y la hora de inicio ya llegó.
- **Una visita real es historia**: atendida hoy o antes, no se mueve ni se cancela (`409 ATTENDED`); para corregir se usa «Quitar asistencia», que se puede rehacer. Una cita marcada «Asistió» en un día **futuro** solo puede ser un error: esa sí se mueve o se cancela directo (al moverse vuelve a pendiente).
- Los errores llevan `code` estable: la pantalla decide por el código (por ejemplo, quitar la tarjeta si es `NOT_ACTIVE`), no por el texto.

## 6. Reagendar (el cambio lógico más importante)

- **Mover en el sitio**: un `findOneAndUpdate` sobre la misma cita. Conserva `_id`, código y QR, así el ticket que la clienta ya tiene sigue sirviendo. Nunca se borra y se recrea.
- **Concurrencia optimista**: el filtro del update fija el `status`, `holdsSlot`, `date` y `timeSlot` actuales. Si otro cambio ganó antes, no encuentra nada → `409 NOT_ACTIVE` («Esta cita cambió mientras la editabas»). Si el nuevo horario choca, el índice único da `409 SLOT_TAKEN`.
- Los `occupiedTicks` se recalculan en ese mismo update: no hay un instante en que la cita ocupe dos horarios o ninguno. El índice no se queja de solaparse consigo misma (es el mismo documento); `excludeId`/`exclude` solo hace falta en el chequeo amistoso, para que su propia hora se vea libre.
- **Clienta**: mismas reglas que reservar (ventana, antelación, horario). Verifica el teléfono (404 si no coincide, sin revelar si la cita existe); `ALREADY_STARTED` si ya empezó; `SAME_TIME` si elige la hora que ya tiene. `/days` y `/availability` aceptan `exclude=<id>`. El portal «Mis citas» lista por teléfono con «Reagendar» y «Cancelar» (sin código ni QR en la respuesta).
- **Admin**: desde **cualquier día** (una cita pasada que se quedó sin atender, hoy, meses adelante), con las reglas de panel. Una cancelada no se mueve: se agenda una nueva. Una atendida de hoy o antes no se mueve (§5).
- Efectos secundarios: `recordReschedule` sube `lastAppointmentDate` con `$max` (nunca baja); si estaba atendida por error, `undoVisit` corrige la visita.
- Pantalla: si el guardado devuelve `NOT_ACTIVE`, `ALREADY_STARTED` o 404 la cita desaparece de la lista; con `SLOT_TAKEN` se deselecciona la hora y se recargan los horarios sin parpadeo.

## 7. Panel: Citas, búsqueda y Clientes

- **Vista por defecto «Todas»**: primero hoy y lo que viene (más cercana primero), después el pasado (más reciente primero) — `aheadThenPast`. Antes abría en «Próximas», que solo listaba confirmadas de hoy en adelante, y la dueña no encontraba citas que el calendario sí mostraba.
- Definiciones, cada una con el mismo criterio que su contador: **Hoy** = fecha de hoy y no cancelada. **Próximas** = todo lo que viene y no está cancelado (hoy solo si sigue pendiente), incluidas las futuras marcadas «Asistió» por error para poder corregirlas. **Atendidas** y **Canceladas** por estado.
- La fecha acota la vista; una fecha fuera de la vista da vacío y el estado vacío ofrece buscar en «Todas» o en todos los días. Una sola fecha se lee en orden de hora.
- Orden estable: `{date, timeSlot, _id}`. El `_id` evita saltos de página cuando una cancelada y su reemplazo comparten fecha y hora. Tope de 50 por página.
- Los bloqueos no salen en Citas ni en sus contadores: viven en el calendario y cuentan como minutos ocupados (`blockedMinutes`), no como citas.
- **Búsqueda**: nombre sin acentos, sin mayúsculas y sin orden de palabras (hasta 6, todas obligatorias; admite acentos descompuestos); teléfono (3+ dígitos, sin ceros iniciales, regex escapado); código exacto de 6 caracteres. Si solo hay símbolos no coincide nada, en vez de devolver todo.
- **Clientes**: directorio por teléfono, con su próxima cita en la lista. El detalle trae su historial (hasta 200, la más reciente primero) y su próxima cita (la más cercana no cancelada que no ha empezado). Desde ahí: «Reagendar», «Cancelar» y «Agendar cita» con nombre y teléfono ya puestos.
- **Editar nombre o teléfono** (`updateClient`): `409 PHONE_TAKEN` si el número es de otra clienta, y propaga teléfono y nombre a todas sus citas (menos bloqueos), porque la cita lleva el teléfono: así la clienta las busca y cancela.
- **Contadores**: `recordBooking`, `recordVisit` y `undoVisit` (descuenta una visita con piso en 0 y recalcula `lastVisitDate` con la última atendida que queda). Se llaman **después** del cambio y su fallo no lo deshace.

## 8. Cuentas, sesión y superadmin oculto

- **Sesión**: JWT HS256 en cookie `httpOnly`, `sameSite: 'lax'`, `secure` en producción, 12 h. Lleva una huella del hash de la contraseña (`pv`): cambiarla invalida las sesiones viejas. Secreto: `ADMIN_SESSION_SECRET` (32+ caracteres) o uno aleatorio guardado una vez en `AppSecret`.
- **CSRF**: toda petición que no sea GET exige la cabecera `x-requested-with: nails-art`. El formulario público lleva un campo trampa (`website`) y el esquema zod es estricto (campos desconocidos se rechazan).
- **Login**: 5 fallos por IP cada 15 min (contador en la base), mensaje genérico, y si el usuario no existe igual se gasta un hash (`burnPasswordCheck`) para no delatarlo por tiempo. Rutas públicas con límite: búsqueda por teléfono (30/10 min), reservar (12/h), cancelar y reagendar (15/10 min).
- **Cuentas**: tope de 5; no puedes borrar la tuya (`ACCOUNT_SELF`); nunca queda el panel sin cuentas (`ACCOUNT_LAST`). Contra carreras se usa «actuar → recontar → deshacer»: si dos creaciones cruzaron el tope, se borra la última; si dos borrados dejaron el panel vacío, se restaura. Cambiar **tu** contraseña pide la actual (5 fallos cada 15 min por cuenta); resetear la de otra cuenta no la pide.
- **Superadmin oculto**: 4 toques en un título abren un campo de clave. La clave correcta eleva la sesión **15 min** con otra cookie JWT (`na_super`, con `scope` y ligada al id del admin) y habilita el borrado definitivo de clientas y citas. Se compara en tiempo constante, solo en `super.service.js`, con 5 intentos cada 15 min por admin e IP. Cada borrado guarda antes un `PurgeLog` con copia. Borrar una cita descuenta los contadores de la clienta con piso en 0. El servidor lo exige (`requireSuper`, `403 SUPER_REQUIRED`); esconder el botón no es seguridad.

## 9. Tiempo, teléfono, ajustes y migraciones

- **Tiempo**: fechas civiles en texto; «hoy» y «ahora» siempre en la zona del negocio (`America/Caracas`, UTC−4, sin horario de verano) con `businessNow(settings)`. Nunca `new Date()` en una regla de negocio. El reloj es inyectable (`server/lib/clock.js`, `setFixedInstant(iso)`) para congelar «ahora» en las pruebas.
- **Teléfono**: dígitos con código de país, formato WhatsApp. Venezuela por defecto (`0414 1234567` → `584141234567`); con `+` o `00` cualquier país. El mismo `normalizePhone` en servidor y pantalla. Es la llave con la que se busca, cancela, reagenda y se une al directorio.
- **Clienta recordada**: nombre y teléfono en `localStorage` del dispositivo (`nails-art:contact`), con `try/catch` en cada acceso (el modo privado lanza) y «No soy yo» para olvidarlos. No se envía a ningún otro sitio.
- **Hora a mano en el panel**: dos cajas (hora y minutos) más a. m./p. m. (`partsToTime`, `parseTypedTime`); los errores explican qué está mal en vez de adivinar.
- **Migraciones de una sola vez** (`MIGRATIONS` en `settings.service.js`): cada una tiene `id`, el update filtra `appliedMigrations: {$ne: id}` y añade el id con `$addToSet`, así corre una vez aunque lleguen peticiones simultáneas y respeta lo que el admin elija después. La primera: `2026-11-19-starts-every-30` movió los días con paso mayor a 30 a 30. Cuando cambie un valor por defecto y ya hay datos en producción, se hace así, no a mano en la base.
- Los días bloqueados de hace más de 60 días se limpian al bloquear uno nuevo.

## 9 bis. WhatsApp automático con Evolution API

Detalle completo: `docs/CAMBIOS-WHATSAPP.md` (qué y por qué) y `docs/whatsapp-evolution.md` (montar el servidor). Aquí va lo que hay que saber para tocarlo, diagnosticarlo o portarlo.

**Flujo.**

```
Reserva / cambio ──► API en Vercel ──► Evolution API en Render ──► WhatsApp de la clienta
                         ▲                     └── sesión de WhatsApp guardada en Postgres (Neon)
cron-job.org ────────────┘  cada 10 min: GET /api/cron/whatsapp con «Authorization: Bearer CRON_SECRET»
                              cada 5 min: GET / a Evolution para que Render no se duerma
```

1. Reservar, reagendar o cancelar guarda primero el mensaje en `notifications` con clave única y luego mira la conexión 1,5 s como mucho. Si está `open`, lo envía ya; si no, queda pendiente. La reserva nunca falla por WhatsApp.
2. El cron son dos trabajos de cron-job.org (desde el 10 dic 2026; antes era GitHub Actions): uno llama a la app cada 10 min y otro visita la raíz de Evolution cada 5 min para que no se duerma. La app encola recordatorios y manda lo pendiente antes de 13 s desde que llegó la petición.
3. Antes de cada envío se relee la cita y se rearma el texto; si la cita cambió o ya empezó, el mensaje se omite.

**Variables (solo nombres, nunca valores).**

| Dónde | Nombres |
|---|---|
| Vercel (Production) | `EVOLUTION_API_URL` (sin barra final), `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE` (opcional, `nails-art`), `CRON_SECRET` (16+ caracteres) |
| cron-job.org | trabajo `GET <app>/api/cron/whatsapp` cada 10 min con cabecera `Authorization: Bearer <CRON_SECRET>` (el mismo de Vercel); trabajo `GET <evolution>/` cada 5 min, sin cabeceras. Los secretos viejos de GitHub Actions (`CRON_SECRET`, `EVOLUTION_URL`, `APP_URL`) ya no se usan |
| Render | `AUTHENTICATION_API_KEY` (**debe ser igual** a `EVOLUTION_API_KEY` de Vercel), `SERVER_URL`, `DATABASE_CONNECTION_URI` (Neon) y las fijas del blueprint |

Sin `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` la app no envía nada y todo sigue igual. Tras cambiar variables en Vercel hay que redesplegar.

**Qué responde `/api/cron/whatsapp` y qué significa.**

| Respuesta | Estado de Evolution | Qué hacer |
|---|---|---|
| 401 | — | La cabecera de cron-job.org no lleva `Bearer ` más el mismo `CRON_SECRET` de Vercel, o el secreto es corto |
| 200 `skipped: not_configured` | — | Faltan las variables de Evolution en Vercel o falta redesplegar |
| 200 `skipped: disabled` | — | El interruptor general del panel está apagado |
| **503** | `connecting` o `unreachable` | Nadie escaneó el QR (instancia esperando vínculo), Render dormido, URL mala **o clave distinta** (ver abajo). cron-job.org lo marca como fallo; los mensajes esperan a la corrida siguiente |
| 200 con `connection: close` o `missing` | Desvinculado o instancia sin crear | **No envía nada y cron-job.org lo marca como éxito.** Hay que vincular en el panel |
| 200 con `connection: open` | Vinculado | Envía; `sent`, `failed`, `skipped` dicen cuánto |

**Clave distinta (401 de Evolution).** Si `EVOLUTION_API_KEY` de Vercel no coincide con `AUTHENTICATION_API_KEY` de Render, Evolution responde 401. El cron lo cuenta como `unreachable` y responde 503, así que desde cron-job.org se ve igual que «dormido». El panel sí lo distingue: Panel → WhatsApp muestra el error «Evolution API 401…». Arreglo: copiar la clave de Render a Vercel y redesplegar.

**Vincular el WhatsApp (QR).**

1. Panel → WhatsApp → «Conectar WhatsApp». La primera vez crea la instancia (`/instance/create`, `WHATSAPP-BAILEYS`); después pide un QR nuevo (`/instance/connect`).
2. En el teléfono del negocio: WhatsApp → Dispositivos vinculados → Vincular un dispositivo → escanear. El QR se renueva cada 40 s; sin cámara, «Vincular con el número de teléfono» y el código del panel.
3. Cuando diga «¡Listo! WhatsApp quedó conectado», mandar una prueba desde «Enviar una prueba».
4. Cambiar de teléfono: «Desconectar» y volver a vincular. Lo pendiente espera en la bandeja y sale al reconectar si aún sirve (recordatorio hasta 10 min antes; avisos hasta 6 h y nunca después de empezar la cita).

**Versión de Evolution.** Fija en `evoapicloud/evolution-api:v2.3.8` (la que era `latest` el 2026-12-10, mismo digest). Nunca `latest`: cambia sola en cada redespliegue de Render. Subirla a propósito y probando antes. Si el servicio se creó a mano en Render (no por blueprint), la etiqueta se cambia allí.

**Estado al 2026-12-10.** Código en `main` (PR #14 y #15). Variables puestas en Vercel y en GitHub; el deploy de producción es posterior a ellas. La Action del 10 dic despertó a Evolution (HTTP 200) y la app respondió 503: falta vincular el teléfono o la clave no coincide. Pendiente: crear los dos trabajos de cron-job.org, vincular y prueba real.

**Para portarlo a otro sistema de citas.** Ver §11 puntos 18–21. Cambiar `EVOLUTION_INSTANCE` por sistema (una instancia y un número por negocio), los textos de `shared/whatsapp-messages.js` y la zona horaria. Evolution usa WhatsApp Web, no la API oficial de Meta: usar WhatsApp Business y nunca envíos masivos.

## 10. Pruebas: qué protege cada una

`npm test` (concurrencia 1, MongoDB en memoria). Los nombres son los de los `it(...)`.

| Invariante | Prueba |
|---|---|
| Nunca hay doble reserva, ni con peticiones simultáneas | `never double books under concurrency`; `survives 120 random bookings without a double booking…` |
| Cancelar libera exactamente lo suyo | `frees exactly the cancelled appointment and nothing else` |
| Reagendar conserva código y QR y libera la hora vieja | `lets the client move her appointment, keeping code and QR…` |
| Una visita real no se mueve ni se cancela | `never moves or cancels a real visit…` |
| «Quitar asistencia» y cita atendida por error | `«Quitar asistencia» puts…`; `reschedules or cancels an appointment marked attended by mistake…` |
| Citas encuentra todo (sin acentos, cualquier orden, pasado y futuro) | `lists every appointment by default…`; `finds a past date in «Todas»…`; `opens «Todas» on today…` |
| Cita manual a cualquier tramo de 15 min, solo se rechazan choques reales | `books manually from the panel…`; `books by hand at random 15-minute times…` |
| Bloqueos de horario | `reserves a time range that clients can no longer book, and releases it` |
| Migración de una sola vez | `moves 60-minute days to 30 once…` |
| Cuentas, límites e intentos | `manages panel accounts…`; `locks login after 5 failures…`; `limits superadmin key attempts` |
| Superadmin y auditoría | `hidden superadmin mode: 403 without it…` |
| La tarjeta de pinturas sigue a la asistencia y un regalo se entrega una vez | `follows «Asistió» and «Quitar asistencia» by itself`; `two claims at once give one ticket` |
| Un sorteo se hace una vez y su lista no cambia | `draws once, freezes the list and never moves again` |
| Editar clienta propaga a sus citas | `renames and moves her phone, and her appointments follow` |
| Reglas puras de agenda, teléfono, búsqueda, hora | `shared/test/shared.test.js` |

## 11. Checklist para otro sistema de citas con admin

1. Fechas y horas como texto civil; «ahora» por la zona del negocio; reloj inyectable para pruebas.
2. Garantía antidoble reserva **en la base**: ticks de 15 min + índice único parcial; el error 11000 se traduce a 409. El chequeo previo es solo cortesía.
3. Reglas de agenda en un módulo compartido (`shared/`) que usan servidor y pantalla.
4. Bloqueos de horario como citas `kind: 'block'`, fuera de listas y contadores de citas.
5. `holdsSlot` separa «ocupa horario» de «estado»: una atendida sigue ocupando, una cancelada libera.
6. Reagendar en el sitio, con filtro de estado+fecha+hora actuales; `exclude` en la disponibilidad; no borrar y recrear.
7. Visitas reales son historia; la corrección es reversible («Quitar asistencia»); las marcadas por error en un día futuro se corrigen directo.
8. El panel es más flexible que el portal (horario, ventana, antelación, límite por teléfono) pero nunca acepta el pasado ni los solapes.
9. Listas del panel: vista por defecto que muestre todo (hoy y futuro, luego pasado), búsqueda tolerante a acentos y orden, contadores con el mismo criterio que la vista, orden estable con `_id`.
10. Directorio de clientas por teléfono; contadores reparables; la edición de nombre o teléfono se propaga a sus citas.
11. Códigos de error estables (`code`); la pantalla decide por el código.
12. Sesión con cookie `httpOnly` y huella de contraseña; CSRF por cabecera; límites de intentos guardados en la base (serverless).
13. Cuentas con tope, sin auto-borrado y nunca vacías, con «actuar → recontar → deshacer» contra carreras.
14. Borrado definitivo solo con el superadmin oculto y con auditoría que guarde copia.
15. Migraciones de una sola vez con `id` y `$addToSet`; nunca editar producción a mano.
16. Pruebas: reservas aleatorias simultáneas, cancelar libera solo lo suyo, historial, reloj fijo, límites de intentos.
17. Documentar en el mismo PR: API.md, esta memoria y una entrada en §13.
18. Mensajes a la clienta (WhatsApp u otro canal) por **bandeja de salida**: se guarda primero con clave única por mensaje, se envía después, y el envío nunca tumba la reserva. El texto se rearma justo antes de enviar con la cita actual; si la cita cambió, el mensaje viejo se descarta.
19. Un envío que se cortó por tiempo **no se reintenta solo** («Sin confirmar» + «Reintentar» manual); solo se reintenta lo que seguro no salió.
20. Límites contra abusos por número (no solo por IP) en las rutas públicas que disparan mensajes; lo que hace el admin desde el panel siempre se avisa y no gasta el cupo.
21. Trabajo programado con plazo contado desde que llegó la petición y sin empezar envíos que no alcanza a terminar; en planes gratis, cron externo (cron-job.org; GitHub Actions retrasa o salta corridas) y servidor de WhatsApp aparte.

Adaptaciones que Nails Art no necesita (sugerencias, aún sin probar aquí):

- **Varias profesionales, mesas o salas**: el índice debe incluir el recurso, por ejemplo `{resourceId, date, occupiedTicks}`, y la disponibilidad se calcula por recurso.
- **Otra zona horaria**: `timezone` va en los ajustes del negocio; revisa que no quede ningún `America/Caracas` fijo en el código.
- **Otro país**: el teléfono por defecto (`DEFAULT_COUNTRY_CODE`) y `isVenezuelanNational` son de Venezuela; cámbialos antes de reutilizar `shared/phone.js`.

## 12. Trampas ya encontradas

- **Una vista por defecto restrictiva «esconde» citas.** Si el calendario muestra una cita, la lista tiene que poder encontrarla (`d8c0436`).
- **Marcar asistencia en un día futuro es casi seguro un error**: se bloquea (`FUTURE_DATE`) y se deja una salida (mover, cancelar o «Quitar asistencia»).
- **Los contadores se desfasan si cada flujo los toca a mano.** Todo cambio que cancele, mueva o quite una visita pasa por `undoVisit`.
- **Paginación inestable** si el orden no termina en `_id`.
- **«Contar y luego crear» falla con peticiones simultáneas** (tope de cuentas, última cuenta): actuar, recontar y deshacer.
- **iOS**: `overflow: hidden` en el modal no basta (la página salta al cerrar); se fija el body. El QR de la imagen descargable se pinta desde sus módulos y no decodificando una imagen en data-URL, que fallaba en silencio en teléfonos (`aa7cdd0`).
- **Nombres de servicio cortados a 40 caracteres**: el límite pasó a 80 (`54d94bb`).
- **MongoDB local dentro de OneDrive** tarda más de 10 s en arrancar: `launchTimeout` de 60 s (`8234ac8`).
- **Nombres con acentos descompuestos** (`i` + U+0301) no coinciden con una regex simple: la búsqueda admite marcas combinantes.
- **`autoIndex: false`** en producción: si el índice único no existe, no hay garantía antidoble reserva (§3).
- **Un reintento automático tras un timeout duplica mensajes**: Evolution pudo haberlo enviado. Separar «nunca salió» (`ECONNREFUSED`, `ENOTFOUND`, TLS…) de «quizás salió» (`c4cc5f3`).
- **Una función serverless que muere a mitad de envío** deja el mensaje en `sending`; si otra corrida lo retoma, sale dos veces. Nunca retomar `sending` solo (`c4cc5f3`).
- **El mismo WhatsApp escrito de dos formas** (México +52 1, Argentina +54 9, Brasil) se salta los límites por número: contar con `whatsappCanonical`/`whatsappSpellings` (`c4cc5f3`).
- **Un nombre como «evil.com»** se vuelve enlace en WhatsApp: el saludo usa solo letras del primer nombre (`c4cc5f3`).
- **Render gratis se duerme** y tarda hasta un minuto en despertar; Vercel solo espera segundos: el cron responde 503; el trabajo de 5 min de cron-job.org lo mantiene despierto.
- **Imagen `latest` en Render** puede cambiar el comportamiento en cualquier redespliegue: versión fija (`v2.3.8` desde 2026-12-10).
- **Una clave distinta entre Vercel y Render se ve como «dormido»** en el cron (503): el error real solo aparece en Panel → WhatsApp («Evolution API 401…»).
- **WhatsApp desvinculado (`close`) deja el cron en verde** sin enviar nada: el verde del cron no prueba que salgan mensajes; mirar Panel → WhatsApp.

## 13. Registro de cambios lógicos

### 2026-12-24 · Ticket dorado, premios por niveles y recomendadas (rama `c-orange/modest-galileo-h8eznh`)

- Qué cambió: la tarjeta también se llena por volver pronto y por recomendar; los premios son una lista editable y se entregan con un ticket dorado que vence.
- Por qué: orden de Tiago.
- **Regla para otros sistemas:** el ticket vive **dentro** del movimiento que lo paga (`LoyaltyMove.ticket`). Una sola escritura cobra y crea el ticket, sin transacciones. Anular solo cambia `ticket.status`; los anulados no suman en el saldo.
- «Vencido» no se guarda: sale de `expiresOn` y del día del negocio. Usar o anular es una actualización condicionada al estado, así dos toques no lo gastan dos veces.
- Una recomendada pertenece a una sola amiga (`Client.referredBy`, escrito solo si está vacío).
- **Demo y estreno:** `Settings.loyaltyStartsOn` vacío o futuro = demo (`isLoyaltyDemo`). No está en las reglas ni en ningún formulario, a propósito. Lo de la demo va marcado (`LoyaltyMove.demo`, `Client.demoReferredBy`) y el modo real nunca lo lee; no se borra nada.
- **Para activarlo, solo cuando Tiago diga el día:** agregar a `MIGRATIONS` en `server/services/settings.service.js` `{ id: '<hoy>-loyalty-starts', update: { $set: { loyaltyStartsOn: 'AAAA-MM-DD' } } }` y desplegar. Puede ser un día futuro: cambia solo a medianoche del negocio.
- `seq` cuenta juntos los movimientos de demo y los reales: su índice único es por clienta.
- El ticket se dibuja en el navegador (`shared/gold-ticket-draw.js`): no depende del módulo nativo y funciona igual en Cloudflare.
- **Trampa:** en zod, el `superRefine` de un objeto puede correr aunque un arreglo haya fallado su mínimo; hay que cuidar la lista vacía o responde 500.
- Pruebas: `server/test/loyalty.test.js`, `shared/test/loyalty-rules.test.js`.

### 2026-12-24 · Fidelidad con pinturas y sorteos (beta); listo para Cloudflare (rama `c-orange/modest-galileo-h8eznh`)

- Qué cambió: sección «Fidelidad» en el panel (tarjetas y sorteos) y una segunda forma de desplegar, en Cloudflare, sin tocar la de Vercel.
- Por qué: orden de Tiago, tomando la fidelidad de Barber OS.
- **Regla para otros sistemas:** el saldo de la tarjeta **no se guarda**; es visitas atendidas + movimientos (`LoyaltyMove`). Así «Quitar asistencia», editar el teléfono o borrar una cita nunca lo descuadran. Cada movimiento lleva `seq` con índice único por clienta: dos entregas a la vez chocan (409).
- **Regla para sorteos:** el azar ocurre en el servidor (`crypto.randomInt`); al sortear se guarda la lista completa. La pantalla solo anima un resultado ya decidido.
- **Cloudflare:** la API de Express corre en un Durable Object para conservar la conexión de Mongoose. Al recrearse el objeto en el mismo proceso, la conexión vieja no se puede usar ni cerrar: `forgetConnection()` la suelta.
- Archivos: `shared/{loyalty,raffle}.js`, `server/services/{loyalty,raffle}.service.js`, `src/components/admin/{loyalty,raffles}/`, `cloudflare/`, `wrangler.jsonc`.
- Pruebas: `server/test/loyalty.test.js`, `server/test/cloudflare.test.js`, `shared/test/loyalty-rules.test.js`.
- **Trampa:** al empaquetar para Workers, `qrcode` y `mongoose` entran en su versión de navegador; `qrcode` compila bien y falla con 500 **al reservar**. Se fuerza la de servidor en `alias`. Un simulacro de despliegue no lo detecta: hay que reservar de verdad en `wrangler dev`.

### 2026-12-11 · «Enviar los de mañana», últimos mensajes y 58 pruebas de casos extremos (PR #29, #30)

- **Incidente:** «Enviar todos» mandó un mes de confirmaciones pendientes, vencidas y revividas, cuando Tiago solo quería los recordatorios de mañana. **Regla para cualquier sistema:** un envío masivo nunca debe ser el botón principal. El principal va acotado («los de mañana»); el masivo pide confirmación y dice qué fechas toca (CAMBIOS-WHATSAPP §5.5).
- **Recordatorio adelantado con el botón** (`queueDueReminders({onlyDate, anyTime})`): usa la regla de la noche anterior aunque el modo sea otro. Nunca se adelanta si su confirmación todavía espera (`noticeWaiting`) o si salió hoy y prometió uno para más tarde (`toldToday`): esa promesa la cumple el trabajo programado. `dryRun` cuenta lo mismo que envía.
- **«Su noche anterior»** (`toldWhenBooked`) solo cuenta si la confirmación llegó **antes del día de la cita** (mira `sentAt`). Una confirmación entregada tarde, la mañana misma tras una caída, ya no le quita el recordatorio del día.
- **Lista del panel:** el filtro de los ocultos va en el aggregate (`$lookup` + `$match`) antes del `$limit`. Filtrar después del límite dejaba la lista corta o vacía.
- **Cómo se probó:** 3 agentes escribieron 58 pruebas de casos extremos (`server/test/whatsapp-edge-{timing,panel,send}.test.js`). Otros 3 revisaron cada falla antes de contarla como real. Encontraron 3 bugs reales, corregidos. 237/237.
- **Trampa:** los agentes corrieron en el mismo checkout, cada uno con su propio archivo de pruebas. La opción `isolation: 'worktree'` falla si la carpeta de la sesión no es un repo git.

### 2026-12-11 · «Noche anterior» y «mismo día» juntos; el respaldo es el del panel (rama `fix/recordatorio-noche-y-mismo-dia`)

- **Síntoma (Tiago, 20:16):** las citas de mañana no recibieron el aviso de las 7 p. m. El código y los cron estaban bien: el panel estaba en «Un rato antes · 1 h 30», que es excluyente con «La noche anterior». Tiago creía que el 1 h 30 era el respaldo del mismo día.
- **Regla nueva:** en «La noche anterior», quien reserva después de esa hora recibe el recordatorio el mismo día `reminderMinutes` antes, el valor del panel, con un máximo de 3 horas (`sameDayLead`, `SAME_DAY_OPTIONS`). Antes eran 2 horas fijas (`EVENING_FALLBACK_MINUTES`, ya no existe). Siguen las reglas de antes: nunca antes de las 7:00, 30 min de margen y nada el mismo día si la confirmación le llegó esa noche.
- **Panel:** el modo «La noche anterior» muestra dos campos: la hora del aviso de la noche y «Reservó después de esa hora».
- **Trampa:** `reminderWhen` distingue «la noche anterior» de «X antes» porque el aviso de la noche siempre es mayor de 3 horas. Si alguien sube `SAME_DAY_MAX_MINUTES`, hay que revisar esa comparación.
- Pruebas: +4 en `whatsapp.test.js`: 1 h 30 el mismo día, la noche sin repetir, cambio de modo a las 8:20 p. m. y tope de 3 horas.

### 2026-12-11 · Sin recordatorio el mismo día si reservó anoche; WhatsApp vigilado (rama `fix/evolution-y-recordatorio`)
- Qué cambió:
  - Con el modo «noche anterior», quien reserva el día antes, después de la hora del recordatorio, ya no recibe el «2 horas antes» el día de la cita si su confirmación (o el aviso del cambio) le llegó esa noche. A las 6:00 cuenta como confirmada («reservó anoche»).
  - «No respondió» solo sale si de verdad le llegó el recordatorio. Si no salió, queda por revisar.
  - La agenda de las 6:00 mira la conexión antes de enviar y se reintenta a las 6:10, 6:20 y 6:30.
  - Nuevo `/api/cron/whatsapp-health`: 503 la primera hora en que WhatsApp no está abierto (luego 200 con `ok:false`, para que cron-job.org no lo apague) y reconexión sola de una sesión caída.
- Por qué: orden de Tiago: si la confirmación le llegó anoche, no mandarle otro mensaje el mismo día; que WhatsApp esté conectado siempre y que alguien se entere si se cae.
- Regla para otros sistemas:
  - Un trabajo que envía a un servidor que puede estar dormido mira la conexión antes. Un envío que vence por tiempo queda «sin confirmar» y nunca se reintenta solo.
  - Un estado «no respondió» exige que se haya preguntado.
  - El chequeo de salud va aparte de los trabajos que hacen el trabajo: si cron-job.org lo desactiva por fallar, no se pierde nada.
- Archivos: `shared/whatsapp-messages.js` (`reminderLead`), `server/services/agenda.service.js` (`quietState`, `runAgendaJob`), `server/services/whatsapp-health.service.js`, `server/lib/evolution.js` (`reconnectInstance`), `server/models/Settings.js` (`whatsappReconnectAt`).
- Pruebas: `server/test/agenda.test.js` (5 nuevas) y `booked the evening before…` en `server/test/whatsapp.test.js`.
- Trampa: en las pruebas, `createdAt` de Mongoose usa el reloj real, no `setFixedInstant`. Hay que retrocederlo con `Appointment.collection.updateMany`, o el aviso parece de 0 minutos.

### 2026-12-11 · Reconfirmación por WhatsApp y «Agenda de hoy» a las 6:00 (rama `feat/agenda-y-galeria`)
- Qué cambió: el recordatorio de la noche anterior pide reconfirmar con sus palabras. Un webhook de Evolution guarda las respuestas de números con cita hoy o mañana. A las 6:00, `/api/cron/agenda` las lee con Gemini y guarda `appointment.reconfirmation`; luego manda la agenda del día al chat propio del WhatsApp vinculado. El panel muestra el estado y tiene «Ya confirmó».
- Por qué: orden de Tiago: que Karen no revise chat por chat; temprano sabe quién viene y a quién escribirle.
- Regla para otros sistemas: la IA solo confirma con CONFIRMA y confianza ≥ 0,8; nunca cancela ni mueve. Audio o foto no van a la IA. Gemini caído = todo «por revisar». Lo que marca el salón (`by: 'salon'`) no se pisa. Reagendar borra la reconfirmación. La agenda sale una vez por día (clave `agenda:<fecha>`); un segundo llamado reutiliza lo decidido y no vuelve a llamar a Gemini. El token del webhook sale de `EVOLUTION_API_KEY` (HMAC) y se registra solo; solo se guarda el hash de la URL.
- Archivos: `server/services/agenda.service.js`, `server/routes/webhooks.routes.js`, `server/models/InboundMessage.js`, `server/lib/evolution.js` (`setWebhook`), `src/components/admin/appointments/Reconfirmation.jsx`.
- Pruebas: `server/test/agenda.test.js` (8).
- Trampa: WhatsApp nuevo manda `@lid` en `remoteJid`; el teléfono viene en `remoteJidAlt` o `senderPn`. Sin trabajo de las 6:00 en cron-job.org no sale nada.

### 2026-12-11 · WhatsApp manda el ticket completo, no solo el QR (rama `feat/whatsapp-ticket-elegante`)
- Qué cambió: la confirmación y la reagendada por WhatsApp llevan la imagen del «Comprobante de cita» (logo, QR, código, nombre, servicio, fecha, hora, Instagram), igual a «Descargar ticket».
- Por qué: orden de Tiago: el QR cuadrado solo se veía feo; la clienta debe recibir el ticket bonito directo en WhatsApp.
- Regla para otros sistemas: una imagen que existe en el navegador y en el servidor se dibuja una sola vez en `shared/` sobre la API de Canvas 2D; el servidor usa `@napi-rs/canvas` con las fuentes del sitio guardadas en el repo y trazadas a la función. Si el dibujo falla, se manda lo de antes: una imagen bonita nunca frena un mensaje.
- Archivos: `shared/ticket-draw.js`, `src/lib/ticket-image.js`, `server/lib/ticket-image.js`, `server/assets/fonts/`, `server/services/notification.service.js` (`ticketImageFor`), `next.config.mjs`.
- Pruebas: `server/test/ticket-image.test.js` y `confirms with the ticket as an image…` (mide 1080 × 1620).
- Trampa: las fuentes y el logo por defecto se leen del disco en la función; sin `outputFileTracingIncludes` no llegan a Vercel y sale el QR solo.

### 2026-12-10 · El cron de WhatsApp pasa de GitHub Actions a cron-job.org (PR #21)
- Qué cambió: se borró `.github/workflows/whatsapp-cron.yml`. Dos trabajos en cron-job.org: `GET /api/cron/whatsapp` cada 10 min con `Authorization: Bearer CRON_SECRET`, y `GET` a la raíz de Evolution cada 5 min. La ruta de la app no cambió.
- Por qué: GitHub retrasa o salta las corridas programadas (15 a 60 min) y las apaga tras 60 días sin actividad; un recordatorio podía salir tarde o no salir.
- Regla para otros sistemas: §9 bis (tabla del cron) y §11 punto 21. Crear los trabajos antes de borrar el viejo.
- Archivos: `.github/workflows/whatsapp-cron.yml` (borrado), `docs/whatsapp-evolution.md`, `docs/CAMBIOS-WHATSAPP.md` (4.12), `README.md`, `.env.example`.

### 2026-12-10 · Evolution con versión fija y diagnóstico del 503 (rama `claude/evolution-version-fija`)
- Qué cambió: el blueprint de Render usa `evoapicloud/evolution-api:v2.3.8` en vez de `latest`; los pendientes de los docs dicen dónde está la configuración. Sin cambio de lógica en la app.
- Por qué: `latest` puede cambiar el comportamiento sin aviso; y la Action del 10 dic respondió 503 aunque las variables ya estaban, por falta de vínculo o clave distinta.
- Regla para otros sistemas: §9 bis (versión fija, tabla del cron, cómo vincular).
- Archivos: `deploy/evolution/render.yaml`, `docs/whatsapp-evolution.md`, `docs/CAMBIOS-WHATSAPP.md`.

### 2026-12-08/09 · WhatsApp automático con Evolution API y su endurecimiento (`e24e01f`, PR #14 · `c4cc5f3`, PR #15)
- Qué cambió: la app le escribe sola a la clienta desde el WhatsApp del negocio: confirmación, recordatorio (1 h por defecto, de 30 min a 3 h), aviso de reagendada (hora vieja tachada) y de cancelada. Panel → WhatsApp: QR para vincular, interruptores, prueba, vista previa e historial con «Reintentar». La clienta puede mover su cita ella misma hasta 3 veces.
- Por qué: antes la clienta solo podía mandar su ticket a mano con un enlace `wa.me`.
- Regla para otros sistemas: §11 puntos 18–21. Bandeja `notifications` con clave única (`confirmation:<cita>`, `rescheduled:<cita>:<n>`, `reminder:<cita>:<fecha>:<hora>`, `cancelled:<cita>`), vencimiento (recordatorio hasta 10 min antes; avisos hasta 6 h y nunca después de empezar la cita), máximo 4 intentos, límite de 6 avisos por número en 24 h (`bySalon` no cuenta), cron cada 10 min por GitHub Actions con `CRON_SECRET` comparado por hash en tiempo constante, 503 mientras Evolution duerme o vincula. Sin `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` no se envía nada y todo sigue igual.
- Archivos: `server/services/notification.service.js`, `server/lib/evolution.js`, `server/models/Notification.js`, `server/routes/whatsapp.routes.js`, `server/routes/jobs.routes.js`, `shared/whatsapp-messages.js` (`willGetReminder`), `shared/phone.js`, `src/components/admin/whatsapp/`, `.github/workflows/whatsapp-cron.yml`, `deploy/evolution/render.yaml`.
- Pruebas: `server/test/whatsapp.test.js`, por ejemplo `a send that timed out is never resent by itself, only with «Reintentar»`, `stops notices to one number after 6 in a day, and the panel shows it`, `answers 503 while Evolution is asleep or linking, so the scheduler tries again`.
- Trampa: ver §12 (timeouts ambiguos, `sending` huérfano, números de MX/AR/BR, nombres que son dominios, Render dormido). El detalle completo está en `docs/CAMBIOS-WHATSAPP.md`.

### 2026-11-27 · Reagendar desde cualquier día, historial de clienta y Citas que encuentra todo (`d8c0436`, PR #12)
- Qué cambió: «Reagendar» y «Cancelar» para cualquier cita pendiente, sea de ayer o de dentro de dos meses. Citas abre en «Todas» (hoy y lo que viene, luego el pasado); la búsqueda ignora acentos y orden de palabras. Tocar una clienta abre su historial y su próxima cita. «Asistió» solo desde el día de la cita; «Quitar asistencia» (`PATCH /api/admin/appointments/:id/reopen`) deshace una visita.
- Por qué: la dueña no encontraba una cita que el calendario sí mostraba, y tres citas de diciembre se habían marcado «Asistió» en noviembre por error.
- Regla para otros sistemas: §5 y §7 (visita real = historia; vistas con el mismo criterio que sus contadores; `undoVisit` en cada cambio que deshace una visita).
- Archivos: `appointment.service.js` (`listAppointments`, `aheadThenPast`, `assertChangeable`, `reopenAppointment`, `completeAppointment`), `client.service.js` (`getClientDetail`, `undoVisit`), `shared/search.js`.
- Pruebas: bloque `agenda: search, views, rescheduling and client history (2026-11-27)`.

### 2026-11-20 · Reagendar en el sitio, en el panel y en el portal (`1a66e1b`)
- Qué cambió: la cita se mueve conservando `_id`, código y QR; la clienta tiene «Mis citas» con «Reagendar» y «Cancelar» (antes solo «Cancelar»). `/days` y `/availability` aceptan `exclude`.
- Por qué (según el código): así el ticket que la clienta ya tiene sigue funcionando y nada se borra; el índice único sigue impidiendo el doble reservado.
- Regla para otros sistemas: §6.
- Archivos: `appointment.service.js` (`moveAppointment`, `rescheduleByClient`, `rescheduleByAdmin`), `availability.service.js` (`excludeId`), `RescheduleView.jsx`, `AgendaModals.jsx`.
- Pruebas: bloque `rescheduling`.

### 2026-11-19 · Inicios cada 30 min, migración de una vez, hora en dos cajas, clienta recordada, editar clientas (`54d94bb`, `dfefcac`)
- Qué cambió: los inicios salen cada 30 min por defecto y una migración idempotente movió los días de 60 min a 30 (el admin puede elegir otro paso después). La hora de «Nueva cita» se escribe en dos cajas con a. m./p. m. El portal recuerda nombre y teléfono en el dispositivo. «Editar» clienta propaga nombre y teléfono a sus citas (`409 PHONE_TAKEN`).
- Por qué: Tiago pidió inicios cada 30 min; en el teclado numérico del teléfono no hay «:», por eso la hora va en dos cajas.
- Regla para otros sistemas: §9 (migraciones con `id`) y §7 (edición propagada).
- Pruebas: `moves 60-minute days to 30 once…`, `renames and moves her phone…`, `reads hours typed by hand`.

### 2026-11-17 · Superadmin oculto, QR descargable y hora escrita a mano (`494acd9`, `2033c7e`, `903f01d`, `8234ac8`)
- Qué cambió: modo superadmin de 15 min con borrado definitivo auditado; `GET /api/admin/appointments/:id/ticket` devuelve el ticket con QR (se genera al vuelo si faltaba) y la cita manual muestra el QR y la descarga del mismo ticket del portal (en lugar de los botones de WhatsApp y copiar), porque quien reserva es la dueña por la clienta y se lo envía; la hora de «Nueva cita» se escribe a mano en tramos de 15 min.
- Regla para otros sistemas: §8 (superadmin) y §3 (el QR se puede regenerar desde el código).
- Pruebas: `hidden superadmin mode…`, `limits superadmin key attempts`, `returns the ticket with its QR…`.

### 2026-11-16 · Base: guarda antidoble reserva, citas manuales, bloqueos y cuentas (`3fd9e55`, `2b7125b`, `a13b8e2`, `fd1b428`, `a9745c6`)
- Qué cambió: índice único parcial `(date, occupiedTicks)`; citas manuales y `kind: 'block'`; calendario por semana; sección «Cuentas» y retiro del alta web.
- Regla para otros sistemas: §3, §4 y §8.
- Trampa: dos borrados o dos creaciones de cuenta a la vez podían vaciar el panel o pasar el tope (`fd1b428`): ver «actuar → recontar → deshacer».
