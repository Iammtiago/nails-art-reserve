# Nails Art · Respaldos de la base de datos

| | |
|---|---|
| Hora | 11:50 p. m. en Caracas, y 11:55 solo si el primero falló (`50,55 3 * * *` UTC) |
| Dónde | Bucket R2 privado `respaldos-nails-art`, en la cuenta de Cloudflare de Arcus |
| Qué | Todos los documentos de todas las colecciones de `nails_art`, en `AAAA-MM-DD.ndjson.gz` |
| Se guardan | Las últimas 14 noches |

Lo hace el propio Worker `nails-art` (`cloudflare/backup.js`) con su `MONGODB_URI`, en una conexión aparte que abre y cierra. No pasa por
el Durable Object de la API ni necesita WhatsApp, y si falla, el sitio sigue igual: la pasada sale como fallida en Cloudflare > Workers >
`nails-art` > Triggers y en los logs, con `[backup]`. No llega ningún aviso solo.

- Un respaldo viejo se borra solo después de guardar uno nuevo. Con la base caída o vacía no se borra ninguno.
- El bucket tiene que existir antes de publicar.

## Privacidad

El bucket no tiene dirección pública y nunca debe tenerla (ni `r2.dev` ni dominio propio). R2 cifra lo que guarda, pero quien entre a la
cuenta de Cloudflare puede bajar el archivo y leer nombres, teléfonos y citas de las clientas. Lleva también las cuentas del panel
(contraseñas con hash) y la clave de las sesiones. Este repo es público: ningún respaldo entra aquí.

## Restaurar

Nunca sobre la base real: primero en una base nueva y vacía. El comando se niega si la base ya tiene documentos.

1. Bajar el archivo: `npx wrangler r2 object get respaldos-nails-art/2026-12-27.ndjson.gz --file 2026-12-27.ndjson.gz --remote`
2. `RESTORE_URI=<dirección de la base vacía> npm run backup:restore -- 2026-12-27.ndjson.gz`. Revisa el archivo entero antes de escribir y compara los totales.
3. Revisar los datos. Los índices se crean solos al arrancar la app (o con `npm run db:indexes`).
4. Para usar esa base, cambiar `MONGODB_URI` en el Worker. Borrar el archivo bajado: tiene datos de clientas.
