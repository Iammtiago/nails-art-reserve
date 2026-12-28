// Puts a backup of cloudflare/backup.js into an EMPTY database:
//   RESTORE_URI=<address> npm run backup:restore -- 2026-12-27.ndjson.gz
// It never deletes or replaces anything: if the database already holds documents, it stops.
// Guide: docs/RESPALDOS.md

import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createGunzip } from 'node:zlib';
import mongoose from 'mongoose';

const { MongoClient, BSON } = mongoose.mongo;
const BATCH = 500;

const linesOf = (file) => {
  const input = createReadStream(file);
  const gunzip = createGunzip();
  input.on('error', (error) => gunzip.destroy(error));
  return createInterface({ input: input.pipe(gunzip), crlfDelay: Infinity });
};

/** Reads the whole file before anything is written: a damaged one must not leave half a database. */
async function check(file) {
  let header;
  let end;
  const counts = {};
  for await (const line of linesOf(file)) {
    const entry = JSON.parse(line);
    if (!header) {
      if (entry.format !== 1) throw new Error('El archivo no es un respaldo de Nails Art.');
      header = entry;
      for (const name of entry.collections) counts[name] = 0;
    } else if (entry.end) end = entry;
    else counts[entry.c] += 1;
  }
  if (!end || JSON.stringify(end.counts) !== JSON.stringify(counts)) throw new Error('El respaldo está incompleto.');
  return { header, counts };
}

export async function restoreBackup({ uri, file }) {
  const { header, counts } = await check(file);
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  try {
    await client.connect();
    const db = client.db();
    for (const { name } of await db.listCollections({ type: 'collection' }).toArray()) {
      if (!name.startsWith('system.') && (await db.collection(name).findOne({}, { projection: { _id: 1 } })))
        throw new Error(`La base «${db.databaseName}» no está vacía (${name}). No se escribió nada.`);
    }
    let name = null;
    let documents = [];
    const flush = async () => {
      if (documents.length) await db.collection(name).insertMany(documents);
      documents = [];
    };
    for await (const line of linesOf(file)) {
      const entry = BSON.EJSON.parse(line, { relaxed: false });
      if (!entry.c) continue;
      if (entry.c !== name || documents.length === BATCH) await flush();
      name = entry.c;
      documents.push(entry.d);
    }
    await flush();
    for (const [collection, expected] of Object.entries(counts)) {
      const found = await db.collection(collection).countDocuments();
      if (found !== expected) throw new Error(`${collection}: ${found} documentos, se esperaban ${expected}.`);
    }
    return { database: db.databaseName, createdAt: header.createdAt, counts };
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file] = process.argv.slice(2);
  if (!file || !process.env.RESTORE_URI) {
    console.error('Uso: RESTORE_URI=<base vacía> npm run backup:restore -- <archivo.ndjson.gz>');
    process.exit(1);
  }
  const { database, createdAt, counts } = await restoreBackup({ uri: process.env.RESTORE_URI, file });
  console.info(`Respaldo del ${createdAt} puesto en «${database}»:`, counts);
}
