import '../config/load-environment';
import { connect, model, models } from 'mongoose';
import { hash } from 'bcryptjs';
import { StringDecoder } from 'node:string_decoder';
import { isPasswordWithinBcryptLimit } from '../common/auth/password-policy';
import { UserRole, UserSchema } from '../users/schemas/user.schema';
import { useUuidIds } from '../common/uuid';
import { TeacherSchema } from '../teachers/schemas/teacher.schema';

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    throw new Error(
      'Run this command in an interactive terminal to enter the password securely.',
    );
  }

  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const previousRawMode = input.isRaw;
    const decoder = new StringDecoder('utf8');
    let value = '';

    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    const onData = (chunk: Buffer) => {
      for (const character of decoder.write(chunk)) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Password entry cancelled'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (character === '\b' || character === '\u007f') {
          value = Array.from(value).slice(0, -1).join('');
        } else {
          value += character;
        }
      }
    };
    input.on('data', onData);

    function cleanup() {
      input.off('data', onData);
      input.setRawMode(previousRawMode ?? false);
    }
  });
}

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  const email = option('email')?.trim().toLowerCase();
  const name = option('name')?.trim();
  if (!uri || !email || !name) {
    throw new Error(
      'Usage: npm run seed:teacher --workspace server -- --email teacher@example.com --name "Teacher Name" (with MONGODB_URI set)',
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid teacher email address');
  }

  const password = await promptHidden('Teacher password (8+ characters): ');
  if (password.length < 8 || !isPasswordWithinBcryptLimit(password)) {
    throw new Error(
      'Password must be at least 8 characters and no more than 72 UTF-8 bytes',
    );
  }

  await connect(uri);
  const UserModel = models.User ?? model('User', useUuidIds(UserSchema));
  const TeacherModel = models.Teacher ?? model('Teacher', useUuidIds(TeacherSchema));
  const user = await UserModel.create({
    name,
    email,
    passwordHash: await hash(password, 12),
    role: UserRole.TEACHER,
  });
  await TeacherModel.create({ _id: user._id, userId: user._id, name, email });
  console.log(`Created teacher account for ${email}`);
}

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : 'Teacher provisioning failed',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    const mongoose = await import('mongoose');
    await mongoose.disconnect();
  });
