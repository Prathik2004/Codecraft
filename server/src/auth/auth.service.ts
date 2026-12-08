import { compare, hash } from 'bcryptjs';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import jwt from 'jsonwebtoken';
import { auditContext } from '../common/audit/audit-context';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '../common/http-error';
import { TeacherModel, UserModel } from '../db/models';
import { UserRole } from '../users/schemas/user.schema';
import { durationToMilliseconds } from '../config/environment';
import { SendGridEmailService } from '../email/sendgrid-email.service';
import { LoginDto } from './dto/login.dto';
import { TeacherRegistrationDto } from './dto/teacher-registration.dto';
import {
  AccessTokenPayload,
  AuthenticatedUser,
  RefreshTokenPayload,
} from './interfaces/jwt-payload.interface';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.getOwnPropertyDescriptor(error, 'code')?.value === 11000
  );
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

export const PASSWORD_RESET_TTL_MINUTES = 15;

export class AuthService {
  constructor(
    private readonly emailService: Pick<
      SendGridEmailService,
      'sendPasswordResetEmail'
    > = new SendGridEmailService(),
  ) {}

  private readonly users = UserModel;
  private readonly teachers = TeacherModel;
  private readonly config = process.env;

  async login(credentials: LoginDto): Promise<TokenPair> {
    const user = await this.users
      .findOne({ email: credentials.email })
      .select('+passwordHash');
    if (
      !user ||
      !user.isActive ||
      !(await compare(credentials.password, user.passwordHash))
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (
      user.mustChangePassword &&
      user.mustChangePasswordUntil &&
      user.mustChangePasswordUntil <= new Date()
    ) {
      throw new UnauthorizedException(
        'Temporary password has expired; contact your teacher for a new one',
      );
    }

    const tokens = this.issueTokenPair(
      user._id.toString(),
      user.email,
      user.name,
      user.role,
      user.mustChangePassword,
    );
    await auditContext.run(
      {
        actorId: user._id.toString(),
        actorRole: user.role,
        requestId: randomUUID(),
      },
      () =>
        this.users.updateOne(
          { _id: user._id },
          { $set: { refreshTokenHash: this.hashToken(tokens.refreshToken) } },
        ),
    );
    return tokens;
  }

  async registerTeacher(input: TeacherRegistrationDto): Promise<TokenPair> {
    const existing = await this.users.exists({ email: input.email }).exec();
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const user = new this.users({
      name: input.name,
      email: input.email,
      passwordHash: await hash(input.password, 12),
      role: UserRole.TEACHER,
      timeZone: input.timeZone ?? 'UTC',
    });
    const teacher = new this.teachers({
      _id: user._id,
      userId: user._id,
      name: input.name,
      email: input.email,
      ...(input.meetingUrl ? { meetingUrl: input.meetingUrl } : {}),
      timeZone: input.timeZone ?? 'UTC',
      onboardingCompleted: false,
    });
    const tokens = this.issueTokenPair(
      user._id.toString(),
      user.email,
      user.name,
      UserRole.TEACHER,
    );
    user.refreshTokenHash = this.hashToken(tokens.refreshToken);

    const requestContext = auditContext.getStore();
    const session = await this.users.db.startSession();
    try {
      await session.withTransaction(async () => {
        await auditContext.run(
          {
            ...(requestContext ?? { requestId: randomUUID() }),
            actorId: user._id.toString(),
            actorRole: UserRole.TEACHER,
          },
          async () => {
            await user.save({ session });
            await teacher.save({ session });
          },
        );
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }

    return tokens;
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    let payload: RefreshTokenPayload;
    try {
      payload = this.verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.users
      .findById(payload.sub)
      .select('+refreshTokenHash');
    const presentedHash = this.hashToken(refreshToken);
    if (
      !user ||
      !user.isActive ||
      !user.refreshTokenHash ||
      !this.equalHashes(user.refreshTokenHash, presentedHash)
    ) {
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    const pair = this.issueTokenPair(
      user._id.toString(),
      user.email,
      user.name,
      user.role,
      user.mustChangePassword,
    );
    const updated = await auditContext.run(
      {
        actorId: user._id.toString(),
        actorRole: user.role,
        requestId: randomUUID(),
      },
      () =>
        this.users.updateOne(
          { _id: user._id, refreshTokenHash: user.refreshTokenHash },
          { $set: { refreshTokenHash: this.hashToken(pair.refreshToken) } },
        ),
    );
    if (updated.modifiedCount !== 1) {
      throw new UnauthorizedException('Refresh token has already been used');
    }
    return pair;
  }

  async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) {
      return;
    }

    let payload: RefreshTokenPayload;
    try {
      payload = this.verifyRefreshToken(refreshToken);
    } catch {
      return;
    }
    if (payload.type === 'refresh') {
      await auditContext.run(
        {
          actorId: payload.sub,
          actorRole: payload.role,
          requestId: randomUUID(),
        },
        () =>
          this.users.updateOne(
            {
              _id: payload.sub,
              refreshTokenHash: this.hashToken(refreshToken),
            },
            { $unset: { refreshTokenHash: 1 } },
          ),
      );
    }
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<TokenPair> {
    if (newPassword.length < 8 || Buffer.byteLength(newPassword, 'utf8') > 72) {
      throw new BadRequestException(
        'Password must be at least 8 characters and no more than 72 UTF-8 bytes',
      );
    }
    const user = await this.users
      .findById(userId)
      .select('+passwordHash')
      .exec();
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is unavailable');
    }
    if (!(await compare(currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const passwordHash = await hash(newPassword, 12);
    const tokens = this.issueTokenPair(
      user._id.toString(),
      user.email,
      user.name,
      user.role,
    );
    const updated = await this.users.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordHash,
          mustChangePassword: false,
          refreshTokenHash: this.hashToken(tokens.refreshToken),
        },
        $unset: { mustChangePasswordUntil: 1 },
      },
    );
    if (updated.matchedCount !== 1) {
      throw new UnauthorizedException('Account is unavailable');
    }
    return tokens;
  }

  /**
   * Always resolves without revealing whether the email has an account.
   * A new request replaces any earlier link, so only the latest one works.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.users.findOne({ email, isActive: true });
    if (!user) {
      return;
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(
      Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000,
    );
    await this.users.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordResetTokenHash: this.hashToken(token),
          passwordResetExpiresAt: expiresAt,
        },
      },
    );
    try {
      await this.emailService.sendPasswordResetEmail({
        recipientEmail: user.email,
        recipientName: user.name,
        token,
        expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
      });
    } catch (error) {
      // The link was never delivered, so make sure it cannot be used.
      await this.users.updateOne(
        { _id: user._id },
        { $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 } },
      );
      console.error(
        'Password reset email failed:',
        error instanceof Error ? error.message : error,
      );
    }
  }

  async isPasswordResetTokenValid(token: string): Promise<boolean> {
    const exists = await this.users.exists({
      passwordResetTokenHash: this.hashToken(token),
      passwordResetExpiresAt: { $gt: new Date() },
      isActive: true,
    });
    return Boolean(exists);
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    if (newPassword.length < 8 || Buffer.byteLength(newPassword, 'utf8') > 72) {
      throw new BadRequestException(
        'Password must be at least 8 characters and no more than 72 UTF-8 bytes',
      );
    }
    const passwordHash = await hash(newPassword, 12);
    // One atomic step: match an unexpired token and consume it, so a second
    // click (or a concurrent one) finds nothing and fails.
    const updated = await this.users.findOneAndUpdate(
      {
        passwordResetTokenHash: this.hashToken(token),
        passwordResetExpiresAt: { $gt: new Date() },
        isActive: true,
      },
      {
        $set: { passwordHash, mustChangePassword: false },
        $unset: {
          passwordResetTokenHash: 1,
          passwordResetExpiresAt: 1,
          mustChangePasswordUntil: 1,
          refreshTokenHash: 1,
        },
      },
    );
    if (!updated) {
      throw new BadRequestException(
        'This reset link is invalid, has expired, or was already used. Request a new one.',
      );
    }
  }

  private issueTokenPair(
    userId: string,
    email: string,
    name: string,
    role: UserRole,
    mustChangePassword = false,
  ): TokenPair {
    const accessPayload: AccessTokenPayload = {
      sub: userId,
      role,
      type: 'access',
    };
    const refreshPayload: RefreshTokenPayload = {
      sub: userId,
      role,
      type: 'refresh',
      jti: randomUUID(),
    };

    const accessToken = jwt.sign(
      accessPayload,
      String(this.config.JWT_ACCESS_SECRET),
      {
        algorithm: 'HS256',
        expiresIn:
          durationToMilliseconds(
            String(this.config.ACCESS_TOKEN_EXPIRY ?? '15m'),
          ) / 1_000,
      },
    );
    const refreshToken = jwt.sign(
      refreshPayload,
      String(this.config.JWT_REFRESH_SECRET),
      {
        algorithm: 'HS256',
        expiresIn:
          durationToMilliseconds(
            String(this.config.REFRESH_TOKEN_EXPIRY ?? '7d'),
          ) / 1_000,
      },
    );

    return {
      accessToken,
      refreshToken,
      user: { id: userId, email, name, role, mustChangePassword },
    };
  }

  private verifyRefreshToken(token: string): RefreshTokenPayload {
    const verified = jwt.verify(token, String(this.config.JWT_REFRESH_SECRET), {
      algorithms: ['HS256'],
    });
    if (
      typeof verified === 'string' ||
      verified.type !== 'refresh' ||
      typeof verified.sub !== 'string' ||
      !Object.values(UserRole).includes(verified.role as UserRole) ||
      typeof verified.jti !== 'string'
    ) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return verified as RefreshTokenPayload;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private equalHashes(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left, 'hex');
    const rightBuffer = Buffer.from(right, 'hex');
    return (
      leftBuffer.length === rightBuffer.length &&
      timingSafeEqual(leftBuffer, rightBuffer)
    );
  }
}
