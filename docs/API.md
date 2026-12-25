# API REST · Nails Art

Express 5 montado en `/api` (dentro de Next en `src/pages/api/[...path].js`; suelto con `npm run api`).

## Convenciones

- JSON en ambos sentidos. Fechas civiles `YYYY-MM-DD`, horas locales `HH:mm` (zona `America/Caracas`), instantes en ISO UTC.
- Teléfonos guardados como dígitos con código de país (`584141234567`). Las entradas aceptan `0414 123 4567`, `+58 414…`, `+57 300…`.
- **CSRF:** toda petición que no sea `GET` lleva la cabecera `X-Requested-With: nails-art` (si falta → `403`).
- **Sesión del panel:** cookie `na_admin` (`HttpOnly`, `SameSite=Lax`, `Secure` en producción, 12 h).
- **Errores:** `{ error, code?, details?: [{ path, message }] }`. Códigos HTTP: `400` JSON inválido o id inválido, `401` sin sesión, `403` CSRF o clave de instalación incorrecta, `404`, `409` conflicto, `410` instalación ya hecha, `413` cuerpo demasiado grande, `422` validación o regla de negocio, `429` demasiados intentos, `503` servicio o configuración no disponible.
- Listas paginadas: `?page&limit` → `{ items, total, page, pages, limit, summary }`.

## Públicas

### `GET /api/health`
`{ ok: true }` (no toca la base).

### `GET /api/settings`
```json
{ "settings": {
  "businessName": "Nails Art", "phone": "584147368595",
  "instagramUrl": "https://www.instagram.com/nailsart.sc", "logoUrl": "/logo.png",
  "timezone": "America/Caracas",
  "themeColors": { "primary": "#4B1C71", "secondary": "#D3B0F4", "accent": "#8E3FC7", "background": "#F8F2FE", "text": "#2A0F40" },
  "workingHours": [{ "dayOfWeek": 1, "isOpen": true, "openTime": "08:30", "closeTime": "19:00", "breakStart": "12:30", "breakEnd": "14:00", "slotDurationMinutes": 60 }],
  "services": [{ "key": "manicura", "name": "Manicura", "durationMinutes": 60 }],
  "booking": { "windowDays": 30, "minLeadMinutes": 60, "maxActivePerPhone": 3 },
  "blockedDates": [{ "date": "2026-12-24" }],
  "now": { "date": "2026-11-16", "minutes": 600, "time": "10:00" }
} }
```
`services` solo trae los activos. `now` es la hora del negocio (no la del navegador).

### `GET /api/appointments/days?service=manicura`
Estado de cada fecha de la ventana de reservas para ese servicio.
```json
{ "days": [{ "date": "2026-11-16", "status": "available", "freeSlots": 7 }],
  "from": "2026-11-16", "to": "2026-12-16", "now": {…}, "service": { "key", "name", "durationMinutes" } }
```
`status`: `available` · `full` · `closed` · `blocked` · `past` · `out_of_window`.

### `GET /api/appointments/availability?date=YYYY-MM-DD&service=manicura`
```json
{ "date": "2026-11-21", "bookable": true, "reason": null, "reasonLabel": null,
  "slots": [{ "time": "08:30", "endTime": "09:30", "available": true }],
  "service": {…}, "now": {…} }
```
Las horas pasadas (o dentro de la antelación mínima) no aparecen; las ocupadas vienen con `available: false`.
`reason`: `full` · `closed` · `blocked` · `past` · `out_of_window`.

### `POST /api/appointments`
Cuerpo: `{ serviceKey, date, timeSlot, clientName, clientPhone }` (+ `website` vacío: campo trampa).
`201 { appointment: { id, clientName, clientPhone, serviceKey, serviceName, durationMinutes, date, timeSlot, endTime, bookingCode, qrDataUrl, status, createdAt } }`
Errores de negocio (`code`): `409 SLOT_TAKEN`, `422 INVALID_TIME`, `422 DATE_UNAVAILABLE`, `422 SERVICE_UNAVAILABLE`, `422 MAX_ACTIVE_REACHED` (3 citas activas por teléfono), `422 VALIDATION`, `429 RATE_LIMITED` (12 reservas/hora por IP).

### `GET /api/appointments/by-phone/:phone`
Citas confirmadas que aún no empiezan: `{ appointments: [{ id, clientFirstName, serviceName, date, timeSlot, endTime, status }] }`. Nunca devuelve código ni QR. Límite: 30 búsquedas cada 10 min por IP.

### `PATCH /api/appointments/:id/cancel`
Cuerpo `{ phone }`; debe coincidir con el de la cita. `200 { appointment }`. Errores: `404 APPOINTMENT_NOT_FOUND`, `409 NOT_ACTIVE`, `422 ALREADY_STARTED`.

## Acceso al panel

### `GET /api/auth/status`
`{ authenticated, admin: { id, username, role } | null }`

El alta web (`POST /api/auth/setup`) se retiró el 2026-11-16. Cuentas nuevas: `POST /api/admin/accounts` o `npm run admin:create`. Contraseñas: mínimo 6 caracteres.

### `POST /api/auth/login`
`{ username, password }` → `{ admin }` + cookie. `401 BAD_CREDENTIALS` (mismo mensaje exista o no el usuario), `429` tras 5 fallos en 15 min por IP.

### `POST /api/auth/logout` · `GET /api/auth/session`

## Panel (requieren sesión)

### `PUT /api/settings`
Actualización parcial con cualquiera de: `businessName`, `phone`, `instagramUrl`, `logoUrl` (ruta `/…`, URL `https://…` o `data:image/png|jpeg|webp;base64,…` hasta ~2 MB), `themeColors` (5 hex), `workingHours` (7 días), `services`, `booking` (`windowDays`, `minLeadMinutes`, `maxActivePerPhone`), `notifications` (ver [WhatsApp](#whatsapp)). Responde `{ settings }` completo.

### `GET /api/admin/settings`
Configuración completa (incluye servicios inactivos y motivos de días bloqueados).

### `POST /api/appointments/verify`
`{ code, markAttended? }` → `{ appointment, attended, warnings: string[], canMarkAttended, now }`. `404 CODE_NOT_FOUND`; con `markAttended` sobre una cita ya atendida o cancelada → `409`; sobre una cita de un día futuro → `422 FUTURE_DATE` (`canMarkAttended` es `false` hasta su día).

### `GET /api/admin/appointments?view=&date=&q=&page=&limit=`
`view`: `all` (por defecto desde el 2026-11-27; sin fecha, primero de hoy en adelante y luego el pasado) · `today` (sin las canceladas, como su contador) · `completed` · `cancelled` · `upcoming`. `upcoming` = toda cita no cancelada de un día posterior, más las de hoy aún pendientes (incluye las de días futuros marcadas como atendidas por error, para poder corregirlas). `date` acota la vista (una fecha fuera de ella no encuentra nada). `q` busca por nombre sin importar tildes ni el orden de las palabras (todas deben aparecer), por dígitos del teléfono (3 o más) o por código.
Ítems: `{ id, clientName, clientPhone, serviceKey, serviceName, durationMinutes, date, timeSlot, endTime, bookingCode, status, cancelledAt, cancelledBy, completedAt, createdAt }`.
`summary: { all, today, upcoming, completed, cancelled }`. Incluye `now` (fecha y hora del salón, mismo formato que en `GET /api/settings`) para que el panel sepa qué es «hoy».

### `PATCH /api/admin/appointments/:id/complete`
`{ appointment }`. `409` si ya estaba atendida o cancelada; `422 FUTURE_DATE` si la cita es de un día futuro.

### `PATCH /api/admin/appointments/:id/cancel`
`{ appointment }`. Cancela una cita pendiente de cualquier día (también libera horarios ocupados), o una de un día futuro marcada como atendida por error (se le resta esa visita a la clienta). `409 ATTENDED` si es una visita real (atendida hoy o antes: primero «Quitar asistencia»), `409` si ya estaba cancelada.

### `PATCH /api/admin/appointments/:id/reopen` («Quitar asistencia»)
`{ appointment }`. Una cita atendida vuelve a pendiente en la misma hora (su horario sigue ocupado) y se le resta esa visita a la clienta. `409 NOT_COMPLETED` si no estaba atendida.

### `PATCH /api/admin/appointments/:id/reschedule`
`{ date, timeSlot }` → `{ appointment }`. Mueve una cita pendiente de cualquier día (pasada, de hoy o de meses adelante), o una de un día futuro marcada como atendida por error, a cualquier hora libre desde ahora, aunque esté fuera del horario o de la ventana de reservas. Conserva `_id`, código y QR; guarda `previousDate`, `previousTimeSlot`, `rescheduledAt`, `rescheduledBy`. Esa cita atendida vuelve a pendiente y se le resta la visita a la clienta. `409 ATTENDED` para una visita real (atendida hoy o antes). `409 SLOT_TAKEN` si choca, `422 PAST_TIME` si la hora ya pasó, `422 SAME_TIME`, `409 NOT_ACTIVE` si está cancelada.

### `GET /api/admin/appointments/:id/ticket`
Ticket de una cita con su QR (`{ ticket: { …, qrDataUrl, qrText } }`), para volver a descargarlo desde el detalle de la cita en Citas o Calendario. Los horarios ocupados responden `404`.

### `POST /api/admin/appointments` (cita manual)
`{ serviceKey, date, timeSlot, clientName, clientPhone }` → `201 { appointment }` con `qrDataUrl`, `qrText` y `source: 'admin'`. Acepta cualquier hora en tramos de 15 min (también fuera del horario, del rango de reservas y del límite por teléfono). `409 SLOT_TAKEN` si choca, `422 PAST_TIME` si ya pasó.

### `POST /api/admin/time-blocks` (ocupar horario)
`{ date, start, end, reason? }` → `201 { block }` (`kind: 'block'`). Las clientas no pueden reservar ese rango. No cuenta en Citas ni en sus totales; sí en el calendario (`blockedMinutes`, ítems con `kind`). `409 TIME_TAKEN` si choca. Se libera con `PATCH /api/admin/appointments/:id/cancel`.

### Cuentas del panel
Todas las cuentas son `superadmin` (acceso completo). Máximo 5.

- `GET /api/admin/accounts` → `{ items: [{ id, username, role, createdAt, lastLoginAt, isSelf }], max }`.
- `POST /api/admin/accounts` `{ username, password, passwordConfirm }` → `201 { account }`. `409 USERNAME_TAKEN` (con `details` en `username`), `409 ACCOUNTS_FULL`.
- `PATCH /api/admin/accounts/:id/password` `{ password, passwordConfirm, currentPassword? }` → `{ account }`. Para tu propia cuenta `currentPassword` es obligatoria (`422 CURRENT_PASSWORD_INVALID`) y la cookie se renueva; para otra cuenta no se pide y sus sesiones abiertas dejan de valer.
- `DELETE /api/admin/accounts/:id` → `{ ok: true }`. `409 ACCOUNT_SELF` si intentas borrar la tuya; `404 ACCOUNT_NOT_FOUND`.

### Modo superadmin oculto

Se abre con cuatro toques rápidos sobre el título de cualquier sección del panel. Eleva la sesión actual durante 15 minutos con la cookie `HttpOnly` `na_super`, ligada a esa cuenta; cerrar sesión también la borra.

- `GET /api/admin/super` → `{ active, expiresAt }`.
- `POST /api/admin/super/unlock` `{ key }` → `{ active: true, expiresAt }`. La clave es `1111`, fija por orden de Tiago, y solo se comprueba en el servidor. Clave mala: `401 BAD_SUPER_KEY`. Tras 5 fallos en 15 minutos (por cuenta e IP): `429 RATE_LIMITED`.
- `POST /api/admin/super/lock` → `{ active: false }`.
- `DELETE /api/admin/super/clients/:id` → `{ deleted: { clients: 1, appointments: n } }`. Borra la clienta y todas las citas con su teléfono.
- `DELETE /api/admin/super/appointments/:id` → `{ deleted: { appointments: 1 } }`. Borra una cita o un horario ocupado y lo descuenta de los contadores de la clienta.
- Sin el modo activo, los `DELETE` responden `403 SUPER_REQUIRED`. Cada borrado queda en la colección `purgelogs` con la cuenta, la hora y una copia de lo borrado.

### `GET /api/admin/clients?q=&page=&limit=`
Ítems: `{ id, name, phone, totalAppointments, completedAppointments, lastAppointmentDate, lastVisitDate, nextAppointment, createdAt }`. `nextAppointment` es su próxima cita no cancelada que aún no empieza (`{ id, date, timeSlot, endTime, serviceName, status }`; `status: completed` = marcada como atendida por error) o `null`. Incluye `now`. `q` busca igual que en Citas (sin tildes, por palabras o por teléfono).

### `GET /api/admin/clients/:id`
`{ client, appointments, nextAppointment, now }`: la clienta, todas sus citas (las más recientes primero, máximo 200, sin horarios ocupados) con el mismo formato que Citas, y su próxima cita pendiente. `404 CLIENT_NOT_FOUND`. `summary: { total, recurring }` (recurrentes = 2+ visitas).

### `PATCH /api/admin/clients/:id`
`{ name, phone }` → `{ client }`. Sus citas pasan al nombre y teléfono nuevos (con ese número las ve y las cancela). `409 PHONE_TAKEN` (con `details` en `phone`) si el número es de otra clienta, `404 CLIENT_NOT_FOUND`.

### `GET /api/admin/calendar?from=&to=` (máximo 62 días)
```json
{ "from", "to", "now", "workingHours",
  "days": [{ "date", "dayOfWeek", "isOpen", "blocked", "blockReason", "isPast", "isToday",
             "capacityMinutes", "bookedMinutes", "appointmentsCount", "pendingCount", "occupancy" }],
  "appointments": [{ "id", "clientName", "clientPhone", "serviceName", "durationMinutes", "date", "timeSlot", "endTime", "status", "bookingCode" }] }
```
Las citas canceladas no se incluyen.

### `POST /api/admin/blocked-dates` · `DELETE /api/admin/blocked-dates/:date`
Cuerpo `{ date, reason? }` → `201 { blockedDates, affectedAppointments }`. No se puede bloquear un día pasado (`422`). Bloquear no cancela citas existentes.

### Análisis

Cifras del negocio y análisis con IA (Google Gemini, plan gratuito). Solo cifras agregadas: estas rutas nunca devuelven ni envían nombres, teléfonos, códigos ni ids de citas. Los horarios ocupados (`kind: 'block'`) no cuentan.

#### `GET /api/admin/analytics?range=30d|90d|365d`
`range` por defecto `30d` (otro valor → `422 VALIDATION`). Periodo = los últimos N días hasta hoy (hora del salón), comparado con los N días anteriores.
```json
{ "range": "30d", "days": 30, "period": { "from": "2026-10-18", "to": "2026-11-16" }, "previousPeriod": { "from", "to" }, "now",
  "totals": { "appointments", "completed", "cancelled", "noShow", "pending", "attendanceRate", "cancellationRate", "noShowRate" },
  "previous": { …mismos campos… },
  "trend": { "appointments", "completed", "cancelled", "attendanceRate", "cancellationRate" },
  "byService": [{ "key", "name", "count", "minutes", "cancelled", "completed", "noShow", "share" }],
  "byWeekday": [{ "dayOfWeek", "label", "shortLabel", "isOpen", "count", "minutes" }],
  "byHour": [{ "hour", "count" }],
  "busiestDays": [{ "date", "dayOfWeek", "count", "minutes" }],
  "clients": { "total", "new", "returning", "newShare" },
  "leadTime": { "averageDays", "sameDay", "oneToTwoDays", "threeToSevenDays", "moreThanWeek" },
  "reschedules": { "appointments", "moves", "lastByClient", "lastBySalon", "rate" },
  "sources": { "online", "admin", "onlineShare" },
  "occupancy": { "bookedMinutes", "capacityMinutes", "blockedMinutes", "rate" },
  "upcoming": { "appointments" } }
```
- `noShow` = cita de un día pasado que sigue «confirmada» (nunca se marcó «Asistió»). `pending` = las de hoy aún por atender.
- `attendanceRate` = `completed / (completed + noShow)`; `cancellationRate` = `cancelled / appointments`. Las tasas son fracciones de 0 a 1 (`null` si no hay con qué dividir).
- `trend` de conteos = cambio relativo (`0.25` = +25 %); de tasas = diferencia en puntos (`0.05` = 5 puntos). `null` sin periodo anterior.
- `byWeekday` (lunes primero), `byHour`, `busiestDays` y `byService.count/minutes` no cuentan las canceladas.
- `clients.total` = clientas con alguna cita en el periodo (cualquier estado). `returning` = ya tenían antes del periodo una cita no cancelada; `new` = el resto (una cita anterior que solo se canceló no la hace recurrente).
- `leadTime` = días entre el día en que se reservó (zona del salón) y el día de la cita.
- `occupancy` = minutos de citas no canceladas / minutos abiertos según el horario actual. `capacityMinutes` no incluye los días bloqueados y descuenta `blockedMinutes` (horarios ocupados del salón que no se liberaron).
- `upcoming` = citas confirmadas de mañana en adelante.

#### `GET /api/admin/analytics/insights?range=`
`{ configured, insight }`: el análisis guardado de ese periodo si sigue vigente (si no, `insight: null`) y si `GEMINI_API_KEY` está puesta. No gasta cuota.

#### `POST /api/admin/analytics/insights`
Cuerpo `{ range, refresh? }` → `{ insight: { range, period, model, summary, findings: [{ title, detail }], recommendations: [{ title, detail, priority: 'alta'|'media'|'baja' }], alerts: [{ title, detail }], generatedAt, expiresAt, cached } }`.
- Envía a Gemini (`gemini-3.5-flash-lite` por defecto, o `GEMINI_MODEL`) solo las cifras agregadas de `GET /api/admin/analytics` más el horario y los servicios activos, y pide la respuesta en JSON con esquema (salida estructurada). La respuesta se valida con zod antes de mostrarse.
- Se guarda por periodo en la colección `insights` durante **6 horas**: pedirla de nuevo devuelve la guardada (`cached: true`) sin llamar a Google. `refresh: true` («Regenerar») pide una nueva.
- Máximo **10 llamadas a Gemini por hora por cuenta** (las respuestas guardadas no cuentan) → `429 RATE_LIMITED`.
- Un periodo sin citas no se analiza: `422 AI_NO_DATA`, sin llamar a Google ni gastar el límite por hora.
- La espera por Gemini es de 10 s como máximo y nunca pasa del tiempo que le queda a la petición para terminar antes del límite de 15 s de Vercel (se reserva 1 s para guardar y responder).
- Errores: `503 AI_NOT_CONFIGURED` (falta `GEMINI_API_KEY` en Vercel), `429 AI_QUOTA` (Google agotó la cuota gratuita), `504 AI_TIMEOUT` (la IA no respondió a tiempo), `502 AI_KEY_INVALID` (Google rechazó la clave), `502 AI_MODEL_INVALID` (Google no reconoce `GEMINI_MODEL`), `422 AI_NO_DATA`, `502 AI_BAD_OUTPUT` (respuesta vacía, bloqueada o con otro formato), `502 AI_UNAVAILABLE`, `422 VALIDATION`.

### Fidelidad (beta)

La tarjeta no se guarda. `balance` = visitas atendidas + `returns × returnBottles` + `referrals × referralBottles` + movimientos no anulados. Solo cuenta lo ocurrido desde `loyaltyStartsOn`.

`loyaltyStartsOn` (en `GET /api/admin/settings`, solo lectura): primer día del programa. Vacío o futuro = **demo**: cuentan todas las visitas viejas y los tickets, ajustes y recomendadas se guardan aparte (`demo: true`); al empezar dejan de verse y no cuentan. Las respuestas de tarjetas traen `demo`.

`card`: `{ id, name, phone, lastVisitDate, balance, required, filled, missing, full, extra, options: [{ at, reward }], earned: { visits, returns, referrals }, referralGifts, referralToward, hasPrize, tickets }`.

`rules`: `{ prizes: [{ at, reward }] (1–4), returnBottles (0–3), returnDays (7–90), referralBottles (0–3), referralEvery (0–20, 0 = apagado), referralReward, ticketMonths (1–12) }`.

- `GET /api/admin/loyalty?q=&view=all|ready&page=&limit=` → `{ items: [card], total, page, limit, pages, summary: { clients, active, ready }, rules, now }`. `ready` = con algún premio por entregar.
- `PUT /api/admin/loyalty/rules` recibe `rules` completo → `{ rules }`. Los tickets ya creados no cambian.
- `GET /api/admin/loyalty/:id` → `{ card, referrals: [{ clientId, name, phone, status: came|pending|before }], moves, rules, now, demo }`. `before` = ya era clienta antes del estreno; no cuenta.
- `POST /api/admin/loyalty/:id/adjust` `{ delta (−20 a 20, no 0), reason }` → `201`. `422 NOT_ENOUGH`.
- `POST /api/admin/loyalty/:id/referrals` `{ clientId }` → `201`. `409 ALREADY_REFERRED` o `REFERRAL_LOOP`; `422 SELF_REFERRAL`. `DELETE …/:id/referrals/:clientId` la quita.
- `POST /api/admin/loyalty/:id/tickets` `{ source: "card", at, startsOn? }` o `{ source: "referrals", startsOn? }` → `201` con la tarjeta y `ticket`. `422 NOT_ENOUGH` o `BAD_START`; `409 PRIZE_CHANGED` o `CARD_CHANGED`.

`ticket`: `{ id, code (8), clientId, name, phone, reward, source, bottles, referrals, startsOn, expiresOn, phase: active|scheduled|used|expired|cancelled, daysLeft, closedAt, closedBy, createdAt, by, demo }`.

- `GET /api/admin/loyalty/tickets?q=&view=active|used|expired|all&page=&limit=` → lista y `summary`. `q` busca por clienta o código.
- `GET /api/admin/loyalty/tickets/:code` → `{ ticket, now }`. `404 TICKET_NOT_FOUND`.
- `PATCH /api/admin/loyalty/tickets/:code` `{ used }`. `422 TICKET_NOT_STARTED` o `TICKET_EXPIRED`; `409 TICKET_CLOSED` o `TICKET_NOT_USED`.
- `POST /api/admin/loyalty/tickets/:code/cancel`: solo sin usar (vencido o no); devuelve lo que costó.

### Sorteos (beta)

- `GET /api/admin/raffles` → `{ items, today }` · `POST /api/admin/raffles` · `GET|PUT /api/admin/raffles/:id`. Cuerpo: `{ title, prize, startDate, endDate, entryMode: visits|client, winnersCount (1–10) }`.
- El detalle es `{ raffle, entries: [{ clientId, name, phone, chances, added }], excluded, today }`. `raffle.phase`: `scheduled`, `open`, `ready`, `drawn` o `cancelled`.
- `POST …/:id/entries` `{ clientId }` agrega o vuelve a incluir · `DELETE …/:id/entries/:clientId` la saca.
- `POST …/:id/draw` `{ early }`. Antes del último día exige `early: true` (`422 STILL_RUNNING`). También `NOT_STARTED` y `NOT_ENOUGH_PARTICIPANTS`. Se hace una sola vez: `409 NOT_OPEN` o `RAFFLE_CHANGED`.
- `POST …/:id/winners/:clientId/replace` `{ reason }` elige otra de la lista guardada · `PATCH …/:id/winners/:clientId` `{ delivered }`.
- `POST …/:id/cancel`. Borrar para siempre: `DELETE /api/admin/super/raffles/:id`, solo en modo superadmin.

## WhatsApp

Rutas del panel montadas en `/api/admin/whatsapp` (requieren sesión). Las que hablan con Evolution responden `503 WHATSAPP_NOT_CONFIGURED` si faltan `EVOLUTION_API_URL` o `EVOLUTION_API_KEY`. Detalle del funcionamiento en [`CAMBIOS-WHATSAPP.md`](CAMBIOS-WHATSAPP.md).

### Preferencias (`notifications` en `PUT /api/settings`)
Actualización parcial con cualquiera de:

| Campo | Valores | Por defecto |
|---|---|---|
| `whatsappEnabled`, `confirmations`, `reminders`, `changes` | `true` / `false` | `true` |
| `reminderMode` | `'eveningBefore'` (la noche anterior) o `'before'` (un rato antes) | `'eveningBefore'` |
| `reminderTime` | `'16:00'` a `'21:00'`, cada 30 min (modo noche anterior) | `'19:00'` |
| `reminderMinutes` | `30`, `60`, `90`, `120`, `180`, `360`, `720`, `1440` (modo un rato antes) | `60` |
| `ticketImage` | `true` / `false`: confirmación y reagendada salen con la imagen del ticket QR | `true` |
| `templates` | `{ confirmation?, reminder?, rescheduled?, cancelled? }`: texto propio, hasta 1000 caracteres; `''` vuelve al original. Solo cambia los tipos enviados | todos `''` |

Un objeto `notifications` o `templates` vacío → `422`.

### `GET /api/admin/whatsapp`
`{ configured, instance, connection, prefs, stats, pending, recent }`.
- `stats.pending` = mensajes que «Enviar todos» mandaría ahora.
- `pending` (hasta 50, por fecha y hora de la cita) y `recent` (los 30 últimos): cada mensaje trae `kind`, `status`, `uncertain`, `expired`, `sendable`, `withImage`, `attempts`, `lastError`, fechas y `appointment: { date, timeSlot, endTime, serviceName, bookingCode, status, moved }`.

### `GET /api/admin/whatsapp/pending`
`{ count, enabled }`. No llama a Evolution; lo usa el aviso de Citas cada 60 s.

### `POST /api/admin/whatsapp/send-pending`
Envía ahora lo pendiente → `{ sent, failed, skipped, remaining }`.
- Revisa la conexión, encola los recordatorios que ya tocan y revive mensajes vencidos de los últimos 14 días si su cita sigue igual y no ha empezado.
- Hasta 50 mensajes en 9 s, con 1,5 s entre uno y otro. Si `remaining > 0`, el panel vuelve a llamar.
- No incluye los «Sin confirmar» (`uncertain`).
- Errores: `422 WHATSAPP_OFF` (mensajes apagados), `409 WHATSAPP_NOT_CONNECTED`, `429` (más de 120 llamadas en 10 min).

### `POST /api/admin/whatsapp/connect` · `POST /api/admin/whatsapp/logout`
QR y código para vincular el teléfono · desvincularlo.

### `POST /api/admin/whatsapp/test`
Cuerpo `{ phone }` → `{ message }`. Máximo 10 pruebas cada 10 min.

### `POST /api/admin/whatsapp/messages/:id/retry`
Un intento más para un mensaje que falló → `{ message }`.

### `GET /api/cron/whatsapp`
Trabajo programado: recordatorios y reintentos. Cabecera `Authorization: Bearer <CRON_SECRET>`. Responde `503` si Evolution está dormido o vinculando, para que quien llama reintente. Con WhatsApp conectado, registra también el webhook de mensajes entrantes la primera vez (`webhook: "registered"`; después `"ok"`).

### `GET /api/cron/agenda`
Todos los días a las 6:00 (hora de Caracas). Misma cabecera `Authorization: Bearer <CRON_SECRET>`. Lee las respuestas de las clientas con cita hoy (Gemini), guarda en cada cita su `reconfirmation` y manda «Agenda de hoy» al chat propio del WhatsApp vinculado. Sale una sola vez por día (clave `agenda:<fecha>`): llamarlo de nuevo responde `skipped: "already_sent"`. Responde `{ ok, date, appointments, confirmed, toCheck }`; `503` si no pudo enviar. Antes de enviar mira la conexión: con Evolution dormido o sin vincular responde `503` con `connection` sin decidir ni enviar nada. Por eso cron-job.org lo llama a las 6:00, 6:10, 6:20 y 6:30.

### `GET /api/cron/whatsapp-health`
Cada 5 minutos. Misma cabecera `Authorization: Bearer <CRON_SECRET>`. Responde `200 { ok: true, connection: "open" }` solo con WhatsApp vinculado y abierto. Si no, la primera hora de la caída responde `503` con `connection` (`unreachable`, `connecting`, `close` o `missing`) y `downSince`, para que cron-job.org avise por correo; después, `200` con `ok: false` y `alert: false`, para que cron-job.org no apague el chequeo. Con `close` intenta reconectar la sesión guardada, como mucho cada 30 minutos (`reconnect`: `reconnected`, `tried`, `waiting` o `failed`). Con WhatsApp apagado en el panel responde `200 { skipped: "disabled" }`.

### `POST /api/webhooks/whatsapp/:token`
Lo llama Evolution con cada mensaje entrante (`MESSAGES_UPSERT`); no lleva cabecera CSRF. El `token` sale de `EVOLUTION_API_KEY` (HMAC), así que no hay variable nueva; un token malo responde `404`. Solo guarda mensajes de números con cita hoy o mañana (`inboundmessages`, 30 días).

### `PATCH /api/admin/appointments/:id/reconfirmation`
Cuerpo `{ "status": "confirmed" | "review" }`. «Ya confirmó» o «Volver a por revisar» desde el detalle de la cita. El trabajo de las 6:00 nunca pisa lo que marcó el salón.
