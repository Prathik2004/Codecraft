import '../config/load-environment';
import { connect, disconnect, connection } from 'mongoose';

/**
 * One-off, idempotent migration: creates a `teachers` document for every teacher login that does not
 * have one yet (using the user's id as the teacher id, so existing `teacherId` references stay valid),
 * copies the teaching fields across, and removes them from the `users` document.
 *
 * Usage: npm run migrate:teachers --workspace server   (with MONGODB_URI set)
 */
async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI before running this migration');
  await connect(uri);
  const users = connection.collection('users');
  const teachers = connection.collection('teachers');

  await teachers.createIndex({ userId: 1 }, { unique: true });
  await teachers.createIndex({ email: 1 }, { unique: true });

  let created = 0;
  for await (const user of users.find({ role: 'TEACHER' })) {
    const exists = await teachers.findOne({ _id: user._id });
    if (!exists) {
      await teachers.insertOne({
        _id: user._id,
        userId: user._id,
        name: user.name,
        email: user.email,
        ...(user.phone ? { phone: user.phone } : {}),
        ...(user.meetingUrl ? { meetingUrl: user.meetingUrl } : {}),
        timeZone: user.timeZone || 'UTC',
        currency: user.currency || 'USD',
        // Accounts that existed before onboarding was introduced are already set up.
        onboardingCompleted: user.onboardingCompleted ?? true,
        isActive: user.isActive !== false,
        createdAt: user.createdAt ?? new Date(),
        updatedAt: new Date(),
      });
      created += 1;
    }
    await users.updateOne(
      { _id: user._id },
      { $unset: { meetingUrl: '', currency: '', onboardingCompleted: '' } },
    );
  }
  console.log(`Teachers collection ready (${created} created)`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Migration failed');
    process.exitCode = 1;
  })
  .finally(() => disconnect());
