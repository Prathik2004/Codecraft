import '../config/load-environment';
import mongoose from 'mongoose';
import { LessonModel, LessonResourceModel } from '../db/models';
import { S3Storage } from '../storage/s3-storage';

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(uri);
  const storage = new S3Storage();
  const [resources, lessons] = await Promise.all([
    LessonResourceModel.find({
      storageKey: { $exists: true, $type: 'string', $ne: '' },
      url: { $in: [null, ''] },
    })
      .select('_id storageKey')
      .lean()
      .exec(),
    LessonModel.find({
      expectedImageKey: { $exists: true, $type: 'string', $ne: '' },
      expectedImageUrl: { $in: [null, ''] },
    })
      .select('_id expectedImageKey')
      .lean()
      .exec(),
  ]);

  let resourceCount = 0;
  for (let offset = 0; offset < resources.length; offset += 50) {
    const batch = resources.slice(offset, offset + 50);
    const results = await Promise.all(
      batch.map((resource) =>
        resource.storageKey
          ? LessonResourceModel.updateOne(
              {
                _id: resource._id,
                storageKey: resource.storageKey,
                url: { $in: [null, ''] },
              },
              {
                $set: { url: storage.createObjectUrl(resource.storageKey) },
              },
            ).exec()
          : Promise.resolve(null),
      ),
    );
    resourceCount += results.reduce(
      (count, result) => count + (result?.modifiedCount ?? 0),
      0,
    );
  }

  let lessonCount = 0;
  for (let offset = 0; offset < lessons.length; offset += 50) {
    const batch = lessons.slice(offset, offset + 50);
    const results = await Promise.all(
      batch.map((lesson) =>
        lesson.expectedImageKey
          ? LessonModel.updateOne(
              {
                _id: lesson._id,
                expectedImageKey: lesson.expectedImageKey,
                expectedImageUrl: { $in: [null, ''] },
              },
              {
                $set: {
                  expectedImageUrl: storage.createObjectUrl(
                    lesson.expectedImageKey,
                  ),
                },
              },
            ).exec()
          : Promise.resolve(null),
      ),
    );
    lessonCount += results.reduce(
      (count, result) => count + (result?.modifiedCount ?? 0),
      0,
    );
  }

  console.info(
    `Backfilled stable object URLs for ${resourceCount} resources and ${lessonCount} lesson images.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('S3 object URL migration failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
