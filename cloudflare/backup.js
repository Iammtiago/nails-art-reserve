// Daily backup of the salon's database: every document of every collection, in one compressed file of
// the private bucket BACKUPS (R2). Guide: docs/RESPALDOS.md
// It opens its own connection and closes it at the end, so the one of the site is never touched.

import mongoose from 'mongoose';

const { MongoClient, BSON } = mongoose.mongo;

/** Nights that are kept. Older files are deleted only after a new one was saved. */
export const KEEP_BACKUPS = 14;

const FILE = /^\d{4}-\d{2}-\d{2}\.ndjson\.gz$/;
const BATCH = 500;

/** The night the file belongs to: 03:50 UTC is still 23:50 of the day before in Caracas (always UTC-4). */
export const backupName = (now) => `${new Date(now.getTime() - 4 * 3_600_000).toISOString().slice(0, 10)}.ndjson.gz`;

/**
 * First line: what the file holds. Then one line per document, in canonical EJSON, which keeps the
 * types of MongoDB (ObjectId, dates, whole numbers) that plain JSON loses.
 */
export async function dumpDatabase(db, now) {
  const infos = await db.listCollections({ type: 'collection' }).toArray();
  const names = infos.map(({ name }) => name).filter((name) => !name.startsWith('system.')).sort();
  const counts = {};
  const gzip = new CompressionStream('gzip');
  // Read while it is written: only the compressed bytes stay in memory.
  const compressed = new Response(gzip.readable).arrayBuffer();
  const writer = gzip.writable.getWriter();
  const encoder = new TextEncoder();
  const write = (lines) => writer.write(encoder.encode(`${lines.join('\n')}\n`));
  try {
    await write([JSON.stringify({ format: 1, database: db.databaseName, createdAt: now.toISOString(), collections: names })]);
    for (const name of names) {
      counts[name] = 0;
      let lines = [];
      for await (const document of db.collection(name).find({}, { promoteValues: false, batchSize: BATCH })) {
        lines.push(`{"c":${JSON.stringify(name)},"d":${BSON.EJSON.stringify(document, { relaxed: false })}}`);
        counts[name] += 1;
        if (lines.length === BATCH) {
          await write(lines);
          lines = [];
        }
      }
      if (lines.length) await write(lines);
    }
    // Without this last line the file was cut short, and the restore refuses it.
    await write([JSON.stringify({ end: true, counts })]);
    await writer.close();
  } catch (error) {
    compressed.catch(() => {});
    await writer.abort(error).catch(() => {});
    throw error;
  }
  return { body: await compressed, counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) };
}

async function listBackups(bucket) {
  const { objects } = await bucket.list();
  // Only names of our own: anything else in the bucket is left alone.
  return objects.filter(({ key }) => FILE.test(key)).sort((a, b) => a.key.localeCompare(b.key));
}

/** One backup per night: the second run of the night only works when the first one failed. */
export async function runBackup({ uri, bucket, now = new Date(), keep = KEEP_BACKUPS }) {
  const key = backupName(now);
  const existing = await listBackups(bucket);
  if (existing.some((file) => file.key === key)) return { key, skipped: true };

  const client = new MongoClient(uri, { maxPoolSize: 1, serverSelectionTimeoutMS: 10_000 });
  let dump;
  try {
    await client.connect();
    dump = await dumpDatabase(client.db(), now);
  } finally {
    await client.close().catch(() => {});
  }
  // An empty database is a problem, not something to keep: it must never push the good files out.
  if (!dump.total) throw new Error('The database is empty: nothing was saved and no old backup was deleted.');

  const saved = await bucket.put(key, dump.body, {
    httpMetadata: { contentType: 'application/gzip' },
    customMetadata: { documents: String(dump.total) },
  });
  if (saved?.size !== dump.body.byteLength) throw new Error('The backup was not saved whole.');

  const old = [...existing.map((file) => file.key), key].sort().slice(0, -keep);
  if (old.length) await bucket.delete(old);
  return { key, skipped: false, documents: dump.total, bytes: dump.body.byteLength, deleted: old.length };
}
