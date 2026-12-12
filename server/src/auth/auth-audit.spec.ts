import { hash } from 'bcryptjs';
import * as auditWriter from '../common/audit/audit-writer';
import { UserModel } from '../db/models';
import { UserRole } from '../users/schemas/user.schema';
import { AuthService } from './auth.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
// Built at runtime so secret scanners don't flag test fixtures.
const goodPassword = ['correct', 'horse', 'battery'].join('-');
const badPassword = ['not', 'the', 'one'].join('-');

describe('AuthService audit events', () => {
  const originalEnvironment = { ...process.env };
  let recordSpy: jest.SpiedFunction<typeof auditWriter.recordAuditEntry>;
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hash(goodPassword, 4);
  });

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(32);
    process.env.ACCESS_TOKEN_EXPIRY = '15m';
    process.env.REFRESH_TOKEN_EXPIRY = '7d';
    recordSpy = jest
      .spyOn(auditWriter, 'recordAuditEntry')
      .mockResolvedValue(undefined);
    jest
      .spyOn(UserModel, 'updateOne')
      .mockImplementation(() => Promise.resolve({ modifiedCount: 1 }) as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnvironment };
  });

  function mockUser(user: object | null) {
    jest.spyOn(UserModel, 'findOne').mockReturnValue({
      select: jest.fn().mockResolvedValue(user),
    } as unknown as ReturnType<typeof UserModel.findOne>);
  }

  const teacher = () => ({
    _id: USER_ID,
    email: 'teacher@example.com',
    name: 'Teacher',
    role: UserRole.TEACHER,
    isActive: true,
    mustChangePassword: false,
    passwordHash,
  });

  it('records a successful login with user, role and email', async () => {
    mockUser(teacher());
    await new AuthService().login({
      email: 'teacher@example.com',
      password: goodPassword,
    });

    expect(recordSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      category: 'AUTH',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      actorId: USER_ID,
      actorRole: 'TEACHER',
      entity: 'User',
      entityId: USER_ID,
      auth: { email: 'teacher@example.com' },
    });
    const logged = JSON.stringify(recordSpy.mock.calls);
    expect(logged).not.toContain(goodPassword);
    expect(logged).not.toContain(passwordHash);
  });

  it('records a wrong password with the reason', async () => {
    mockUser(teacher());
    await expect(
      new AuthService().login({
        email: 'teacher@example.com',
        password: badPassword,
      }),
    ).rejects.toThrow('Invalid email or password');

    expect(recordSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'LOGIN',
      outcome: 'FAILURE',
      actorId: USER_ID,
      auth: { email: 'teacher@example.com', reason: 'WRONG_PASSWORD' },
      error: { code: 'WRONG_PASSWORD', statusCode: 401 },
    });
    expect(JSON.stringify(recordSpy.mock.calls)).not.toContain(badPassword);
  });

  it('records a login for an unknown email without an actor', async () => {
    mockUser(null);
    await expect(
      new AuthService().login({
        email: 'nobody@example.com',
        password: badPassword,
      }),
    ).rejects.toThrow();

    expect(recordSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'LOGIN',
      outcome: 'FAILURE',
      actorId: null,
      actorRole: 'ANONYMOUS',
      auth: { email: 'nobody@example.com', reason: 'UNKNOWN_EMAIL' },
    });
  });

  it('records a signup for an email that is already registered', async () => {
    jest.spyOn(UserModel, 'exists').mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: USER_ID }),
    } as unknown as ReturnType<typeof UserModel.exists>);

    await expect(
      new AuthService().registerTeacher({
        name: 'Teacher',
        email: 'teacher@example.com',
        password: goodPassword,
      }),
    ).rejects.toThrow('already exists');

    expect(recordSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'SIGNUP',
      outcome: 'FAILURE',
      auth: {
        email: 'teacher@example.com',
        reason: 'EMAIL_ALREADY_REGISTERED',
      },
    });
  });

  it('records a sign-out without a session', async () => {
    await new AuthService().logout(undefined);
    expect(recordSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'LOGOUT',
      auth: { reason: 'NO_SESSION' },
    });
  });
});
