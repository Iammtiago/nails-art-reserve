# Nails Art · Despliegue en Cloudflare

**Estado (2026-12-27): Worker publicado en `https://nails-art.arcus-systems.dev`, todavía sin base conectada.** Vercel (`https://nails-art-sc.vercel.app`) sigue atendiendo con la base vieja.

| Pieza | Nombre |
|---|---|
| Worker | `nails-art` (cuenta de Arcus) |
| Dirección | `https://nails-art.arcus-systems.dev` (elegida por Tiago) |
| Web | Next.js compilado con OpenNext |
| API | La misma app de Express, dentro de un Durable Object (`NailsApi`) |
| Base | `nails_art` en el cluster `arcus-db` de Arcus (MongoDB Atlas). La de Vercel, en el cluster `nails-art-db`, se copia ahí |
| Tareas programadas | Cron Triggers del Worker (reemplazan a cron-job.org) |

Para cambiar el subdominio se tocan dos líneas de `wrangler.jsonc`, siempre juntas: `routes[0].pattern` y `vars.APP_URL`. Una prueba avisa si no coinciden.

## Cómo está armado

```
nails-art.arcus-systems.dev ─ cloudflare/worker.js
   ├─ /api/*   → Durable Object NailsApi → Express (server/app.js) → MongoDB Atlas
   ├─ el resto → OpenNext (.open-next/worker.js) ─ pide los ajustes a NailsApi
   └─ cron     → /api/cron/* con CRON_SECRET
```

- **Por qué un Durable Object:** en Workers, una conexión abierta por una petición no la puede usar otra, y Mongoose necesita una conexión viva. Dentro del mismo objeto sí se comparte, así que `server/` funciona sin cambios.
- **Por qué hay archivos de reemplazo:** `next.config.mjs`, solo con `CF_BUILD=1`, saca la API del paquete web y cambia `src/lib/server-settings.js` por `cloudflare/server-settings.js`. La compilación de Vercel no cambia.
- `wrangler.jsonc` fuerza la versión de servidor de `mongoose` y `qrcode`. Sin eso se empaqueta la de navegador y **reservar falla con 500**.

## Antes de publicar

1. **Atlas → Network Access** debe permitir `0.0.0.0/0`: Cloudflare no tiene IP fija. Si ya funciona con Vercel, lo normal es que esté así.
2. El subdominio estaba libre y ya quedó unido al Worker.
3. `npm ci` y `npx wrangler whoami`. Si no es la cuenta de Arcus, `npx wrangler login`.
4. `next dev` detenido: usa la misma carpeta `.next`. Si OpenNext da problemas en Windows, corre estos comandos en WSL.

## Primera publicación

1. `npm run cf:check` compila y simula; `npm run cf:deploy` publica el Worker, el Durable Object, el subdominio y los cron. Hecho el 2026-12-27.
2. Base y secretos, desde la PC de Tiago: `node C:\claude\cf\env-cloudflare\nails-art-secretos.mjs base` copia la base de Vercel a `nails_art`, cuenta los documentos y sube `MONGODB_URI` y `CRON_SECRET`. Se puede repetir hasta que haya cambios en el sitio nuevo; desde ahí se detiene. Los demás: `npx wrangler secret put NOMBRE --name nails-art`.

| Secreto | Hace falta | Nota |
|---|---|---|
| `MONGODB_URI` | Sí | La de `arcus-db/nails_art`, con el usuario `nails_art_api` (solo esa base) |
| `CRON_SECRET` | Para WhatsApp | 16 caracteres o más. Solo lo usa el propio Worker: puede ser distinto del de Vercel |
| `GEMINI_API_KEY` | Para el análisis con IA | Google AI Studio |
| `ADMIN_SESSION_SECRET` | Solo si existe en Vercel | Sin ella se usa la guardada en la base |
| `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE` | **Todavía no** | Se ponen al pasar WhatsApp, más abajo |
| `ALERT_EMAIL_TO` | Para el aviso de caída | El correo que recibe el aviso. Es secreto porque este repo es público |

3. Comprueba `https://nails-art.arcus-systems.dev/api/health` (`{"ok":true}`), abre la portada, entra al panel y haz una reserva de prueba desde el móvil. Cancélala después: es la base real.

**Son dos bases:** lo que se reserve en Vercel después de copiar no llega al sitio nuevo, y podrían chocar dos citas. Repite la copia justo antes del cambio y, en ese momento, redirige Vercel al dominio nuevo.

## Pasar WhatsApp a Cloudflare

Evolution solo guarda **una** dirección de respuesta y cada sitio registra la suya: con WhatsApp activo en los dos, se la quitan el uno al otro. El cambio se hace de una vez y en este orden:

1. Apaga los trabajos de cron-job.org.
2. Quita `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` en Vercel y vuelve a desplegar allí.
3. `node C:\claude\cf\env-cloudflare\nails-art-secretos.mjs whatsapp`: prueba la clave contra Render y la sube a Cloudflare.

4. En el panel nuevo → WhatsApp, manda un mensaje de prueba. En los logs del Worker debe salir `[cron] /api/cron/whatsapp 200`.

Mientras falten esos secretos, los cron se ejecutan y no hacen nada.

## Aviso por correo si WhatsApp se cae

El chequeo de cada 5 minutos le pasa su resultado a `cloudflare/alert.js`, que decide si toca escribir:

- **Se cayó:** al tercer chequeo malo seguido, unos 10 minutos. Un corte corto no avisa. Si sigue caído, un correo más cada 24 horas.
- **Volvió:** un correo, solo si antes salió el de la caída.
- **No se puede revisar:** si falla la API o la base, también avisa.
- **WhatsApp apagado a propósito en el panel:** no avisa.
- Un correo que no pudo salir se intenta otra vez en el chequeo siguiente y queda en los logs con `[alert]`.

Lo que no cubre: si el Worker entero o Cloudflare se caen, no hay quien mande el correo.

Se configura una vez, en la cuenta de Cloudflare de Arcus y sin costo (los envíos a direcciones verificadas de la cuenta son gratis):

1. **Compute > Email Service > Email Sending > Onboard Domain**, con el subdominio `nails-art.arcus-systems.dev`. No uses `arcus-systems.dev`: Cloudflare le pondría una regla DMARC `p=reject` a todo el dominio si no tiene una.
2. Agregar el correo que recibe el aviso como **dirección de destino** y abrir el enlace de verificación que llega ahí.
3. `npx wrangler secret put ALERT_EMAIL_TO --name nails-art`, con ese correo.
4. `npm run cf:deploy`. En menos de 5 minutos debe llegar «aviso de WhatsApp activado», que sale una sola vez por dirección. Si no llega, mira `[alert]` en los logs.

El remitente es `avisos@nails-art.arcus-systems.dev`. Si cambia el subdominio, cambia también en `cloudflare/alert.js` y en `send_email` de `wrangler.jsonc`; una prueba avisa si no coinciden.

## Qué cambia respecto a Vercel

- **El ticket de WhatsApp es el completo, dibujado de otra forma.** Workers no ejecuta el módulo nativo `@napi-rs/canvas`; `cloudflare/ticket-canvas.js` lo reemplaza: el mismo `shared/ticket-draw.js` se escribe como SVG y WebAssembly (`@resvg/resvg-wasm`) lo pasa a PNG, con las mismas fuentes y logo. Lee logos PNG y JPG; con un logo WebP el ticket sale sin logo.
- **Respaldo de la base cada noche** a las 11:50 p. m., en R2: [RESPALDOS.md](RESPALDOS.md).
- **El correo de «se cayó WhatsApp» lo manda el propio Worker**, ya no cron-job.org: ver «Aviso por correo si WhatsApp se cae».
- Los QR ya entregados apuntan a la dirección de Vercel. No apagues Vercel hasta que pasen esas citas.
- **Costo:** Durable Objects cobra el tiempo en memoria, y la conexión a la base mantiene el objeto despierto casi siempre. Un objeto encendido todo el mes son unos 332 000 GB-s; revisa la cuota del plan de Arcus, que comparten todos sus proyectos.
- OpenNext exige Next.js 16.5.2 o posterior: el proyecto pasó de 16.4.6 a 16.5.3, también para Vercel.
- `src/proxy.js` (la política de seguridad de la página) corre con el soporte de OpenNext para middleware de Node, que ellos marcan como experimental. En local funcionó; revísalo al actualizar `@opennextjs/cloudflare`.

## Volver atrás

- Versión anterior: `npx wrangler rollback`.
- Volver a Vercel: sigue publicado, con la base vieja: las citas hechas en el sitio nuevo no están allí. Quita los secretos `EVOLUTION_*` del Worker, ponlos en Vercel y enciende cron-job.org.

## Probar en local

`npm run cf:build` y luego `npm run cf:preview` (`http://localhost:8791`). Lee `.dev.vars`, ignorado por git; pon ahí `MONGODB_URI` de una base **de prueba** y `APP_URL=http://localhost:8791`.
