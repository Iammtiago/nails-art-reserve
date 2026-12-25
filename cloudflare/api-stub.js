// One object for the whole salon. The hint puts it next to MongoDB Atlas (AWS us-east-1); it only
// counts the first time the object is created.
export function apiObject(env) {
  return env.API.get(env.API.idFromName('salon'), { locationHint: 'enam' });
}
