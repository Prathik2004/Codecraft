import '../config/load-environment';
import mongoose from 'mongoose';

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(uri);
  const users = mongoose.connection.collection('users');
  const indexes = await users.indexes();
  const obsolete = indexes.filter(
    (index) =>
      index.unique === true &&
      Object.keys(index.key).length === 1 &&
      index.key.role === 1,
  );

  for (const index of obsolete) {
    if (!index.name) continue;
    await users.dropIndex(index.name);
    console.info(`Dropped obsolete unique role index: ${index.name}`);
  }
  if (obsolete.length === 0) {
    console.info('No unique role index needs migration');
  }
}

main()
  .catch((error: unknown) => {
    console.error('Teacher index migration failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
