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

3. Comprueba `https://nails-art.arcus-systems.dev/api/health` (`{"ok":true}`), abre la portada, entra al panel y haz una reserva de prueba desde el móvil. Cancélala después: es la base real.

**Son dos bases:** lo que se reserve en Vercel después de copiar no llega al sitio nuevo, y podrían chocar dos citas. Repite la copia justo antes del cambio y, en ese momento, redirige Vercel al dominio nuevo.

## Pasar WhatsApp a Cloudflare

Evolution solo guarda **una** dirección de respuesta y cada sitio registra la suya: con WhatsApp activo en los dos, se la quitan el uno al otro. El cambio se hace de una vez y en este orden:

1. Apaga los trabajos de cron-job.org.
2. Quita `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` en Vercel y vuelve a desplegar allí.
3. `node C:\claude\cf\env-cloudflare\nails-art-secretos.mjs whatsapp`: prueba la clave contra Render y la sube a Cloudflare.

4. En el panel nuevo → WhatsApp, manda un mensaje de prueba. En los logs del Worker debe salir `[cron] /api/cron/whatsapp 200`.

Mientras falten esos secretos, los cron se ejecutan y no hacen nada.

## Qué cambia respecto a Vercel

- **El ticket de WhatsApp es el completo, dibujado de otra forma.** Workers no ejecuta el módulo nativo `@napi-rs/canvas`; `cloudflare/ticket-canvas.js` lo reemplaza: el mismo `shared/ticket-draw.js` se escribe como SVG y WebAssembly (`@resvg/resvg-wasm`) lo pasa a PNG, con las mismas fuentes y logo. Lee logos PNG y JPG; con un logo WebP el ticket sale sin logo.
- **Respaldo de la base cada noche** a las 11:50 p. m., en R2: [RESPALDOS.md](RESPALDOS.md).
- **Sin correo automático si WhatsApp se cae:** ese aviso lo mandaba cron-job.org. En Cloudflare queda como error en los logs. Si lo quieres conservar, deja en cron-job.org solo el trabajo de `/api/cron/whatsapp-health`, apuntando a la dirección nueva.
- Los QR ya entregados apuntan a la dirección de Vercel. No apagues Vercel hasta que pasen esas citas.
- **Costo:** Durable Objects cobra el tiempo en memoria, y la conexión a la base mantiene el objeto despierto casi siempre. Un objeto encendido todo el mes son unos 332 000 GB-s; revisa la cuota del plan de Arcus, que comparten todos sus proyectos.
- OpenNext exige Next.js 16.5.2 o posterior: el proyecto pasó de 16.4.6 a 16.5.3, también para Vercel.
- `src/proxy.js` (la política de seguridad de la página) corre con el soporte de OpenNext para middleware de Node, que ellos marcan como experimental. En local funcionó; revísalo al actualizar `@opennextjs/cloudflare`.

## Volver atrás

- Versión anterior: `npx wrangler rollback`.
- Volver a Vercel: sigue publicado, con la base vieja: las citas hechas en el sitio nuevo no están allí. Quita los secretos `EVOLUTION_*` del Worker, ponlos en Vercel y enciende cron-job.org.

## Probar en local

`npm run cf:build` y luego `npm run cf:preview` (`http://localhost:8791`). Lee `.dev.vars`, ignorado por git; pon ahí `MONGODB_URI` de una base **de prueba** y `APP_URL=http://localhost:8791`.
