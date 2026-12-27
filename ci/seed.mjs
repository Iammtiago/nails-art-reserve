// Throwaway check: a MongoDB with invented data for the Worker, kept open while the test runs.
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
const memory = await MongoMemoryServer.create({ instance: { port: 27099, launchTimeout: 60_000 } });
const client = await new mongoose.mongo.MongoClient(memory.getUri()).connect();
await client.db('salon').collection('appointments').insertMany(Array.from({ length: 3000 }, (_, i) => ({ clientName: `Inventada ñ ${i} 💅`, at: new Date(i), n: i, notes: 'x'.repeat(500) })));
await client.close();
console.log('ready');
setInterval(() => {}, 1000);
