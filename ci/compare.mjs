import mongoose from 'mongoose';
const client = await new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27099').connect();
const names = (await client.db('restored').listCollections().toArray()).map(({ name }) => name).sort();
for (const name of names) {
  const read = (db) => client.db(db).collection(name).find({}, { promoteValues: false }).sort({ _id: 1 }).toArray();
  const [a, b] = await Promise.all([read('salon'), read('restored')]);
  const same = JSON.stringify(mongoose.mongo.BSON.EJSON.serialize(a, { relaxed: false })) === JSON.stringify(mongoose.mongo.BSON.EJSON.serialize(b, { relaxed: false }));
  console.log(name, a.length, b.length, same ? 'identical' : 'DIFFERENT');
  if (!same) process.exitCode = 1;
}
await client.close();
