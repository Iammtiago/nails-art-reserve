# Cambios en el sistema de reservas · Nails Art

Este documento cuenta cómo creció el sistema de reservas de **Nails Art**, la marca de Karen (dueña y manicurista): qué se construyó, por qué cada cambio mejora la experiencia de la clienta o la de Karen, y qué errores aparecieron y cómo se corrigieron.

Solo habla de reservas: portal público, asistente de reserva, disponibilidad, tickets con QR, «Mis citas», panel `/admin` y la seguridad de esas rutas. Los mensajes automáticos por WhatsApp están en [`docs/CAMBIOS-WHATSAPP.md`](CAMBIOS-WHATSAPP.md).

Convenciones:

- Los commits se citan con su SHA corto (`3fd9e55`) y los PR con su enlace completo.
- Las fechas salen del historial de git (hora de Venezuela).
- **Clienta** es quien reserva desde la web. **Karen** es la dueña y usa el panel.
- Un **horario ocupado** es un rango que Karen bloquea sin clienta. Una **cita manual** es la que Karen agenda desde el panel.

---

## 1. Resumen

**Qué es.** Hay una sola aplicación con dos partes:

- **Portal público** en https://nails-art-sc.vercel.app. La clienta reserva desde el móvil en 4 pasos (Servicio → Fecha y hora → Tus datos → Ticket) sin crear cuenta.
- **Panel** en `/admin`. Karen gestiona agenda, citas, clientas, verificación por QR y configuración.

**La regla que nunca se rompe:** no puede haber dos citas en el mismo horario. La base de datos lo garantiza, no solo la interfaz.

**Dónde está hoy.** La rama `main` llega hasta el PR #17 (`525279e`, 9 dic 2026) e incluye todo lo de este documento:

- Inicios de cita cada 30 minutos.
- La clienta puede reagendar y cancelar desde «Mis citas» con su teléfono.
- Karen puede agendar a mano, ocupar horarios, reagendar desde cualquier día y ver el historial de cada clienta.
- El ticket con QR se descarga desde el portal y desde el panel.
- La landing tiene identidad propia.
- Las rutas de reserva tienen límites contra abuso.

En el PR #17 pasaron las 120 pruebas automáticas y el build de producción.

Del trabajo de reservas solo queda abierto el PR #13 (correo diario con la agenda). Sigue sin fusionar y no ha cambiado desde el 3 dic. Ver la [sección 5](#5-estado-actual-y-pendientes).

---

## 2. Cómo mejoramos las reservas

El trabajo se ordena en seis fases. Cada una resolvió una necesidad concreta de la clienta o de Karen.

### Fase 1 · La base: reservar sin choques (16 nov)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/1 · commits `3fd9e55`, `ba10bf2`

**Qué cambió**

- **API de reservas** (Express 5 dentro de Next.js, MongoDB con Mongoose).
  - Cada cita guarda los tramos de 15 minutos que ocupa (`occupiedTicks`).
  - Un índice único parcial `(date, occupiedTicks)` cubre las citas que retienen horario (`holdsSlot: true`).
  - Si dos personas confirman la misma hora a la vez, una gana. La otra recibe `409 SLOT_TAKEN` y vuelve a elegir hora.
  - Se probó con 8 reservas simultáneas a la misma hora.
- **Motor de horarios compartido** (`shared/schedule.js`):
  - Un servicio solo se ofrece si cabe entero en el turno, sin cruzar la pausa ni chocar con otra cita.
  - «Hoy» lo calcula el servidor en `America/Caracas`.
- **Portal público** con el asistente de 4 pasos.
- **Ticket** con:
  - un código de 6 caracteres sin letras ambiguas (sin `0 O 1 I L`);
  - un QR que abre la verificación en el panel;
  - **Guardar en galería** (PNG dibujado en canvas; en el móvil abre el menú de compartir).
- **Cancelar con el teléfono.** El servidor exige que el número coincida con el de la cita.
- **Panel** con Citas, Calendario, Escanear (cámara o código a mano), Clientes y Configuración.

**Por qué mejora la experiencia**

- La clienta ya no depende de que le respondan un mensaje para conseguir cita. Ve solo horas que de verdad están libres y sale con un comprobante.
- Karen no corre el riesgo de tener a dos clientas a la misma hora, ni siquiera si reservan en el mismo segundo.

### Fase 2 · Primera cara pública y acceso seguro al panel (16 nov)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/2 y https://github.com/Iammtiago/nails-art-reserve/pull/3 · commits `c8a4cf0`, `f81d076`, `3b2e091`, `fd1b428`, `a9745c6`

**Qué cambió**

- **Landing renovada:**
  - cabecera fija con **Agendar**, **Cancelar** y **Llamar**;
  - estado abierto/cerrado en vivo;
  - atajo de servicio que salta directo al paso de fecha.
- Debajo del asistente:
  - «Lo que debes saber», con las reglas que salen de Configuración (cuántos días antes, antelación mínima, máximo de citas activas por teléfono);
  - horario con «Hoy» resaltado;
  - contacto y preguntas frecuentes.
- **Cuentas del panel.** Máximo 5. Nadie puede borrar su propia cuenta. Para cambiar la contraseña propia se pide la actual.
- **Se retiró el alta web** (`/admin/setup`, PR #3) en cuanto Tiago creó su cuenta. Desde entonces las cuentas nuevas se crean desde Cuentas. Las contraseñas pasaron a pedir 6 caracteres o más.

**Por qué mejora la experiencia**

- La clienta entiende las reglas antes de reservar y llega a la reserva en un toque.
- El panel deja de tener una puerta de alta abierta en internet.

### Fase 3 · La agenda de Karen (16–17 nov)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/4, https://github.com/Iammtiago/nails-art-reserve/pull/5, https://github.com/Iammtiago/nails-art-reserve/pull/6, https://github.com/Iammtiago/nails-art-reserve/pull/7 y https://github.com/Iammtiago/nails-art-reserve/pull/8 · commits `2b7125b`, `a13b8e2`, `aa7cdd0`, `87b9122`, `903f01d`, `494acd9`, `2033c7e`

**Qué cambió**

- **El Calendario abre en Semana.** Mes sigue disponible.
- **Nueva cita** (cita manual), desde el calendario, el panel del día o Citas:
  - Karen puede agendar en cualquier inicio libre de 15 minutos, incluso fuera del horario de atención;
  - nunca en el pasado y nunca encima de otra cita.
- **Ocupar horario:**
  - bloquea un rango (`kind: 'block'`) que la clienta no puede reservar;
  - se ve rayado en el calendario y no cuenta en los indicadores de Citas;
  - **Liberar horario** lo devuelve.
- **QR y Descargar ticket en el panel**:
  - al crear una cita manual (PR #6);
  - desde el detalle de cualquier cita (PR #8, `GET /api/admin/appointments/:id/ticket`).
  - Es la misma imagen que recibe la clienta en el portal.
- **Modo superadmin oculto** (PR #7) para borrar para siempre clientas, citas u horarios ocupados.
  - La clave se valida en el servidor, con límite de intentos.
  - El modo dura 15 minutos con una cookie `HttpOnly` ligada a la cuenta.
  - Cada borrado queda auditado en `purgelogs`.
- **Más color y profundidad** en landing y panel (PR #5). En la fase 6 se sustituyó por una identidad más sobria.

**Por qué mejora la experiencia**

- Karen también recibe reservas por teléfono o en persona. Ahora las mete en la misma agenda, y el candado contra la doble reserva las protege igual.
- Puede apartar su tiempo (almuerzo, diligencias) sin cerrar el día entero.
- Puede reenviarle el ticket a la clienta en cualquier momento.

### Fase 4 · Horarios cada 30 minutos y menos fricción (17–19 nov)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/9, https://github.com/Iammtiago/nails-art-reserve/pull/10 y https://github.com/Iammtiago/nails-art-reserve/pull/11 · commits `8234ac8`, `54d94bb`, `9709f3f`, `dfefcac`. Commit directo en `main`: `9dca5be` (etiqueta «Lado administrativo»).

**Qué cambió**

- **Inicios cada 30 minutos.**
  - El campo «Bloque» de Configuración pasó a llamarse **«Horas cada»** y ahora explica su efecto.
  - Una migración única pasó a 30 los días con un paso mayor (en producción todos estaban en 60). Desde entonces se respeta lo que Karen elija.
  - Cada cita tapa solo las horas que pisa. Ejemplo: una de 90 minutos a las 7:30 deja libre desde las 9:00.
- **Hora escrita a mano en Nueva cita.**
  - Primero fue un campo de texto con interruptor a. m./p. m. (PR #9).
  - Luego pasó a dos cajas, hora `:` minutos (PR #10). Se escribe con el teclado numérico y el cursor salta solo a los minutos.
- **Datos recordados.**
  - Tras reservar, el nombre y el teléfono quedan en el dispositivo de la clienta (`localStorage`, `src/lib/saved-contact.js`).
  - La próxima vez se rellenan solos, también en «Cancelar».
  - **«No soy yo»** los borra.
- **Nombres de servicio de hasta 80 caracteres.** Antes el límite era 40.
- **Editar clientas** (nombre y teléfono). Sus citas pasan al número nuevo. Si el número ya es de otra clienta, responde `409 PHONE_TAKEN`.
- **Calendario táctil.**
  - Tocar cualquier hora del día abre su panel con «Agendar a las 3:00 p. m.» u «Ocupar desde 3:00 p. m.».
  - El formulario empieza en esa hora.
- **El primer día libre vuelve a preseleccionarse** cuando la fecha se borra con el paso abierto (ver error 4.7).
- **Etiqueta «Lado administrativo · Solo admin»** en el login y en Citas, para que Karen sepa que está en la zona privada.

**Por qué mejora la experiencia**

- La clienta tiene el doble de horas para elegir. Si vuelve, reserva casi sin escribir.
- Karen agenda desde el teléfono sin pelear con el teclado y edita a una clienta sin perder sus citas.

### Fase 5 · Reagendar y encontrar cualquier cita (20–27 nov)

Commit directo en `main`: `1a66e1b`. PR: https://github.com/Iammtiago/nails-art-reserve/pull/12 (commit `d8c0436`).

**Qué cambió**

- **Reagendar desde el portal.**
  - «Cancelar» pasó a ser **«Mis citas»**: con su teléfono, la clienta ve sus citas activas y puede **Reagendar** o **Cancelar**.
  - Reagendar sigue las mismas reglas que reservar.
- **Reagendar desde el panel**, en el detalle de la cita, en cada cita del panel del día (vuelve al mismo día al terminar) y en el historial de la clienta.
- **La cita se mueve en su sitio.**
  - Conserva el mismo `_id`, el mismo código y el mismo QR, así que el ticket que la clienta guardó sigue valiendo.
  - Quedan anotados el último cambio (`previousDate`, `previousTimeSlot`) y cuántas veces se movió (`rescheduleCount`).
  - Al elegir nueva hora, la disponibilidad excluye la propia cita, así su horario actual aparece libre.
- **Citas encuentra todo.**
  - Abre en «Todas» (Todas · Hoy · Atendidas · Canceladas · Próximas): primero hoy y lo que viene, después el pasado.
  - La búsqueda ignora tildes y el orden de las palabras (`shared/search.js`).
  - Si no hay resultados, la pantalla explica qué filtro los esconde.
- **Reglas de asistencia.**
  - «Asistió» solo se marca desde el día de la cita (`422 FUTURE_DATE`).
  - Una visita real no se mueve ni se cancela (`409 ATTENDED`).
  - **«Quitar asistencia»** la devuelve a pendiente y corrige los contadores de la clienta.
- **Historial de la clienta** en Clientes: su próxima cita con Reagendar y Cancelar, y **«Agendar cita»** con sus datos ya puestos.
- **Fechas en morado y negrita** al inicio de cada fila de Citas («Mié 25 nov»).

**Por qué mejora la experiencia**

- La clienta que no puede venir ya no tiene que cancelar y volver a reservar: mueve su cita en dos toques y conserva su ticket.
- Karen encuentra cualquier cita, de cualquier fecha y en cualquier estado, desde la misma pantalla.

### Fase 6 · Pulido final y blindaje (9 dic)

PR: https://github.com/Iammtiago/nails-art-reserve/pull/16 (`db7d48f`) y https://github.com/Iammtiago/nails-art-reserve/pull/17 (`16838c4`). Las protecciones de reserva de la revisión del PR https://github.com/Iammtiago/nails-art-reserve/pull/15 llegaron en `c4cc5f3`.

**Qué cambió**

- **Landing con identidad propia** (detalle en la sección 3).
- **Límites en las rutas de reserva:**
  - el máximo de citas activas por teléfono se cumple aunque lleguen reservas simultáneas;
  - límite por número además del límite por IP: 6 operaciones exitosas por hora en cada ruta (reservar, cancelar y reagendar);
  - tope de 3 cambios de hora hechos por la propia clienta en una misma cita. Los cambios que hace Karen no tienen tope.
- **Parches de seguridad** (PR #17):
  - Mongoose actualizado;
  - tamaño máximo del cuerpo JSON;
  - límite de intentos de login por usuario;
  - enlaces públicos que no dependen de la cabecera `Host`.

**Por qué mejora la experiencia**

- La primera impresión de la clienta es la de una marca cuidada, no la de una plantilla.
- Nadie puede llenar la agenda de Karen con reservas falsas desde muchas direcciones ni mover una cita sin límite.

---

## 3. Mejoras de experiencia de usuario (UX)

Cada fila se puede comprobar en el commit indicado.

### Para la clienta (portal público)

| Dónde | Antes | Ahora | Referencia |
|---|---|---|---|
| Tipografía | Playfair Display + Inter | **Bodoni Moda** (títulos) + **Jost** (texto). También en el panel | `db7d48f` |
| Superficies | Vidrio translúcido, degradados, brillo al pasar el ratón y luz que seguía al cursor (PR #5) | Superficies **sólidas** (`.panel`) con borde fino y bandas de color de marca (`.band`) | `db7d48f` |
| Menú de servicios del hero | Tarjeta de atajo con el nombre cortado en una línea | Primero, nombre completo en hasta dos líneas (`9709f3f`). Ahora es un **menú con puntos guía** entre servicio y duración | `9709f3f`, `db7d48f` |
| Paso 1 del asistente | Tarjetas en cuadrícula con icono y duración debajo del nombre | Filas separadas por líneas: nombre a la izquierda y duración a la derecha, más fáciles de recorrer | `db7d48f` |
| «Cómo funciona» | Sección «Tu cita en tres toques» con 3 pasos, mientras el asistente tiene 4 | Se quitó. Ya no hay dos versiones del proceso | `db7d48f` |
| Foco del teclado | Contorno de acento al 55 % de opacidad | Contorno sólido con `--color-accent-ink`. En las bandas de color, contorno del color del texto de la banda | `db7d48f` |
| Contraste | El hover del botón principal solo aclaraba el degradado (`brightness`), sin mirar el contraste | Tokens calculados desde la paleta: `--color-on-primary-2` (texto secundario de las bandas) busca 4,5:1 o más, y `--color-primary-hover` aleja el fondo del color del texto, así el contraste no baja aunque Karen cambie los colores | `db7d48f` |
| Horas disponibles | Cada 60 minutos | Cada 30 minutos (configurable en «Horas cada») | `54d94bb` |
| Datos personales | Se escribían en cada reserva | Se rellenan solos en el mismo dispositivo. «No soy yo» los olvida | `54d94bb` |
| Cambiar la cita | Solo se podía cancelar | **«Mis citas»** con Reagendar y Cancelar. Se conservan el código y el QR | `1a66e1b` |
| Ventana «Cancelar» en iPhone | Hoja inferior. El fondo seguía moviéndose y saltaba al cerrar | Baja desde arriba (el teclado no la tapa). El fondo queda fijo y vuelve exacto al cerrar | `aa7cdd0` |
| Ticket descargado | El QR podía faltar en la imagen | El QR se dibuja dentro de la imagen | `aa7cdd0` |

### Para Karen (panel)

| Dónde | Antes | Ahora | Referencia |
|---|---|---|---|
| Calendario | Abría en Mes | Abre en **Semana**. Mes sigue disponible | `a13b8e2` |
| Abrir un día | Solo tocando la cabecera del día | Tocando cualquier hora. Los botones dicen «Agendar a las …» y «Ocupar desde …» | `dfefcac` |
| Agendar a mano | No existía | Nueva cita con horas sugeridas u hora escrita | `a13b8e2`, `8234ac8` |
| Escribir la hora | Un campo de texto que pedía «:» (no está en el teclado numérico del teléfono) | Dos cajas, hora y minutos, con a. m./p. m. El cursor salta solo a los minutos. Debajo dice qué rango queda ocupado | `8234ac8`, `54d94bb` |
| Ticket desde el panel | No había forma de reenviarlo | QR y **Descargar ticket** al crear la cita y en su detalle | `903f01d`, `2033c7e` |
| Lista de Citas | Abría en «Próximas»; la búsqueda distinguía tildes | Abre en «Todas»; búsqueda sin tildes y en cualquier orden; fecha primero, en morado y negrita | `1a66e1b`, `d8c0436` |
| Clientes | Solo una lista | Editar nombre y teléfono; historial con próxima cita y «Agendar cita» con sus datos | `dfefcac`, `d8c0436` |
| Configuración | Campo «Bloque», sin explicación | «Horas cada», con un texto que explica cómo afecta las horas que ve la clienta | `8234ac8` |
| Zona privada | Nada la distinguía de la página pública | Etiqueta «Lado administrativo · Solo admin» | `9dca5be` |

---

## 4. Errores que había y cómo se corrigieron

Están en orden cronológico. Cada uno tiene síntoma, causa, corrección y referencia.

### 4.1 El QR podía faltar en la imagen del ticket

- **Síntoma:** en algunos teléfonos, el ticket descargado salía con el recuadro del QR vacío.
- **Causa:** la imagen se armaba decodificando el QR como imagen (data URL). Si el teléfono no terminaba esa decodificación, el fallo era silencioso.
- **Corrección:**
  - El QR se pinta módulo a módulo en el canvas con la librería `qrcode`. La imagen decodificada queda solo como respaldo.
  - El servidor devuelve `qrText` para que el navegador dibuje exactamente el mismo QR.
- **Referencia:** `aa7cdd0`, https://github.com/Iammtiago/nails-art-reserve/pull/4

### 4.2 Las ventanas emergentes fallaban en iPhone

- **Síntoma:** con una ventana abierta, la página de fondo seguía desplazándose y saltaba al cerrarla (por ejemplo, al cerrar el día del calendario). En el móvil, «Cancelar cita» quedaba abajo, donde la tapa el teclado.
- **Causa:** Safari en iOS ignora `overflow: hidden` en `<body>`. Además, el desenfoque del fondo y la animación de la aurora pesaban en el móvil.
- **Corrección:**
  - El `body` se fija con `position: fixed` y al cerrar vuelve a la posición exacta.
  - Sin desenfoque en el móvil, y la aurora se pausa mientras haya una ventana abierta.
  - Nueva opción `placement="top"`, que usa «Cancelar cita».
- **Referencia:** `aa7cdd0`, https://github.com/Iammtiago/nails-art-reserve/pull/4

### 4.3 Carreras en las cuentas del panel

- **Síntoma** (hallado en la revisión de código del PR #2, antes de llegar a producción):
  - Dos cuentas que se borraban entre sí al mismo tiempo podían dejar el panel sin cuentas, y entonces el alta volvía a abrirse.
  - Dos altas simultáneas podían superar el máximo de 5.
  - Comprobar la contraseña actual no tenía límite de intentos.
- **Causa:** el conteo y la escritura eran pasos separados, sin protección contra peticiones simultáneas.
- **Corrección:**
  - Después de crear se cuenta otra vez, y si se pasó del máximo se deshace.
  - Después de borrar, si no queda ninguna cuenta, se restaura la borrada.
  - La contraseña actual tiene el mismo límite que el login (5 intentos cada 15 min).
  - Los formularios validan con los esquemas compartidos.
- **Referencia:** `fd1b428`, https://github.com/Iammtiago/nails-art-reserve/pull/2

### 4.4 Nombres de servicio cortados

- **Síntoma:** en producción, dos servicios quedaron guardados con el nombre cortado, terminando en «…con esmaltado semipe» y «…semiper».
- **Causa:** el límite era de 40 caracteres.
- **Corrección:** el límite subió a 80. Karen debe volver a escribir esos nombres completos.
- **Referencia:** `54d94bb`, https://github.com/Iammtiago/nails-art-reserve/pull/10

### 4.5 Error al agendar con la hora escrita en el teléfono

- **Síntoma:** se reportó un error al reservar.
- **Causa más probable:** en Nueva cita, la hora se escribía como «5:30», pero el teclado numérico del teléfono no tiene «:». No hubo errores 500 en Vercel en los 7 días anteriores. El plan Hobby solo guarda los registros 1 hora, así que no se pudo ver el detalle.
- **Corrección:**
  - La hora pasó a dos cajas, hora y minutos, sin escribir los dos puntos.
  - Se añadió una prueba de estrés repetible (`server/test/scale.test.js`, semilla fija):
    - 120 reservas públicas al azar y 60 citas manuales con los servicios y el horario reales;
    - una cancelación y la migración.
  - La prueba comprueba que no hay errores 500 y que nunca se solapan dos citas.
- **Referencia:** `54d94bb`, https://github.com/Iammtiago/nails-art-reserve/pull/10

### 4.6 Nombres cortados en el atajo «¿Qué te haces hoy?»

- **Síntoma:** en la tarjeta de atajo del hero, los servicios de nombre largo se cortaban en una sola línea.
- **Causa:**
  - una sola línea con recorte;
  - una etiqueta oculta «Reservar» que igual ocupaba espacio junto a la flecha.
- **Corrección:**
  - el nombre ocupa hasta dos líneas y el nombre completo aparece en la información emergente;
  - se quitó la etiqueta oculta;
  - la tarjeta de escritorio muestra hasta 6 servicios.
- **Referencia:** `9709f3f`, https://github.com/Iammtiago/nails-art-reserve/pull/11

### 4.7 El primer día libre dejaba de preseleccionarse

- **Síntoma:** al usar el atajo del hero con el mismo servicio que ya estaba elegido, el paso de fecha quedaba sin día.
- **Causa:** la preselección solo ocurría al abrir el paso, no cuando la fecha se borraba con el paso abierto.
- **Corrección:** también se preselecciona el primer día con horas libres cuando la fecha se vacía.
- **Referencia:** `dfefcac`, https://github.com/Iammtiago/nails-art-reserve/pull/11

### 4.8 Citas no encontraba citas que sí estaban en el calendario

- **Síntoma:** Karen buscaba una cita que veía en el Calendario y Citas no la mostraba.
- **Causa** (encontrada leyendo una copia de los datos, sin modificar nada):
  - Citas abría en «Próximas», que solo mostraba confirmadas desde hoy. Una fecha pasada o una cita atendida nunca aparecía.
  - La búsqueda distinguía tildes: «Rodriguez» no encontraba «Rodríguez».
- **Corrección:**
  - Citas abre en «Todas».
  - Búsqueda sin tildes y por palabras en cualquier orden, también en Clientes.
  - «Próximas» incluye todo lo no cancelado que viene.
  - El estado vacío explica qué filtro esconde el resultado.
- **Referencia:** `d8c0436`, https://github.com/Iammtiago/nails-art-reserve/pull/12

### 4.9 Asistencia marcada en días que aún no llegaban

- **Síntoma:** tres citas de diciembre se marcaron «Asistió» en noviembre por error. Una cita atendida no tenía Reagendar ni Cancelar, así que quedaban trabadas.
- **Causa:** nada impedía marcar «Asistió» antes del día de la cita, y no había forma de deshacerlo.
- **Corrección:**
  - «Asistió» solo se marca desde el día de la cita (`422 FUTURE_DATE`, también desde el escáner).
  - **«Quitar asistencia»** devuelve la cita a pendiente y corrige los contadores de la clienta.
  - Las marcadas en días futuros sí se pueden reagendar o cancelar.
  - Una visita real (atendida hoy o antes) sigue protegida (`409 ATTENDED`).
- **Referencia:** `d8c0436`, https://github.com/Iammtiago/nails-art-reserve/pull/12. La revisión de ese PR confirmó 17 hallazgos, y todos se corrigieron antes de fusionarlo.

### 4.10 Límites de reserva que se podían saltar

- **Síntoma** (hallado en la revisión de código del PR #15):
  - Varias reservas simultáneas con el mismo teléfono podían pasar todas el máximo de citas activas (3 por defecto).
  - La clienta podía mover la misma cita sin límite.
  - Los límites eran solo por IP, así que desde muchas direcciones se podían apuntar reservas a un mismo número.
- **Causa:**
  - el conteo de citas activas se hacía antes de guardar, sin volver a comprobar después;
  - el reagendado no tenía contador propio.
- **Corrección:**
  - Tras guardar se cuenta otra vez. Solo se quedan las más antiguas hasta el máximo; la sobrante se borra, su horario queda libre y la clienta recibe el aviso de límite.
  - Contador `clientRescheduleCount` con tope de 3 dentro del mismo filtro de la actualización, así dos cambios simultáneos no pueden saltárselo. Después aparece un mensaje que le pide escribirle a Karen.
  - Límite por número: 6 operaciones exitosas por hora en cada ruta (reservar, cancelar y reagendar). Solo cuentan las exitosas, para que nadie bloquee a una clienta con intentos fallidos.
- **Referencia:** `c4cc5f3`, https://github.com/Iammtiago/nails-art-reserve/pull/15

### 4.11 La landing se contradecía y perdía el foco

- **Síntoma:**
  - La landing decía «Tu cita en tres toques» y el asistente tiene 4 pasos.
  - Al usar el atajo del hero estando ya en el paso 2, el foco del teclado no se movía.
  - El hover del botón principal y el contorno de foco no tenían contraste garantizado sobre colores que Karen puede cambiar.
- **Causa:**
  - la sección de 3 pasos venía de una versión anterior;
  - el efecto que mueve el foco solo corría al cambiar de paso;
  - el hover solo aclaraba el botón (`brightness`) y el contorno de foco era el acento al 55 % de opacidad; ninguno se calculaba desde la paleta.
- **Corrección:**
  - se quitó la sección;
  - el foco se mueve al título también en ese caso;
  - tokens calculados desde la paleta (el texto secundario de las bandas busca 4,5:1 o más y el hover no reduce el contraste) y un contorno de foco sólido.
- **Referencia:** `db7d48f`, https://github.com/Iammtiago/nails-art-reserve/pull/16

### 4.12 Parches de seguridad

PR: https://github.com/Iammtiago/nails-art-reserve/pull/17 (`16838c4`). Fueron cuatro problemas.

**Mongoose con vulnerabilidades conocidas**

- **Síntoma:** `npm audit` marcaba 1 vulnerabilidad alta.
- **Causa:** Mongoose `9.12.1` permitía saltarse `sanitizeFilter` y `sanitizeProjection`.
- **Corrección:** se actualizó a `^9.13.4`. `npm audit` quedó en 0.

**Cuerpo de las peticiones demasiado grande**

- **Síntoma:** cualquier ruta aceptaba JSON de hasta 4 MB.
- **Causa:** un único límite global, pensado para el logo de Configuración.
- **Corrección:** 32 KB en todas las rutas. Los 4 MB quedan solo en `/api/settings`.

**Login con límite solo por IP**

- **Síntoma:** desde muchas direcciones se podía probar contraseñas contra una misma cuenta.
- **Causa:** solo había 5 fallos cada 15 minutos por IP.
- **Corrección:** se suma un límite de 20 fallos cada 15 minutos por usuario. Es más alto que el de IP para que un extraño no pueda dejar a Karen fuera con facilidad.

**Enlaces públicos tomados de la cabecera `Host`**

- **Síntoma:** si no había `APP_URL`, los enlaces del ticket y del QR salían de la cabecera `Host` de la petición, que el cliente controla.
- **Causa:** el enlace se construía a partir de esa cabecera.
- **Corrección:** se usa `APP_URL` o, en Vercel, la URL de producción del proyecto. La cabecera `Host` solo se usa si no hay ninguna de las dos.

---

## 5. Estado actual y pendientes

### Lo que funciona hoy en `main`

**Reserva pública**

- 4 pasos, inicios cada 30 minutos y primer día libre preseleccionado.
- Datos recordados en el dispositivo.
- Ticket con QR y código.
- «Mis citas» con Reagendar y Cancelar por teléfono.

**Protecciones**

- Nunca dos citas a la vez: índice único en la base.
- Límites por IP en reservar, buscar, cancelar y reagendar, y por número en reservar, cancelar y reagendar.
- Campo trampa contra bots.
- Cabecera CSRF obligatoria en toda petición que cambia datos (todo lo que no sea `GET`, `HEAD` u `OPTIONS`).

**Panel**

- Calendario semanal táctil, citas manuales y horarios ocupados.
- Reagendar desde cualquier día.
- Citas con búsqueda sin tildes.
- Historial y edición de clientas.
- Reglas de asistencia con «Quitar asistencia».
- Ticket descargable, escáner, cuentas y modo superadmin auditado.

### Pendientes

- **Correo diario con la agenda:** https://github.com/Iammtiago/nails-art-reserve/pull/13 sigue **abierto, sin fusionar** (rama `feat/correo-agenda-diaria`, sin cambios desde el 3 dic).
  - Antes de fusionarlo hay que configurar en Vercel sus variables de entorno: destinatario, clave de Resend (el proveedor por defecto) o, como respaldo, credenciales SMTP y remitente, y el secreto del cron.
  - El envío real del correo no se ha probado.
- **Nombres de servicio cortados:** el PR #10 dejó como tarea de Karen volver a escribirlos completos desde Configuración. El repositorio no permite comprobar si ya lo hizo.
- **Citas de diciembre mal marcadas:** el PR #12 dejó indicado que Karen puede corregirlas con «Quitar asistencia» o reagendarlas.
- **Pruebas en teléfonos reales:** el PR #1 dejó sin probar «Guardar en galería» en un iPhone y un Android reales, y el escáner con una cámara real. Los PR #5 y #10 tampoco se probaron en un teléfono real. No hay registro posterior de esas pruebas.
- **Estado «abierto/cerrado» del hero:** no se actualiza sin recargar la página. Se aceptó así en el PR #2.
- **Galería de trabajos (idea, sin PR ni plan en el repo):** la landing no tiene fotos de uñas. Para añadirla harían falta fotos reales de los trabajos de Karen.
- **Datos del negocio:** el brief deja por confirmar el teléfono de contacto, el horario y la dirección reales.
- **Fuera de la v1** (propuesto, no construido): precios (en USD si se añaden), lista de espera, archivo `.ics`, cuentas de clienta, varias manicuristas y tema oscuro.
