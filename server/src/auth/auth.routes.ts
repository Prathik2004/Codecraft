import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { durationToMilliseconds } from '../config/environment';
import { asyncHandler } from '../common/async-handler';
import { authenticate } from './auth.middleware';
import { AuthService } from './auth.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import {
  ResetPasswordDto,
  ValidateResetTokenDto,
} from './dto/reset-password.dto';
import { TeacherRegistrationDto } from './dto/teacher-registration.dto';
import { validateBody } from '../common/validate-body';

const authService = new AuthService();

function authRateLimit(limit: number, message: string) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({
        statusCode: 429,
        message,
        code: 'RATE_LIMIT_EXCEEDED',
      });
    },
  });
}

const loginLimiter = authRateLimit(
  5,
  'Too many sign-in attempts. Wait a minute before trying again.',
);
const registrationLimiter = authRateLimit(
  3,
  'Too many account creation attempts. Wait a minute before trying again.',
);
const refreshLimiter = authRateLimit(
  10,
  'Too many session refresh requests. Wait a minute before trying again.',
);

const passwordResetLimiter = authRateLimit(
  3,
  'Too many password reset requests. Wait a minute before trying again.',
);

function setRefreshTokenCookie(response: Response, refreshToken: string): void {
  response.cookie('refresh_token', refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/api/v1/auth',
    maxAge: durationToMilliseconds(process.env.REFRESH_TOKEN_EXPIRY ?? '7d'),
  });
}

export const authRouter = Router();

authRouter.post(
  '/login',
  loginLimiter,
  validateBody(LoginDto),
  asyncHandler(async (request, response) => {
    const tokens = await authService.login(request.body as LoginDto);
    setRefreshTokenCookie(response, tokens.refreshToken);
    response.json({
      accessToken: tokens.accessToken,
      user: tokens.user,
    });
  }),
);

authRouter.post(
  '/teacher/register',
  registrationLimiter,
  validateBody(TeacherRegistrationDto),
  asyncHandler(async (request, response) => {
    const tokens = await authService.registerTeacher(
      request.body as TeacherRegistrationDto,
    );
    setRefreshTokenCookie(response, tokens.refreshToken);
    response.status(201).json({
      accessToken: tokens.accessToken,
      user: tokens.user,
    });
  }),
);

authRouter.post(
  '/refresh',
  refreshLimiter,
  asyncHandler(async (request, response) => {
    const cookieToken: unknown = request.cookies?.refresh_token;
    const refreshToken =
      typeof cookieToken === 'string' ? cookieToken : undefined;
    if (!refreshToken) {
      response.status(401).json({
        statusCode: 401,
        message: 'Your session has expired. Sign in again.',
        code: 'UNAUTHORIZED',
      });
      return;
    }
    const tokens = await authService.refresh(refreshToken);
    setRefreshTokenCookie(response, tokens.refreshToken);
    response.json({ accessToken: tokens.accessToken, user: tokens.user });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (request, response) => {
    const cookieToken: unknown = request.cookies?.refresh_token;
    await authService.logout(
      typeof cookieToken === 'string' ? cookieToken : undefined,
    );
    response.clearCookie('refresh_token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api/v1/auth',
    });
    response.json({ success: true });
  }),
);

authRouter.get('/me', authenticate, (request, response) =>
  response.json(request.user),
);

authRouter.post(
  '/change-password',
  authenticate,
  validateBody(ChangePasswordDto),
  asyncHandler(async (request, response) => {
    const input = request.body as ChangePasswordDto;
    const result = await authService.changePassword(
      request.user!.id,
      input.currentPassword,
      input.newPassword,
    );
    setRefreshTokenCookie(response, result.refreshToken);
    response.json({ accessToken: result.accessToken, user: result.user });
  }),
);

authRouter.post(
  '/forgot-password',
  passwordResetLimiter,
  validateBody(ForgotPasswordDto),
  asyncHandler(async (request, response) => {
    await authService.requestPasswordReset(
      (request.body as ForgotPasswordDto).email,
    );
    response.json({
      success: true,
      message:
        'If an account exists for that email, a reset link is on its way. It is valid for 15 minutes.',
    });
  }),
);

authRouter.post(
  '/reset-password/validate',
  refreshLimiter,
  validateBody(ValidateResetTokenDto),
  asyncHandler(async (request, response) => {
    const valid = await authService.isPasswordResetTokenValid(
      (request.body as ValidateResetTokenDto).token,
    );
    response.json({ valid });
  }),
);

authRouter.post(
  '/reset-password',
  passwordResetLimiter,
  validateBody(ResetPasswordDto),
  asyncHandler(async (request, response) => {
    const input = request.body as ResetPasswordDto;
    await authService.resetPassword(input.token, input.newPassword);
    response.json({ success: true });
  }),
);
