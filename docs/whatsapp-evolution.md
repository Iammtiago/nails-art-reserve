# WhatsApp automático con Evolution API

La app le escribe sola a cada clienta por WhatsApp:

| Mensaje | Cuándo sale |
|---|---|
| Confirmación | Al reservar en la página o cuando el salón la agenda desde el panel |
| Recordatorio | Antes de la cita (1 hora por defecto; se cambia en el panel: 30 min a 3 h) |
| Reagendada | Cuando la cita se mueve de día u hora (la clienta o el salón) |
| Cancelada | Cuando la clienta cancela o el salón cancela |

Todo se prende y apaga en **Panel → WhatsApp**, donde también se ve el historial de mensajes,
se manda una prueba y se vincula el teléfono con un QR.

## Cómo funciona

```
Reserva / cambio ──► API (Vercel) ──► Evolution API ──► WhatsApp de la clienta
                         ▲
cron-job.org ────────────┘  cada 10 min: GET /api/cron/whatsapp (recordatorios + reintentos)
```

- Cada mensaje se guarda primero en la colección `notifications` (bandeja de salida) con una
  clave única: cada mensaje se guarda **una sola vez**, aunque el trabajo corra repetido o tarde.
- Si WhatsApp falla, la reserva **igual se guarda**; el mensaje se reintenta (hasta 4 veces)
  mientras siga teniendo sentido (antes de la cita).
- Al reservar, cancelar o reagendar la app mira primero, en 1,5 s como mucho, si WhatsApp está
  conectado. Si no lo está (o tarda), el mensaje queda en la bandeja y lo manda el trabajo
  programado: la clienta nunca espera más de unos segundos.
- Antes de enviar se comprueba que la cita siga igual: si se canceló o se movió, el mensaje
  viejo se descarta. El texto se arma de nuevo justo antes de enviarlo (minutos que faltan,
  «Hoy/Mañana», nombre y número corregidos en el panel).
- El recordatorio no sale con menos de 10 minutos para la cita: ya no ayudaría.
- Sin recordatorio si reservó con menos de ~1 h 30 min de anticipación (la confirmación ya le
  llegó hace nada). En ese caso la confirmación tampoco promete el recordatorio.
- Límites contra abusos: por reservas, cambios o cancelaciones hechos desde la página, un mismo
  número recibe como mucho 6 avisos (confirmación, cambio o cancelación) en 24 horas; al llegar
  al límite tampoco recibe recordatorios. Los avisos retenidos quedan como «Omitido» en el panel.
  Lo que hace el salón desde el panel siempre se avisa. La clienta puede reagendar su cita ella
  misma hasta 3 veces (los cambios que hace el salón no cuentan).
- El historial de mensajes se borra solo a los 120 días. Las citas no se tocan nunca.

### «No sabemos si llegó»

Si Evolution tarda demasiado en responder un envío, o el envío se corta a la mitad, no hay forma
de saber si el mensaje le llegó a la clienta. Para no mandárselo dos veces, ese mensaje **no se
reintenta solo**: queda como «Sin confirmar» en **Panel → WhatsApp → Últimos mensajes** con el
aviso «No sabemos si llegó…». Revisa el chat con la clienta en el teléfono del salón; si no le
llegó, toca **Reintentar** (un intento más).

## Variables

En **Vercel** (proyecto `nails-art` → Settings → Environment Variables, entorno Production):

| Variable | Valor |
|---|---|
| `EVOLUTION_API_URL` | URL pública del servidor de Evolution, sin barra final |
| `EVOLUTION_API_KEY` | La `AUTHENTICATION_API_KEY` de ese servidor |
| `EVOLUTION_INSTANCE` | `nails-art` (opcional; es el valor por defecto) |
| `CRON_SECRET` | Secreto largo (16+ caracteres) para el trabajo programado |

## El trabajo programado (cron-job.org)

El plan gratis de Vercel solo permite crons diarios (y un cron más seguido hace fallar el
despliegue), así que un servicio de cron externo y gratuito llama a la app. En
[cron-job.org](https://cron-job.org) (cuenta gratis) se crean **dos trabajos**:

| Trabajo | URL | Cada | Ajustes |
|---|---|---|---|
| WhatsApp Nails Art | `https://nails-art-sc.vercel.app/api/cron/whatsapp` | 10 min | Método `GET`. En «Advanced» → «Headers»: `Authorization` = `Bearer <CRON_SECRET>` (el mismo valor de Vercel). Timeout de 30 s |
| Despertar Evolution | `https://<nombre>.onrender.com/` | 5 min | Método `GET`, sin cabeceras (la raíz de Evolution no pide clave) |

- El primero manda recordatorios y reintentos. Solo cuenta como éxito un `200`; activa en
  cron-job.org el aviso por correo cuando falle varias veces seguidas.
- El segundo mantiene despierto a Evolution en Render, así que el primero lo encuentra listo.
- Correr de más no duplica mensajes: cada mensaje se guarda una sola vez y uno que quizás ya
  llegó nunca se reenvía solo.
- El secreto queda solo en la cuenta de cron-job.org y en Vercel, nunca en el repo.

Después de cambiar variables en Vercel hay que volver a desplegar (`vercel --prod` o un push a `main`).

## Montar Evolution API gratis (Render + Neon)

Evolution API es un servidor aparte (Docker) que mantiene la sesión de WhatsApp abierta. Vercel
no sirve para eso. Una opción gratuita:

1. **Base de datos (Neon, gratis):** crea un proyecto en neon.tech y copia la cadena de conexión
   (`postgresql://…?sslmode=require`).
2. **Servidor (Render, gratis):** New → Web Service → «Deploy an existing image» →
   `evoapicloud/evolution-api:v2.3.8` (versión fija; `latest` puede cambiar sola en cada
   redespliegue), plan Free. Variables de entorno:

   | Variable | Valor |
   |---|---|
   | `SERVER_URL` | La URL que Render le asigne (`https://<nombre>.onrender.com`) |
   | `SERVER_PORT` | `8080` |
   | `PORT` | `8080` |
   | `AUTHENTICATION_API_KEY` | Un secreto largo inventado (es tu `EVOLUTION_API_KEY`) |
   | `DATABASE_PROVIDER` | `postgresql` |
   | `DATABASE_CONNECTION_URI` | La cadena de Neon |
   | `DATABASE_SAVE_DATA_INSTANCE` | `true` |
   | `DATABASE_SAVE_DATA_NEW_MESSAGE` | `false` |
   | `DATABASE_SAVE_MESSAGE_UPDATE` | `false` |
   | `DATABASE_SAVE_DATA_CONTACTS` | `false` |
   | `DATABASE_SAVE_DATA_CHATS` | `false` |
   | `CACHE_REDIS_ENABLED` | `false` |
   | `CACHE_LOCAL_ENABLED` | `true` |
   | `DEL_INSTANCE` | `false` |
   | `CONFIG_SESSION_PHONE_CLIENT` | `Nails Art` |

   También está el blueprint [`deploy/evolution/render.yaml`](../deploy/evolution/render.yaml).
3. Pon `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` en Vercel y vuelve a desplegar.
4. **Vincular el WhatsApp del salón:** Panel → WhatsApp → «Conectar WhatsApp» y escanea el QR
   desde el teléfono del salón (WhatsApp → Dispositivos vinculados → Vincular un dispositivo).
5. Manda un mensaje de prueba desde el mismo panel.

### Que Render no se duerma

El plan gratis de Render duerme el servidor tras 15 min sin visitas, y despertarlo tarda hasta
un minuto. La app en Vercel solo puede esperar unos segundos: con Evolution dormido los mensajes
esperan en la bandeja y un recordatorio puede quedarse sin salir.

- Por eso existe el trabajo «Despertar Evolution» de cron-job.org (sección anterior): cada
  **5 minutos** hace `GET` a la raíz de Evolution. Un servicio 24/7 cabe en las 750 h gratis al
  mes de Render.
- Si aun así Evolution no responde, la app contesta `503` y los mensajes esperan al siguiente
  intento, 10 minutos después.

La sesión de WhatsApp queda guardada en la base de Neon; si algún día se cae, el panel muestra
«Desconectado» y basta con volver a escanear el QR.

## Probar a mano

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://nails-art-sc.vercel.app/api/cron/whatsapp
```

Respuestas: `{"ok":true,"skipped":"not_configured"}` (faltan variables de Evolution),
`{"ok":true,"connection":"open","remindersQueued":0,"sent":0,...}` (todo bien). Con HTTP `503`
y `"connection":"unreachable"` o `"connecting"`, Evolution todavía no está listo (dormido o
vinculando): los mensajes esperan al siguiente intento.

## Avisos

- Usa un número de WhatsApp del salón (idealmente WhatsApp Business). Evolution usa WhatsApp
  Web por detrás: no es la API oficial de Meta, así que conviene no mandar mensajes masivos.
- cron-job.org puede desactivar un trabajo que falla muchas veces seguidas; si pasa, se
  reactiva desde su panel cuando el problema esté resuelto.
