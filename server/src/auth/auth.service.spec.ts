import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { TeacherModel, UserModel } from '../db/models';
import { UserRole, type UserDocument } from '../users/schemas/user.schema';
import { AuthService } from './auth.service';

describe('AuthService refresh-token rotation', () => {
  const originalEnvironment = { ...process.env };
  const user = {
    _id: '507f1f77bcf86cd799439011',
    email: 'parent@example.com',
    name: 'Parent',
    role: UserRole.PARENT,
    isActive: true,
    mustChangePassword: false,
    refreshTokenHash: '',
  };
  let service: AuthService;
  let refreshToken: string;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(32);
    process.env.ACCESS_TOKEN_EXPIRY = '15m';
    process.env.REFRESH_TOKEN_EXPIRY = '7d';
    refreshToken = jwt.sign(
      {
        sub: user._id,
        role: UserRole.PARENT,
        type: 'refresh',
        jti: 'refresh-id',
      },
      process.env.JWT_REFRESH_SECRET,
      { algorithm: 'HS256', expiresIn: '7d' },
    );
    user.refreshTokenHash = createHash('sha256')
      .update(refreshToken)
      .digest('hex');
    jest.spyOn(UserModel, 'findById').mockReturnValue({
      select: jest.fn().mockResolvedValue(user),
    } as unknown as ReturnType<typeof UserModel.findById>);
    service = new AuthService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnvironment };
  });

  it('rotates a valid stored refresh-token hash', async () => {
    const update = jest
      .spyOn(UserModel, 'updateOne')
      .mockImplementation(() => Promise.resolve({ modifiedCount: 1 }) as never);

    const result = await service.refresh(refreshToken);
    const updateCall = update.mock.calls[0];
    const storedHash = (
      updateCall?.[1] as { $set: { refreshTokenHash: string } }
    ).$set.refreshTokenHash;

    expect(result.accessToken).toBeTruthy();
    expect(result.user.role).toBe(UserRole.PARENT);
    expect(storedHash).not.toBe(user.refreshTokenHash);
    expect(storedHash).toHaveLength(64);
  });

  it('rejects a token that lost a concurrent rotation race', async () => {
    jest
      .spyOn(UserModel, 'updateOne')
      .mockImplementation(() => Promise.resolve({ modifiedCount: 0 }) as never);

    await expect(service.refresh(refreshToken)).rejects.toThrow(
      'Refresh token has already been used',
    );
  });
});

describe('AuthService teacher registration', () => {
  const originalEnvironment = { ...process.env };

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(32);
    process.env.ACCESS_TOKEN_EXPIRY = '15m';
    process.env.REFRESH_TOKEN_EXPIRY = '7d';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnvironment };
  });

  it('creates a teacher and returns an authenticated session', async () => {
    const savedUsers: UserDocument[] = [];
    const session = {
      withTransaction: jest.fn(async (work: () => Promise<unknown>) => work()),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(UserModel, 'exists').mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    } as never);
    jest
      .spyOn(UserModel.db, 'startSession')
      .mockResolvedValue(session as never);
    jest.spyOn(UserModel.prototype, 'save').mockImplementation(function (
      this: UserDocument,
    ) {
      savedUsers.push(this);
      return Promise.resolve(this);
    });

    const savedTeachers: unknown[] = [];
    jest.spyOn(TeacherModel.prototype, 'save').mockImplementation(function (this: unknown) {
      savedTeachers.push(this);
      return Promise.resolve(this as never);
    });

    const result = await new AuthService().registerTeacher({
      name: 'New Teacher',
      email: 'teacher@example.com',
      password: 'a-secure-password',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
      timeZone: 'America/New_York',
    });

    expect(result.user.role).toBe(UserRole.TEACHER);
    expect(result.user.email).toBe('teacher@example.com');
    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    expect(savedUsers).toHaveLength(1);
    expect(savedTeachers).toHaveLength(1);
    expect((savedTeachers[0] as { _id: string })._id).toBe(savedUsers[0]._id);
    expect(savedUsers[0].role).toBe(UserRole.TEACHER);
    expect(savedUsers[0].refreshTokenHash).toHaveLength(64);
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('rejects an email that already has an account', async () => {
    jest.spyOn(UserModel, 'exists').mockReturnValue({
      exec: jest.fn().mockResolvedValue(true),
    } as never);
    const startSession = jest.spyOn(UserModel.db, 'startSession');

    await expect(
      new AuthService().registerTeacher({
        name: 'Existing Teacher',
        email: 'teacher@example.com',
        password: 'a-secure-password',
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
        timeZone: 'America/New_York',
      }),
    ).rejects.toThrow('An account with this email already exists');

    expect(startSession).not.toHaveBeenCalled();
  });
});
