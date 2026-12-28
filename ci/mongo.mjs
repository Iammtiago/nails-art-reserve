// Throwaway check: an empty MongoDB for the Worker, kept open while the test runs.
import { MongoMemoryServer } from 'mongodb-memory-server-core';
await MongoMemoryServer.create({ instance: { port: 27099, launchTimeout: 60_000 } });
console.log('ready');
setInterval(() => {}, 1000);
