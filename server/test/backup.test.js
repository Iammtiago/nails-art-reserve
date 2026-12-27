// The nightly backup (cloudflare/backup.js) and its restore (scripts/restore-backup.js), against a real MongoDB.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';

import { backupName, runBackup } from '../../cloudflare/backup.js';
import { restoreBackup } from '../../scripts/restore-backup.js';

const { MongoClient, ObjectId, Int32, Double, Long } = mongoose.mongo;
// 22:00 of December 27 in Caracas.
const NIGHT = new Date('2026-12-28T02:00:00Z');
const nightAfter = (days) => new Date(NIGHT.getTime() + days * 86_400_000);

/** The part of an R2 bucket that the backup uses. */
function fakeBucket() {
  const files = new Map();
  return {
    files,
    list: async () => ({ objects: [...files.keys()].map((key) => ({ key })) }),
    put: async (key, body) => {
      files.set(key, Buffer.from(body));
      return { key, size: body.byteLength };
    },
    delete: async (keys) => keys.forEach((key) => files.delete(key)),
  };
}

describe('backup', () => {
  let memory;
  let client;
  let folder;
  const uri = (name) => memory.getUri(name);
  const read = (name, collection) =>
    client.db(name).collection(collection).find({}, { promoteValues: false }).sort({ _id: 1 }).toArray();
  const save = async (bucket, key) => {
    const file = path.join(folder, key);
    await writeFile(file, bucket.files.get(key));
    return file;
  };

  before(async () => {
    memory = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
    client = await new MongoClient(memory.getUri()).connect();
    folder = await mkdtemp(path.join(os.tmpdir(), 'respaldo-'));
    const db = client.db('salon');
    await db.collection('appointments').insertMany(
      Array.from({ length: 1203 }, (_, i) => ({ clientName: `Clienta ñ ${i}\n«uñas» 💅`, start: new Date(NIGHT.getTime() + i), ticks: [i, i + 1], cancelledAt: null })),
    );
    await db.collection('settings').insertOne({ _id: 'main', whole: new Int32(3), decimal: new Double(3), big: Long.fromString('9007199254740993'), ref: new ObjectId(), bytes: Buffer.from([0, 255]) });
    await db.createCollection('insights');
  });

  after(async () => {
    await client?.close();
    await memory?.stop();
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  it('names the file by the night in Caracas', () => {
    assert.equal(backupName(NIGHT), '2026-12-27.ndjson.gz');
    assert.equal(backupName(new Date('2026-12-28T02:30:00Z')), '2026-12-27.ndjson.gz');
  });

  it('a restored database is identical, with the types of MongoDB', async () => {
    const bucket = fakeBucket();
    const result = await runBackup({ uri: uri('salon'), bucket, now: NIGHT });
    assert.equal(result.documents, 1204);
    const restored = await restoreBackup({ uri: uri('restored'), file: await save(bucket, result.key) });
    assert.deepEqual(restored.counts, { appointments: 1203, insights: 0, settings: 1 });
    for (const name of ['appointments', 'settings']) assert.deepEqual(await read('restored', name), await read('salon', name));
  });

  it('never writes over a database that holds something', async () => {
    const bucket = fakeBucket();
    const { key } = await runBackup({ uri: uri('salon'), bucket, now: NIGHT });
    const before = await read('salon', 'appointments');
    await assert.rejects(restoreBackup({ uri: uri('salon'), file: await save(bucket, key) }), /no está vacía/);
    assert.deepEqual(await read('salon', 'appointments'), before);
  });

  it('refuses a file that was cut short, before writing anything', async () => {
    const bucket = fakeBucket();
    const { key } = await runBackup({ uri: uri('salon'), bucket, now: NIGHT });
    bucket.files.set(key, bucket.files.get(key).subarray(0, 2000));
    await assert.rejects(restoreBackup({ uri: uri('cut'), file: await save(bucket, key) }));
    assert.equal((await client.db('cut').listCollections().toArray()).length, 0);
  });

  it('runs once per night, keeps 14 nights and leaves other files alone', async () => {
    const bucket = fakeBucket();
    bucket.files.set('notas.txt', Buffer.from('x'));
    for (let day = 0; day < 16; day += 1) await runBackup({ uri: uri('salon'), bucket, now: nightAfter(day) });
    assert.equal((await runBackup({ uri: uri('salon'), bucket, now: nightAfter(15) })).skipped, true);
    const names = [...bucket.files.keys()].filter((name) => name !== 'notas.txt').sort();
    assert.equal(names.length, 14);
    assert.deepEqual([names[0], names.at(-1)], ['2026-12-29.ndjson.gz', '2027-01-11.ndjson.gz']);
    assert.ok(bucket.files.has('notas.txt'));
  });

  it('with an empty database or without connection, no old backup is deleted', async () => {
    const bucket = fakeBucket();
    for (let day = 0; day < 14; day += 1) await runBackup({ uri: uri('salon'), bucket, now: nightAfter(day) });
    const names = [...bucket.files.keys()];
    await assert.rejects(runBackup({ uri: uri('nothing'), bucket, now: nightAfter(14) }), /empty/);
    await assert.rejects(runBackup({ uri: 'mongodb://127.0.0.1:1/x?serverSelectionTimeoutMS=300', bucket, now: nightAfter(14) }));
    assert.deepEqual([...bucket.files.keys()], names);
  });
});
