# Nails Art · Despliegue en Cloudflare

**Estado (2026-12-24): preparado, sin publicar.** Se compiló, pasó `wrangler deploy --dry-run` y se probó en local con `wrangler dev`. No se ha creado nada en la cuenta de Cloudflare. La app sigue en Vercel (`https://nails-art-sc.vercel.app`).

| Pieza | Nombre |
|---|---|
| Worker | `nails-art` (cuenta de Arcus) |
| Dirección | `https://nailsart.arcus-systems.dev` — `SUPUESTO`: sigue el estilo de los otros sitios de Arcus |
| Web | Next.js compilado con OpenNext |
| API | La misma app de Express, dentro de un Durable Object (`NailsApi`) |
| Base | La misma de MongoDB Atlas que usa Vercel: no se migra nada |
| Tareas programadas | Cron Triggers del Worker (reemplazan a cron-job.org) |

Para cambiar el subdominio se tocan dos líneas de `wrangler.jsonc`, siempre juntas: `routes[0].pattern` y `vars.APP_URL`. Una prueba avisa si no coinciden.

## Cómo está armado

```
nailsart.arcus-systems.dev ─ cloudflare/worker.js
   ├─ /api/*   → Durable Object NailsApi → Express (server/app.js) → MongoDB Atlas
   ├─ el resto → OpenNext (.open-next/worker.js) ─ pide los ajustes a NailsApi
   └─ cron     → /api/cron/* con CRON_SECRET
```

- **Por qué un Durable Object:** en Workers, una conexión abierta por una petición no la puede usar otra, y Mongoose necesita una conexión viva. Dentro del mismo objeto sí se comparte, así que `server/` funciona sin cambios.
- **Por qué hay archivos de reemplazo:** `next.config.mjs`, solo con `CF_BUILD=1`, saca la API del paquete web y cambia `src/lib/server-settings.js` por `cloudflare/server-settings.js`. La compilación de Vercel no cambia.
- `wrangler.jsonc` fuerza la versión de servidor de `mongoose` y `qrcode`. Sin eso se empaqueta la de navegador y **reservar falla con 500**.

## Antes de publicar

1. **Atlas → Network Access** debe permitir `0.0.0.0/0`: Cloudflare no tiene IP fija. Si ya funciona con Vercel, lo normal es que esté así.
2. Que `nailsart` esté libre en el DNS de `arcus-systems.dev`. `PENDIENTE`: no se pudo comprobar. Si Wrangler avisa de que ya existe un registro con ese nombre y pregunta si lo reemplaza, responde que no y elige otro subdominio.
3. `npm ci` y `npx wrangler whoami`. Si no es la cuenta de Arcus, `npx wrangler login`.
4. `next dev` detenido: usa la misma carpeta `.next`. Si OpenNext da problemas en Windows, corre estos comandos en WSL.

## Primera publicación

1. Crea `.data/cloudflare-secrets.json` (`.data/` está fuera de git). Los valores salen de Vercel → Settings → Environment Variables:

```json
{
  "MONGODB_URI": "",
  "CRON_SECRET": "",
  "GEMINI_API_KEY": ""
}
```

| Secreto | Hace falta | Nota |
|---|---|---|
| `MONGODB_URI` | Sí | La misma de Vercel, para ver las mismas citas |
| `CRON_SECRET` | Para WhatsApp | 16 caracteres o más |
| `GEMINI_API_KEY` | Para el análisis con IA | Si no la usas, quita la línea |
| `ADMIN_SESSION_SECRET` | Solo si existe en Vercel | Sin ella se usa la guardada en la base |
| `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE` | **Todavía no** | Se ponen al pasar WhatsApp, más abajo |

2. Compila y revisa sin publicar:

```bash
npm run cf:check
```

3. Publica:

```bash
npx wrangler deploy --secrets-file .data/cloudflare-secrets.json
```

Crea el Worker, el Durable Object, el subdominio con su certificado y los cron. Para las siguientes versiones basta `npm run cf:deploy`; los secretos se conservan.

4. Comprueba `https://nailsart.arcus-systems.dev/api/health` (`{"ok":true}`), abre la portada, entra al panel y haz una reserva de prueba desde el móvil. Cancélala después: es la base real.

Hasta aquí Vercel y Cloudflare conviven sin problema, con los mismos datos.

## Pasar WhatsApp a Cloudflare

Evolution solo guarda **una** dirección de respuesta y cada sitio registra la suya: con WhatsApp activo en los dos, se la quitan el uno al otro. El cambio se hace de una vez y en este orden:

1. Apaga los trabajos de cron-job.org.
2. Quita `EVOLUTION_API_URL` y `EVOLUTION_API_KEY` en Vercel y vuelve a desplegar allí.
3. Ponlas en Cloudflare:

```bash
npx wrangler secret put EVOLUTION_API_URL
```

```bash
npx wrangler secret put EVOLUTION_API_KEY
```

4. En el panel nuevo → WhatsApp, manda un mensaje de prueba. En los logs del Worker debe salir `[cron] /api/cron/whatsapp 200`.

Mientras falten esos secretos, los cron se ejecutan y no hacen nada.

## Qué cambia respecto a Vercel

- **El ticket de WhatsApp sale como QR simple**, no como la imagen completa: el dibujo usa un módulo nativo que Workers no ejecuta. «Descargar ticket» en la web sigue igual, porque lo dibuja el navegador.
- **Sin correo automático si WhatsApp se cae:** ese aviso lo mandaba cron-job.org. En Cloudflare queda como error en los logs. Si lo quieres conservar, deja en cron-job.org solo el trabajo de `/api/cron/whatsapp-health`, apuntando a la dirección nueva.
- Los QR ya entregados apuntan a la dirección de Vercel. No apagues Vercel hasta que pasen esas citas.
- **Costo:** Durable Objects cobra el tiempo en memoria, y la conexión a la base mantiene el objeto despierto casi siempre. Un objeto encendido todo el mes son unos 332 000 GB-s; revisa la cuota del plan de Arcus, que comparten todos sus proyectos.
- OpenNext exige Next.js 16.5.2 o posterior: el proyecto pasó de 16.4.6 a 16.5.3, también para Vercel.
- `src/proxy.js` (la política de seguridad de la página) corre con el soporte de OpenNext para middleware de Node, que ellos marcan como experimental. En local funcionó; revísalo al actualizar `@opennextjs/cloudflare`.

## Volver atrás

- Versión anterior: `npx wrangler rollback`.
- Volver a Vercel: sigue publicado y con la misma base. Quita los secretos `EVOLUTION_*` del Worker, ponlos en Vercel y enciende cron-job.org.

## Probar en local

`npm run cf:build` y luego `npm run cf:preview` (`http://localhost:8791`). Lee `.dev.vars`, ignorado por git; pon ahí `MONGODB_URI` de una base **de prueba** y `APP_URL=http://localhost:8791`.
