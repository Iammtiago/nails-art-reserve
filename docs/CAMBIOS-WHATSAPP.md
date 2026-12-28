# Cambios: mensajes automáticos por WhatsApp · Nails Art

Este documento cuenta cómo **Nails Art**, la marca de Karen, empezó a escribirle sola a cada clienta por WhatsApp. Explica qué se construyó, cómo funciona por dentro, qué problemas encontró la revisión y cómo se corrigieron. También explica cómo se configura y cómo se opera en el día a día.

Solo habla de WhatsApp automático. Las reservas, el portal y el panel están en [`docs/CAMBIOS-RESERVAS.md`](CAMBIOS-RESERVAS.md). La guía detallada para montar el servidor está en [`docs/whatsapp-evolution.md`](whatsapp-evolution.md); aquí no se repite, solo se resume y se enlaza.

Convenciones:

- Los commits se citan con su SHA corto (`e24e01f`) y los PR con su enlace completo.
- Las fechas salen del historial de git (hora de Venezuela).
- **Clienta** es quien reserva desde la web. **Karen** es la dueña y usa el panel `/admin`.
- **Aviso** es una confirmación, un aviso de cambio de hora o un aviso de cancelación. El **recordatorio** se cuenta aparte.
- Este documento nombra variables y secretos, **nunca sus valores**.

---

## 1. Resumen

**El objetivo.** Antes, la clienta solo podía mandarle su ticket a Karen a mano con un enlace `wa.me`. Ahora la app le escribe sola desde el WhatsApp del negocio:

| Mensaje | Cuándo sale |
|---|---|
| Confirmación | Al reservar en https://nails-art-sc.vercel.app o cuando Karen agenda la cita desde el panel |
| Recordatorio | La noche anterior a las 7:00 p. m. por defecto; Karen elige otra hora (4–9 p. m.) o un rato antes, de 30 min a 1 día (sección 5.2) |
| Reagendada | Cuando la cita cambia de día u hora, la mueva la clienta o Karen |
| Cancelada | Cuando la clienta o Karen cancelan |

**La regla que nunca se rompe:** WhatsApp no puede tumbar una reserva. Si el envío falla, la cita igual queda guardada y el mensaje espera su turno.

**Dónde está hoy.** Todo esto está en `main` desde dos PR:

- PR #14 (`e24e01f`, 8 dic 2026): la función completa.
- PR #15 (`c4cc5f3`, 9 dic 2026): los arreglos de una revisión adversarial.
- Rama `chore/cron-externo-whatsapp` (10 dic 2026): el trabajo programado pasa de GitHub Actions a cron-job.org (sección 4.12).

Con PR #15 pasaron las 120 pruebas automáticas y el build.

La rama `feat/whatsapp-plantillas-y-envio` (10 dic 2026) suma el recordatorio de la noche anterior, los textos propios, el ticket QR como imagen y «Enviar todos» (sección 5).

Sin las variables de Evolution API la app no envía nada y sigue funcionando igual que antes.

---

## 2. Arquitectura

### 2.1 Las piezas

```
Reserva / cambio ──► API en Vercel (iad1) ──► Evolution API en Render (Virginia) ──► WhatsApp de la clienta
                          ▲                          │
                          │                          └── sesión de WhatsApp guardada en Postgres (Neon)
cron-job.org ─────────────┘  cada 10 min: GET /api/cron/whatsapp con «Authorization: Bearer CRON_SECRET»
```

| Pieza | Qué hace | Dónde se ve en el repo |
|---|---|---|
| **App en Vercel** | Guarda cada mensaje, lo arma y se lo pide a Evolution. Región `iad1`, funciones de 15 s como máximo | `vercel.json` |
| **Evolution API** | Servidor Docker aparte que mantiene abierta la sesión de WhatsApp Web del negocio. Imagen `evoapicloud/evolution-api`, plan gratis de Render, región `virginia` | `deploy/evolution/render.yaml` |
| **Postgres en Neon** | Base de datos de Evolution: guarda la sesión para no escanear el QR otra vez tras un reinicio. Conviene crearla en la región US East, cerca de Render (Virginia) y Vercel (`iad1`). La región se elige en el panel de Neon y no queda en el repo | variable `DATABASE_CONNECTION_URI` de Render |
| **cron-job.org** | Dos trabajos gratis: uno llama a la app cada 10 minutos para mandar recordatorios y reintentos, y otro visita la raíz de Evolution cada 5 minutos para que no se duerma | Fuera del repo; se configura como dice [`docs/whatsapp-evolution.md`](whatsapp-evolution.md#el-trabajo-programado-cron-joborg) |

**¿Por qué cron-job.org y no un cron de Vercel?** El plan gratis de Vercel solo permite crons diarios, y uno más seguido hace fallar el despliegue. Hasta el 10 dic 2026 lo hacía GitHub Actions (sección 4.12).

### 2.2 La bandeja de salida (`Notification`)

Cada mensaje se guarda primero en la colección `notifications` (`server/models/Notification.js`) y después se envía.

- **Clave única por mensaje.** Así cada mensaje existe una sola vez, aunque el trabajo corra repetido o tarde:
  - `confirmation:<cita>` y `cancelled:<cita>`
  - `rescheduled:<cita>:<número de cambio>`
  - `reminder:<cita>:<fecha>:<hora>`
- **Tipos:** `confirmation`, `reminder`, `rescheduled`, `cancelled` y `test` (la prueba del panel).
- **Estados y cómo se ven en el panel:**

  | Estado | En el panel | Qué significa |
  |---|---|---|
  | `pending` | Pendiente | Espera su envío |
  | `sending` | Enviando | Un proceso lo tomó y lo está mandando |
  | `sent` | Enviado | Evolution lo aceptó |
  | `failed` | Falló | No salió. El trabajo lo reintenta hasta completar 4 intentos mientras siga sirviendo. Si el número no tiene WhatsApp, no se reintenta solo |
  | `failed` + `uncertain` | Sin confirmar | No sabemos si llegó. Solo sale otra vez con «Reintentar» |
  | `skipped` | Omitido | No se mandó a propósito: la cita cambió, ya era tarde o lo frenó el límite contra abusos |

- **Vencimiento (`expiresAt`):**
  - El recordatorio vale hasta 10 minutos antes de la cita.
  - La confirmación y los avisos valen hasta que empieza la cita (antes del 10 dic 2026, 6 horas).
  - «Enviar todos» puede revivir un mensaje vencido de los últimos 14 días si todavía sirve (sección 5.5).
- **`withImage`:** el mensaje salió con la imagen del ticket QR (sección 5.4).
- **`bySalon`:** marca los avisos que salen porque Karen actuó desde el panel. No cuentan para el límite por número (sección 4.4).
- **Limpieza:** el historial se borra solo a los 120 días. Las citas nunca se tocan.

### 2.3 Los textos (`shared/whatsapp-messages.js`)

- Son funciones puras. El servidor las usa para enviar y el panel las usa para las vistas previas («Así le llegan»).
- Usan el formato de WhatsApp: `*negrita*`, `_cursiva_` y `~tachado~` (en «Reagendada», la hora vieja sale tachada).
- La regla «¿cuándo le llega el recordatorio?» vive aquí, en `reminderLead` (y `willGetReminder`). La usan el trabajo programado para encolarlo y los textos para prometerlo. Así nunca se contradicen.
- `renderMessage(tipo, datos)` usa el texto propio de Karen si existe (`renderTemplate`) y, si no, el original (sección 5.3).
- Los mensajes enlazan a `/?citas=1`, que abre «Mis citas» en el portal.

### 2.4 Los teléfonos (`shared/phone.js`)

Un mismo WhatsApp se puede escribir de varias formas en México, Argentina y Brasil (por ejemplo, con o sin el `1` de +52 1 o el `9` de +54 9).

- `whatsappCanonical(digits)` reduce el número a una sola forma, la misma que usa Evolution para el chat.
- `whatsappSpellings(digits)` devuelve todas las formas guardadas que son el mismo WhatsApp.
- Solo se usan para contar y limitar. Los teléfonos se guardan tal como se escribieron, así que las citas y clientas viejas siguen encontrándose sin migrar datos.

### 2.5 La sección WhatsApp del panel

En **Panel → WhatsApp** (`src/components/admin/whatsapp/`) Karen tiene:

- **Conexión:** «Conectar WhatsApp» muestra un QR que se renueva cada 40 s. También hay un código para vincular sin cámara. Ya conectado, se ven el número y el nombre del perfil, y el botón **Desconectar**.
- **Por enviar** (`#por-enviar`): los mensajes que todavía pueden salir, con la fecha y hora de la cita, y el botón **Enviar todos** (sección 5.5).
- **Mensajes automáticos:** interruptor general («Enviar mensajes por WhatsApp»), «Confirmación al reservar», «Recordatorio antes de la cita» con «¿Cuándo le llega?», «Avisos de cambios» y «Enviar el ticket QR como imagen».
- **Enviar una prueba** a cualquier número.
- **Textos de los mensajes** (`#plantillas`): editor de cada mensaje con vista previa (sección 5.3). Reemplaza a «Así le llegan».
- **Últimos mensajes:** los 30 más recientes con su estado, intentos, error y los datos de la cita, y el botón **Reintentar** en los que fallaron.

En **Configuración** está «Recordatorio por WhatsApp» y en **Citas** el aviso «N mensajes de WhatsApp por enviar».

Además:

- El ticket del portal dice si la confirmación ya salió o si llega en unos minutos.
- La ventana «Nueva cita» del panel le dice lo mismo a Karen.

---

## 3. Cómo se construyó (PR #14)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/14 · commit `e24e01f` · 8 dic 2026

**Qué entró**

- Confirmación, recordatorio, aviso de cambio y aviso de cancelación, con textos cálidos en español.
- La bandeja de salida con clave única, envío inmediato y hasta 4 intentos mientras el mensaje siga sirviendo.
- Antes de enviar se revisa que la cita siga igual. Si se movió o se canceló, el mensaje viejo se descarta.
- La ruta `GET /api/cron/whatsapp`, protegida con `CRON_SECRET`, y la Action que la llama cada 10 minutos.
- La sección WhatsApp del panel (sección 2.5) y el enlace `/?citas=1`.
- Sin `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` no se envía nada.
- La guía `docs/whatsapp-evolution.md` y el blueprint `deploy/evolution/render.yaml`.

**Cómo se probó.** 89 pruebas en verde, 13 de ellas nuevas para WhatsApp. También se probó en local contra un Evolution falso: QR, conexión, prueba, confirmación al reservar y el enlace `?citas=1`.

---

## 4. La revisión adversarial y sus arreglos (PR #15)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/15 · commit `c4cc5f3` · 9 dic 2026

Después de PR #14 se hizo una revisión que buscaba a propósito cómo romper el envío. Según el PR, salieron 16 hallazgos y 24 puntos de verificación. Todo se arregló en un solo commit, con 120 pruebas en verde y el build OK.

Aquí van agrupados por tipo de problema.

### 4.1 El trabajo programado podía cortarse a mitad de un envío

**Qué pasaba.**

- El trabajo tenía 9 s de presupuesto, contados desde que empezaba a correr, después de conectar la base de datos.
- Cada envío podía esperar hasta 8 s. Un envío que arrancaba cerca del final pasaba el límite de 15 s de Vercel.
- La función moría con el mensaje en `sending`. Al vencer el bloqueo, otra corrida lo volvía a tomar y podía **mandarlo dos veces**.

**Cómo se arregló.**

- `markArrival` anota la hora de llegada antes de conectar la base. El trabajo termina 13 s después de esa hora (`RUN_DEADLINE_MS`), 2 s antes del límite.
- Un envío solo arranca si le quedan al menos 4 s de espera (`MIN_SEND_TIMEOUT_MS`) más 1,5 s de margen. Si no, el mensaje se devuelve intacto y sale en la próxima corrida.
- Ningún mensaje en `sending` se vuelve a tomar solo.
- Los avisos salen antes que los recordatorios. Así, después de una caída, la confirmación nunca llega después del recordatorio.
- Un mensaje con error ya no corta la corrida para los demás.

### 4.2 Envíos que quizás llegaron: «Sin confirmar» y «Reintentar»

**Qué pasaba.** Si Evolution tardaba en responder, no había forma de saber si el mensaje ya había salido. El reintento automático podía duplicarlo.

**Cómo se arregló.**

- `server/lib/evolution.js` separa dos casos:
  - **Nunca salió:** errores de red antes de enviar (por ejemplo `ECONNREFUSED`, `ENOTFOUND` o un error de certificado). Se reintenta normal.
  - **Quizás salió:** el envío se cortó por tiempo o por un error de red desconocido. El error queda marcado como ambiguo.
- Un envío ambiguo queda `failed` con `uncertain: true` y el texto «No sabemos si llegó…». En el panel sale como **Sin confirmar**.
- El trabajo nunca lo reintenta solo. Karen revisa el chat y, si no llegó, toca **Reintentar**: es el único camino.
- Si una corrida murió en pleno envío, la siguiente marca ese mensaje igual: «No sabemos si llegó (el envío se cortó a la mitad)».
- Si Karen agenda desde el panel y pasa esto, la ventana le dice: «No sabemos si le llegó la confirmación por WhatsApp: revisa el chat con ella».
- La prueba del panel responde el mismo aviso en vez de un error genérico.

### 4.3 El texto se arma de nuevo justo antes de enviar

**Qué pasaba.** El texto se armaba al guardar el mensaje. Un reintento podía decir «falta 1 hora» cuando faltaban 20 minutos, o salir al número viejo si Karen lo había corregido.

**Cómo se arregló.**

- Antes de cada envío se vuelve a leer la cita y se arma el texto otra vez: minutos que faltan, «Hoy/Mañana», nombre y número.
- El historial del panel guarda lo que de verdad se envió y a quién.
- Un aviso de cambio solo se rearma si ese cambio sigue siendo el último. Si no, la línea «Antes:» saldría mal.
- Un recordatorio con menos de 10 minutos para la cita se omite: ya no ayuda.
- Un aviso de una cita que ya empezó se omite. Antes un aviso podía durar 30 minutos aunque la cita empezara antes.
- La confirmación solo promete el recordatorio si de verdad va a salir. Si reservó muy cerca de la hora (con el valor por defecto, menos de ~1 h 30 min antes), no se promete.

### 4.4 Límite de avisos por número (6 en 24 horas)

**Qué pasaba.** Alguien podía usar la página pública para reservar, cancelar y reagendar en bucle con el número de otra persona. Cada acción mandaba un WhatsApp desde el número del negocio, y un envío así puede hacer que WhatsApp bloquee ese número.

**Cómo se arregló.**

- Un mismo WhatsApp recibe como mucho **6 avisos en 24 horas** (`MAX_NOTICES_PER_PHONE_PER_DAY`). Se cuenta con `whatsappSpellings`, así que escribir el número de otra forma no reinicia la cuenta.
- Los avisos retenidos quedan como **Omitido** con el motivo, para que Karen los vea.
- Cuando un número llega al límite, también se frenan sus recordatorios.
- **Lo que hace Karen desde el panel siempre se avisa** y no cuenta para el límite (`bySalon`). El panel está detrás del inicio de sesión.
- El conteo se repite después de guardar el aviso. Si varias acciones llegan al mismo tiempo, solo salen las que caben en el límite.

### 4.5 Reservas en ráfaga contra un mismo número

**Qué pasaba.** Varias peticiones al mismo tiempo podían pasar juntas los límites, porque todas contaban antes de que ninguna guardara.

**Cómo se arregló.**

- **Límite por número en las rutas públicas** (`successLimit`): reservar, cancelar y reagendar tienen cada una un tope de 6 operaciones exitosas por hora por número, además del límite por IP.
  - Cada petición suma de una vez, así que dos simultáneas no pasan juntas.
  - Solo cuentan las que salen bien. Un intento fallido con el número de alguien no la deja bloqueada.
- **Máximo de citas activas por número** (`maxActivePerPhone`, de Configuración): después de guardar se cuenta otra vez. Se quedan las más antiguas; la sobrante se borra, su horario se libera y la clienta recibe el error de límite.
- **Confirmación retenida, recordatorio retenido:** si el límite frenó la confirmación de una cita (o el aviso de su último cambio), su recordatorio también se omite. Si no, la ráfaga solo llegaría más tarde.

### 4.6 Tope de 3 cambios hechos por la clienta

**Qué pasaba.** Reagendar una y otra vez desde «Mis citas» mandaba un WhatsApp en cada cambio.

**Cómo se arregló.**

- La clienta puede mover su cita ella misma **hasta 3 veces** (`clientRescheduleCount`).
- Después ve: «Ya cambiaste esta cita 3 veces. Para moverla otra vez, escríbenos por WhatsApp y te ayudamos.»
- El tope va dentro de la misma operación de guardado, así que dos cambios simultáneos no lo pasan.
- Los cambios que hace Karen no tienen tope.

### 4.7 Nombres que se volvían enlaces

**Qué pasaba.** Un nombre como «evil.com» era válido y salía en el saludo, donde WhatsApp lo convierte en enlace.

**Cómo se arregló.**

- Al guardar, un punto entre dos letras recibe un espacio: «Ma.José» queda «Ma. José» y «evil.com» queda «evil. com».
- El punto solo se acepta cerrando una inicial («J.», «Ma.») o en «M.ª».
- El saludo usa solo letras, acentos, apóstrofos y guiones del primer nombre: «Ma.José Pérez» saluda «¡Hola, Ma!».
- «M.ª José» conserva el ordinal: «¡Hola, M.ª!».

### 4.8 Secreto del cron comparado en tiempo constante

**Qué pasaba.** La ruta comparaba primero el largo del secreto. Eso deja adivinar el largo, y con caracteres especiales la comparación podía lanzar un error en vez de responder 401.

**Cómo se arregló.** Se compara el hash SHA-256 de los dos valores con `timingSafeEqual`. Siempre tarda lo mismo y nunca lanza error. El secreto sigue exigiendo 16 caracteres o más.

### 4.9 Un fallo de la base antes de enviar dejaba el mensaje atascado

**Qué pasaba.** Si la base fallaba al preparar el mensaje, quedaba en `sending` y terminaba como «No sabemos si llegó», aunque nunca había salido.

**Cómo se arregló.** Hasta el envío nada sale del servidor. Si algo falla antes, el mensaje se devuelve tal como estaba y el intento no cuenta (`handBack`). La próxima corrida lo manda.

### 4.10 Números de México, Argentina y Brasil

**Qué pasaba.** El mismo WhatsApp escrito de dos formas contaba como dos números. Eso dejaba saltar los límites.

**Cómo se arregló.** `whatsappCanonical` y `whatsappSpellings` (sección 2.4) unifican el conteo. Los datos guardados no se migraron: se buscan todas sus formas.

### 4.11 Evolution dormido: 503 y despertador

**Qué pasaba.** El plan gratis de Render duerme el servidor, y despertarlo tarda hasta un minuto. La app en Vercel solo puede esperar unos segundos, y la Action no sabía que tenía que reintentar.

**Cómo se arregló.**

- Si Evolution no responde (`unreachable`) o está vinculando (`connecting`), `/api/cron/whatsapp` responde **503**.
- La Action reintenta 2 veces, con 20 s entre intentos. Solo cuenta como éxito un `200`.
- Un paso nuevo de la Action despierta a Evolution antes de llamar a la app. Usa el secreto `EVOLUTION_URL` y espera hasta 90 s por intento.
- Al reservar, cancelar o reagendar, la app mira la conexión 1,5 s como mucho. Si WhatsApp no está listo, el mensaje queda en la bandeja y la clienta no espera.

### 4.12 De GitHub Actions a cron-job.org (10 dic 2026)

**Qué pasaba.** GitHub retrasa o se salta las ejecuciones programadas (a veces 15 a 60 minutos), así que un recordatorio podía salir tarde o no salir. Además apaga los trabajos programados de repos públicos tras 60 días sin actividad.

**Cómo se cambió.**

- Se borró `.github/workflows/whatsapp-cron.yml`.
- Dos trabajos en cron-job.org: `GET /api/cron/whatsapp` cada 10 minutos con `Authorization: Bearer CRON_SECRET`, y `GET` a la raíz de Evolution cada 5 minutos.
- La ruta de la app no cambió: ya aceptaba la cabecera `Authorization` y es segura de llamar repetida.
- El despertar de 90 s y los 2 reintentos de la Action ya no hacen falta: el trabajo de 5 minutos deja a Evolution despierto, y si un 503 se escapa los mensajes salen en la corrida siguiente.
- Los secretos `CRON_SECRET` y `EVOLUTION_URL` y la variable `APP_URL` de GitHub ya no se usan y se pueden borrar.

---

## 5. Recordatorio de la noche anterior, textos propios, ticket QR y «Enviar todos»

Rama `feat/whatsapp-plantillas-y-envio` · 10 dic 2026

**Por qué.** El 10 dic una confirmación de Cintya llevaba 20 horas «Pendiente». Ningún proceso la había enviado: la Action de GitHub casi no corre (2 corridas en 2 días, las dos fallidas) y la confirmación solo valía 6 horas. Karen además pidió:

- ver la fecha y la hora de la cita en cada tarjeta sin abrir el mensaje;
- un botón para mandar de una vez todo lo pendiente, también desde Citas;
- elegir cuándo sale el recordatorio, sobre todo **la noche anterior a las 7–8 p. m.**;
- escribir sus propios textos para los cuatro mensajes;
- mandar imágenes (se decidió: solo el ticket QR).

### 5.1 ¿Sale aunque nadie tenga la página abierta?

Sí, pero solo si algo llama a `GET /api/cron/whatsapp` cada pocos minutos. La confirmación y los avisos intentan salir en el momento de la reserva; si Evolution no responde, quedan en la bandeja. El recordatorio **nunca** sale en el momento: siempre lo encola y lo envía el trabajo programado.

Desde el 10 dic 2026 ese trabajo lo llama cron-job.org cada 10 minutos (sección 4.12). Antes lo hacía GitHub Actions, que casi no corría. Si el trabajo se cae, «Enviar todos» es la salida manual.

### 5.2 Cuándo sale el recordatorio

En **Configuración → Recordatorio por WhatsApp** o en **WhatsApp → Mensajes automáticos**:

| Modo | Valor guardado | Qué hace |
|---|---|---|
| La noche anterior (por defecto) | `reminderMode: 'eveningBefore'`, `reminderTime: '19:00'`, `reminderMinutes` | Cita de mañana: sale hoy a la hora elegida, entre 4:00 p. m. y 9:00 p. m., cada media hora. Reservó después de esa hora: sale el mismo día `reminderMinutes` antes (30 min a 3 h) |
| Un rato antes | `reminderMode: 'before'`, `reminderMinutes` | 30 min, 1 h, 1 h 30, 2 h, 3 h, 6 h, 12 h o 1 día antes. **Nunca sale la noche anterior** |

Los dos modos son excluyentes: con «Un rato antes» no sale nada a las 7 p. m. Eso pasó el 11 dic 2026: el panel quedó en «Un rato antes · 1 h 30» y las citas del 12 no recibieron el aviso de la noche. Desde ese día el modo «La noche anterior» trae su propio «Reservó después de esa hora» (Tiago: 1 h 30), así las dos reglas viven juntas.

Si la clienta reserva **el mismo día** de la cita, el recordatorio sale **`reminderMinutes` antes** (máximo 3 horas; antes del 11 dic 2026 eran 2 horas fijas), nunca antes de las 7:00 a. m. Si tampoco cabe, no hay recordatorio. Si reserva **la noche anterior**, después de la hora del recordatorio, no le llega nada el día de la cita si la confirmación (o el aviso del cambio) le llegó esa noche: ese fue su recordatorio (orden de Tiago, 11 dic 2026). Si no le llegó (confirmaciones apagadas, límite contra abusos o WhatsApp caído), recibe el del mismo día como siempre. Un recordatorio solo se programa si la reserva se hizo al menos 30 minutos antes de la hora de envío.

Si Karen cambia a «La noche anterior» cuando la hora ya pasó (por ejemplo a las 8:20 p. m.), los recordatorios de mañana salen en la próxima corrida del trabajo, sin esperar al día siguiente.

Toda la regla vive en `reminderLead()` de `shared/whatsapp-messages.js`. La usan el trabajo programado para encolar y la confirmación para prometer («🔔 Te escribo la noche anterior para recordártela.»), así nunca se contradicen. El recordatorio de la noche anterior abre con «Te recordamos tu cita de *mañana*».

### 5.3 Textos propios

**WhatsApp → Textos de los mensajes** tiene una pestaña por mensaje (confirmación, recordatorio, reagendada, cancelada):

- Karen escribe el texto y toca un dato para meterlo donde está el cursor: `{nombre}`, `{fecha}`, `{hora}`, `{hora_fin}`, `{cuando}` (hoy/mañana), `{servicio}`, `{duracion}`, `{codigo}`, `{recordatorio}`, `{antes}` (hora vieja, solo reagendada), `{falta}` (solo recordatorio), `{enlace}`, `{reservar}`, `{negocio}`.
- Debajo ve cómo le llega a la clienta con una cita de ejemplo.
- Máximo 1000 caracteres. «Volver al original» deja el texto de fábrica.
- Se guarda en `settings.notifications.templates.<tipo>`. Vacío significa «usar el original». Cada tipo se guarda por separado, así guardar uno no borra los otros.
- `renderTemplate()` reemplaza en una sola pasada (un nombre con llaves no se vuelve otro dato), deja tal cual los datos que no conoce y limpia líneas vacías dobles.

### 5.4 Ticket QR como imagen

Con «Enviar el ticket QR como imagen» encendido (por defecto), la confirmación y la reagendada salen como imagen del ticket con el texto de pie (`sendImage` → `/message/sendMedia/{instancia}` de Evolution). Si el texto pasa de 1000 caracteres, sale solo el texto. El registro guarda `withImage` y el panel muestra «con ticket QR».

Desde el 11 dic 2026 la imagen es el **«Comprobante de cita»** completo, el mismo de «Descargar ticket»: logo, nombre del negocio, QR, código, nombre, servicio, fecha, hora y la cuenta de Instagram, con los colores de Configuración. Antes salía solo el QR cuadrado.

- El dibujo está una sola vez en `shared/ticket-draw.js`. El navegador lo pinta en un `<canvas>` (`src/lib/ticket-image.js`) y el servidor en `@napi-rs/canvas` (`server/lib/ticket-image.js`), con Inter y Playfair Display guardadas en `server/assets/fonts` (licencia OFL).
- `next.config.mjs` copia esas fuentes y `public/logo.png` a la función de la API (`outputFileTracingIncludes`) y deja `@napi-rs/canvas` como paquete externo.
- En Cloudflare ese módulo nativo no existe: lo reemplaza `cloudflare/ticket-canvas.js`, con el mismo dibujo (28 dic 2026).
- Si el ticket no se puede dibujar (falta el módulo nativo o una fuente), sale el QR solo, como antes. Nunca frena la confirmación.
- El logo subido en Configuración se usa tal cual; un logo remoto (`https://…`) no se descarga y el círculo queda fuera.

### 5.5 «Enviar todos» y tarjetas con la cita

- **WhatsApp → Por enviar** lista los mensajes que todavía pueden salir, ordenados por fecha y hora de la cita. Cada tarjeta muestra «Hoy»/«Mañana», el día, el rango de horas, el servicio y el código, y avisa si la cita se canceló o se movió.
- **Enviar todos (N)** está ahí y en un aviso arriba de **Citas** (solo aparece si hay pendientes; se revisa cada 60 s).
- `POST /api/admin/whatsapp/send-pending` revisa la conexión, encola los recordatorios que tocan y manda hasta 50 mensajes en 9 s, con 1,5 s entre uno y otro para no parecer envío masivo. El panel repite la llamada hasta vaciar la lista (máximo 12 rondas; se detiene si una ronda tiene fallos).
- Los «Sin confirmar» no se incluyen: siguen pidiendo «Reintentar» a mano.
- **Revivir vencidos.** Un mensaje vencido de los últimos 14 días vuelve a salir si todavía sirve: la cita sigue igual y no ha empezado (al recordatorio le deben quedar al menos 10 minutos).

**Desde el 11 dic 2026 (PR #29 y #30): «Enviar los de mañana» primero.** Un solo toque de «Enviar todos» mandó un mes de confirmaciones pendientes cuando Tiago solo quería los recordatorios de mañana. Ahora:

- El botón principal es **«Enviar los de mañana (N)»**: `send-pending {scope:'tomorrow', date}`, el valor por defecto. Solo toca las citas de mañana. Encola sus recordatorios con la regla de la noche anterior, sin importar el modo ni la hora, con tres excepciones:
  - si su confirmación todavía espera, sale esa;
  - si la confirmación le llegó esta noche, no sale nada más;
  - si la confirmación salió hoy y prometió un recordatorio para más tarde, lo manda el trabajo programado a su hora (un segundo toque no manda otro).
- Si el día cambió desde que se mostró el botón (pasada la medianoche), responde `409 DATE_CHANGED`.
- **«Enviar todos (M)»** (`scope:'all'`) queda como secundario. Antes de enviar pide confirmación y dice de qué fechas son los mensajes.
- `GET /pending` y `GET /whatsapp` devuelven `tomorrow: { date, count, otherDates }`. `count` es exactamente lo que enviaría el botón.
- **Últimos mensajes:** se ordenan por `sentAt` (o `createdAt` si no salió) y no muestran los mensajes de citas canceladas antes de enviarse. El filtro va en la consulta, antes del límite de 30. «Pendientes» tampoco cuenta mensajes de citas canceladas o movidas.

### 5.6 Cambios en el vencimiento

La confirmación y los avisos ahora valen **hasta que empieza la cita** (antes, 6 horas). Una confirmación que sale un día tarde igual dice el día y la hora correctos.

**Cómo se probó.** 149 pruebas en verde (9 nuevas: noche anterior, ticket QR, textos propios y «Enviar todos») y `next build` OK. En local, contra un Evolution falso: «Enviar todos» desde WhatsApp y desde Citas (las imágenes llegaron por `sendMedia`), el error claro con WhatsApp desconectado, guardar y restaurar un texto y cambiar el modo del recordatorio en Configuración.

---

## 6. Configuración paso a paso

Aquí solo van los **nombres**. Los valores se ponen directo en cada servicio y nunca se escriben en el repo, en documentos ni en chats.

El detalle de cada paso está en [`docs/whatsapp-evolution.md`](whatsapp-evolution.md).

1. **Neon.** Crea un proyecto (conviene la región US East) y copia su cadena de conexión.

2. **Render.** Crea el servicio con el blueprint `deploy/evolution/render.yaml` (o a mano con la imagen `evoapicloud/evolution-api`). Variables:

   | Variable | Nota |
   |---|---|
   | `SERVER_URL` | La URL que Render le da al servicio. Se escribe a mano |
   | `SERVER_PORT`, `PORT` | Fijas en el blueprint |
   | `AUTHENTICATION_API_KEY` | El blueprint la genera. Es la misma que `EVOLUTION_API_KEY` en Vercel |
   | `DATABASE_PROVIDER` | Fija (`postgresql`) |
   | `DATABASE_CONNECTION_URI` | La cadena de Neon. Se escribe a mano |
   | `DATABASE_SAVE_DATA_INSTANCE`, `DATABASE_SAVE_DATA_NEW_MESSAGE`, `DATABASE_SAVE_MESSAGE_UPDATE`, `DATABASE_SAVE_DATA_CONTACTS`, `DATABASE_SAVE_DATA_CHATS` | Fijas. Solo se guarda la sesión, no los chats |
   | `CACHE_REDIS_ENABLED`, `CACHE_LOCAL_ENABLED` | Fijas |
   | `DEL_INSTANCE` | Fija |
   | `CONFIG_SESSION_PHONE_CLIENT` | Fija (`Nails Art`). Es el nombre que se ve en «Dispositivos vinculados» |
   | `LOG_LEVEL` | Fija |

3. **Vercel** (entorno Production):

   | Variable | Nota |
   |---|---|
   | `EVOLUTION_API_URL` | URL pública de Evolution, sin barra final |
   | `EVOLUTION_API_KEY` | La `AUTHENTICATION_API_KEY` de Render |
   | `EVOLUTION_INSTANCE` | Opcional. Por defecto es `nails-art` |
   | `CRON_SECRET` | Secreto largo, de 16 caracteres o más |

   Después de cambiarlas, vuelve a desplegar.

4. **cron-job.org** (cuenta gratis), dos trabajos:

   | Trabajo | Cada | Nota |
   |---|---|---|
   | `GET https://nails-art-sc.vercel.app/api/cron/whatsapp` | 10 min | Cabecera `Authorization: Bearer <CRON_SECRET>`, el mismo valor que en Vercel |
   | `GET https://<nombre>.onrender.com/` | 5 min | Sin cabeceras. Mantiene despierto a Evolution |

5. **Vincular y probar.** En el panel, vincula el WhatsApp del negocio y manda una prueba (sección 7.1).

---

## 7. Operación

### 7.1 Conectar el WhatsApp

1. Entra a **Panel → WhatsApp** y toca **Conectar WhatsApp**.
2. En el teléfono del negocio abre WhatsApp → Dispositivos vinculados → Vincular un dispositivo.
3. Escanea el QR. Si no hay cámara, usa «Vincular con el número de teléfono» y escribe el código que muestra el panel.
4. Cuando diga «¡Listo! WhatsApp quedó conectado», manda una prueba desde **Enviar una prueba**.

Si el QR vence sin escanearse, toca **Generar otro código**.

### 7.2 Cambiar a otro teléfono

1. Toca **Desconectar** y confirma. El panel avisa que las clientas dejan de recibir mensajes hasta vincular otro teléfono.
2. Toca **Conectar WhatsApp** y escanea el QR con el teléfono nuevo.

**¿Qué pasa con los mensajes mientras tanto?**

- Al reservar, la app ve que WhatsApp no está conectado y deja el mensaje en la bandeja como pendiente.
- Con WhatsApp desconectado, el trabajo programado no intenta enviar, así que no gasta intentos.
- Al reconectar, la siguiente corrida manda lo pendiente que todavía sirva:
  - recordatorios, hasta 10 minutos antes de su cita;
  - avisos, hasta 6 horas y nunca después de que empiece la cita.
- Lo que venció mientras tanto ya no sale.

### 7.3 Si Render se duerme

- El plan gratis duerme Evolution tras 15 minutos sin visitas.
- El trabajo «Despertar Evolution» de cron-job.org lo visita cada 5 minutos para que no se duerma.
- Si aun así no responde, la app contesta 503 y los mensajes esperan en la bandeja hasta la corrida siguiente.

La sesión queda guardada en Neon. Si algún día se cae, el panel muestra «Desconectado» y basta con volver a escanear el QR.

**Chequeo de salud (11 dic 2026).** El trabajo de cada 10 minutos responde 200 aunque WhatsApp esté desvinculado: no tiene nada que reintentar, así que nadie se enteraba. Ahora cron-job.org llama cada 5 minutos a `GET /api/cron/whatsapp-health`, con la misma cabecera `Authorization: Bearer <CRON_SECRET>`. Ese trabajo reemplaza a «Despertar Evolution»:

- **200** solo con WhatsApp vinculado y abierto.
- **503** con Evolution dormido (`unreachable`), esperando el QR (`connecting`) o desvinculado (`close`). Con el aviso por correo de cron-job.org tras 3 fallas seguidas, Tiago se entera en unos 15 minutos.
- **Solo la primera hora** de cada caída responde 503. Después responde 200 con `ok: false`, `alert: false` y `downSince`. El correo ya salió, y cron-job.org apaga un trabajo que falla muchas veces seguidas: un chequeo apagado no avisaría de la caída siguiente. Cuando WhatsApp vuelve, se borra `downSince` y la próxima caída avisa de nuevo.
- Cada llamada despierta a Render, igual que el trabajo viejo.
- Si la sesión solo se cayó (`close`), le pide a Evolution que se conecte de nuevo con la sesión guardada en Neon, como mucho cada 30 minutos. Si el teléfono sigue vinculado, vuelve sin QR (`reconnect: "reconnected"`). Si de verdad lo desvincularon, sigue en 503 hasta que Karen escanee el QR en **Panel → WhatsApp**.
- Nunca pide un QR nuevo con WhatsApp en `connecting`: Karen podría estar escaneando uno.

Si aun así cron-job.org lo desactiva, Render no se duerme: el trabajo de cada 10 minutos también lo despierta. Lo que se pierde son los correos, así que hay que reactivarlo en su panel.

### 7.4 Problemas frecuentes

| Síntoma | Causa | Qué hacer |
|---|---|---|
| cron-job.org marca `401` | La cabecera `Authorization` no lleva `Bearer ` más el mismo `CRON_SECRET` de Vercel, o el secreto tiene menos de 16 caracteres | Corrige la cabecera en cron-job.org o el valor en Vercel y vuelve a desplegar |
| cron-job.org marca `503` | Evolution está dormido (`unreachable`) o vinculando (`connecting`) | Revisa que Render esté arriba y que el trabajo «Salud WhatsApp» esté activo |
| «Salud WhatsApp» marca `503` con `connection: "close"` | WhatsApp se desvinculó y no volvió solo | Karen escanea el QR en **Panel → WhatsApp** |
| La respuesta dice `skipped: not_configured` | Faltan `EVOLUTION_API_URL` o `EVOLUTION_API_KEY` en Vercel | Ponlas y vuelve a desplegar |
| Un mensaje dice **Sin confirmar** | Evolution tardó y no sabemos si llegó | Revisa el chat con la clienta. Si no le llegó, toca **Reintentar** |
| Un mensaje dice **Omitido** | La cita cambió, ya era tarde o lo frenó el límite contra abusos | Lee el motivo debajo del mensaje. No hace falta hacer nada |
| El trabajo dejó de correr | cron-job.org desactiva un trabajo que falla muchas veces seguidas | Arregla la causa y reactívalo en su panel |

Para probar el trabajo a mano hay un ejemplo con `curl` en [`docs/whatsapp-evolution.md`](whatsapp-evolution.md#probar-a-mano).

---

## 7 bis. Reconfirmación y «Agenda de hoy» a las 6:00 (11 dic 2026)

**Problema:** Karen revisaba chat por chat quién confirmó su cita de mañana.

**Cómo funciona ahora:**

1. **La noche anterior** sale el recordatorio de siempre, que ahora termina con *«¿Me confirmas si vienes? Respóndeme por aquí con tus palabras.»* No se le pide marcar «1» ni «sí».
2. **La clienta responde como quiera.** Evolution le avisa a la app de cada mensaje entrante (webhook). La app guarda solo los de números con cita hoy o mañana; los demás chats ni se leen. El webhook se registra solo la primera vez que corre el trabajo de cada 10 minutos.
3. **A las 6:00 la app decide sola**, cita por cita:
   - Sin respuesta → **No respondió**, solo si de verdad se le preguntó (le salió el recordatorio).
   - Reservó (o cambió su cita) anoche, después del recordatorio, o hoy de madrugada → cuenta como **confirmada**, con el motivo «reservó anoche», «reservó hoy», «cambió su cita anoche» o «cambió su cita hoy». Acaba de decidirlo ella.
   - Karen la movió anoche y la clienta no contestó → **Por revisar**: «la moviste tú».
   - Le tocaba el recordatorio y no salió (WhatsApp caído) → **Por revisar**: «el recordatorio no salió». Si el envío quedó sin confirmar → «quizá no le llegó el recordatorio».
   - Modo «un rato antes» con el recordatorio todavía por salir → **Por revisar**: «su recordatorio sale más tarde». Con los recordatorios apagados → «recordatorios apagados».
   - Si a las 6:00 Evolution no responde, esa corrida no decide nada: las respuestas que se atrasaron por la caída se leen en la corrida de las 6:10.
   - Solo audio, foto o sticker → **Por revisar** (no se manda a la IA).
   - Texto → Gemini Flash lo lee con la fecha y hora de la cita y contesta CONFIRMA, CANCELA, QUIERE_REAGENDAR o DUDA con un nivel de confianza.
   - Solo un CONFIRMA con confianza de 0,8 o más marca la cita como **Reconfirmó**. CANCELA o QUIERE_REAGENDAR solo la marcan: **nunca se cancela ni se mueve sola**. DUDA o poca confianza → **Por revisar**.
   - Si Gemini falla o tarda, todo queda **Por revisar**. Regla de oro: si no está segura, no confirma.
4. **A las 6:00 a Karen le llega la agenda del día** en su propio chat de WhatsApp («chat conmigo mismo»). Primero **POR REVISAR**, con el motivo, y luego **CONFIRMADAS**. Cada número va con +58 para que un toque abra el chat de la clienta. Si ese día no hay citas, le llega «Hoy no tienes citas».

**En el panel:**
- Cada cita de la lista muestra su estado de reconfirmación.
- El detalle trae la respuesta de la clienta tal cual la escribió y el botón **Ya confirmó**. Lo que marca Karen la IA nunca lo cambia.
- Si la cita se reagenda, la reconfirmación se borra: la hora nueva necesita la suya.
- Un interruptor nuevo en **WhatsApp → Mensajes automáticos** apaga la agenda de las 6:00.

**Privacidad:** a Gemini solo le llega el texto de la respuesta con la fecha, la hora y el servicio. Nunca el nombre ni el teléfono.

**Lo que hay que configurar (una vez):** en cron-job.org, el trabajo «Agenda de hoy 6:00» a las **6:00, 6:10, 6:20 y 6:30 (America/Caracas)** (`0,10,20,30 6 * * *`), que llama a `https://<dominio>/api/cron/agenda` con la cabecera `Authorization: Bearer <CRON_SECRET>`, la misma del trabajo de cada 10 minutos. La agenda sale una sola vez por día. Si a las 6:00 Evolution está despertando, esa corrida responde 503 sin mandar nada y la de las 6:10 la manda. Mandar a un Evolution que todavía arranca dejaría el mensaje «sin confirmar», y ese no se reintenta solo. No hay variables nuevas: usa `GEMINI_API_KEY`, `EVOLUTION_API_KEY` y `APP_URL`, que ya están en Vercel.

**Archivos:** `server/services/agenda.service.js`, `server/routes/webhooks.routes.js`, `server/models/InboundMessage.js`, `server/routes/jobs.routes.js` (`/api/cron/agenda`), `src/components/admin/appointments/Reconfirmation.jsx`. Pruebas: `server/test/agenda.test.js`.

---

## 8. Pendientes

- **Dejar la configuración completa:** crear los dos trabajos de cron-job.org, vincular el teléfono y mandar una prueba real. Al 10 dic 2026 las variables ya están en Vercel (`EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `CRON_SECRET`). La última Action despertó a Evolution (HTTP 200), pero `/api/cron/whatsapp` respondió 503: Evolution está `connecting` o la app no lo alcanza. Lo normal es que falte escanear el QR en **Panel → WhatsApp**; si el panel muestra un error de Evolution 401/403, la `EVOLUTION_API_KEY` de Vercel no coincide con la `AUTHENTICATION_API_KEY` de Render.
- **Borrar lo viejo de GitHub:** los secretos `CRON_SECRET` y `EVOLUTION_URL` y la variable `APP_URL` de Actions ya no se usan.
- **Versión de Evolution fija.** El blueprint usa `v2.3.8` (la que era `latest` el 10 dic 2026). Si el servicio de Render se creó a mano, cambia allí la imagen a la misma etiqueta. Súbela a propósito, después de probar la nueva.
- **Cuidar el número.** Evolution usa WhatsApp Web por detrás y no es la API oficial de Meta. Conviene usar WhatsApp Business y no mandar mensajes masivos.
- **Vigilar cron-job.org** con su aviso por correo cuando un trabajo falle varias veces seguidas.
- **Crear el trabajo de las 6:00 en cron-job.org** (ver 7 bis) y revisar la primera «Agenda de hoy».
- **Bot que responda (v2).** Contestar los mensajes de las clientas con respuestas personalizadas. El webhook `MESSAGES_UPSERT` ya existe (7 bis); faltaría responder, nunca en grupos ni a la propia Karen.
