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
GitHub Actions ──────────┘  cada 10 min: GET /api/cron/whatsapp (recordatorios + reintentos)
```

- Cada mensaje se guarda primero en la colección `notifications` (bandeja de salida) con una
  clave única: el mismo mensaje nunca sale dos veces, aunque el trabajo corra repetido o tarde.
- Si WhatsApp falla, la reserva **igual se guarda**; el mensaje se reintenta (hasta 4 veces)
  mientras siga teniendo sentido (antes de la cita).
- Antes de enviar se comprueba que la cita siga igual: si se canceló o se movió, el mensaje
  viejo se descarta.
- Sin recordatorio si reservó con menos de ~1 h 30 min de anticipación (la confirmación ya le
  llegó hace nada).
- El historial de mensajes se borra solo a los 120 días. Las citas no se tocan nunca.

## Variables

En **Vercel** (proyecto `nails-art` → Settings → Environment Variables, entorno Production):

| Variable | Valor |
|---|---|
| `EVOLUTION_API_URL` | URL pública del servidor de Evolution, sin barra final |
| `EVOLUTION_API_KEY` | La `AUTHENTICATION_API_KEY` de ese servidor |
| `EVOLUTION_INSTANCE` | `nails-art` (opcional; es el valor por defecto) |
| `CRON_SECRET` | Secreto largo (16+ caracteres) para el trabajo programado |

En **GitHub** (repo → Settings → Secrets and variables → Actions):

| Tipo | Nombre | Valor |
|---|---|---|
| Secret | `CRON_SECRET` | El mismo de Vercel |
| Variable | `APP_URL` | `https://nails-art-sc.vercel.app` |

Después de cambiar variables en Vercel hay que volver a desplegar (`vercel --prod` o un push a `main`).

## Montar Evolution API gratis (Render + Neon)

Evolution API es un servidor aparte (Docker) que mantiene la sesión de WhatsApp abierta. Vercel
no sirve para eso. Una opción gratuita:

1. **Base de datos (Neon, gratis):** crea un proyecto en neon.tech y copia la cadena de conexión
   (`postgresql://…?sslmode=require`).
2. **Servidor (Render, gratis):** New → Web Service → «Deploy an existing image» →
   `evoapicloud/evolution-api:latest`, plan Free. Variables de entorno:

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

El plan gratis de Render duerme el servidor tras 15 min sin visitas; el trabajo de cada
10 minutos le consulta el estado y lo mantiene despierto (un servicio 24/7 cabe en las 750 h
gratis al mes). La sesión de WhatsApp queda guardada en la base de Neon; si algún día se cae,
el panel muestra «Desconectado» y basta con volver a escanear el QR.

## Probar a mano

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://nails-art-sc.vercel.app/api/cron/whatsapp
```

Respuestas: `{"ok":true,"skipped":"not_configured"}` (faltan variables de Evolution),
`{"ok":true,"connection":"open","remindersQueued":0,"sent":0,...}` (todo bien).

## Avisos

- Usa un número de WhatsApp del salón (idealmente WhatsApp Business). Evolution usa WhatsApp
  Web por detrás: no es la API oficial de Meta, así que conviene no mandar mensajes masivos.
- GitHub desactiva los trabajos programados de repos públicos tras 60 días sin actividad en el
  repo; si pasa, se reactivan en la pestaña Actions con un clic.
