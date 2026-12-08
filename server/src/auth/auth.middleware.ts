import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { auditContext } from '../common/audit/audit-context';
import {
  ForbiddenException,
  UnauthorizedException,
} from '../common/http-error';
import { UserModel } from '../db/models';
import { UserRole } from '../users/schemas/user.schema';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from './interfaces/jwt-payload.interface';

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
  }
}

export const authenticate: RequestHandler = async (
  request,
  _response,
  next,
) => {
  try {
    const authorization = request.header('authorization');
    const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) throw new UnauthorizedException('Access token is required');

    let payload: AccessTokenPayload;
    try {
      const verified = jwt.verify(token, process.env.JWT_ACCESS_SECRET ?? '', {
        algorithms: ['HS256'],
      });
      if (
        typeof verified === 'string' ||
        verified.type !== 'access' ||
        typeof verified.sub !== 'string' ||
        !Object.values(UserRole).includes(verified.role as UserRole)
      ) {
        throw new Error('Invalid access token payload');
      }
      payload = verified as AccessTokenPayload;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const user = await UserModel.findById(payload.sub)
      .select('name email role isActive mustChangePassword')
      .lean()
      .exec();
    if (!user || !user.isActive || user.role !== payload.role) {
      throw new UnauthorizedException('Account is unavailable');
    }

    request.user = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    };
    const context = auditContext.getStore();
    auditContext.enterWith({
      requestId: context?.requestId ?? 'unknown',
      actorId: request.user.id,
      actorRole: request.user.role,
      ip: context?.ip,
      userAgent: context?.userAgent,
    });
    next();
  } catch (error) {
    next(error);
  }
};

export function requireRoles(...roles: UserRole[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.user || !roles.includes(request.user.role)) {
      next(
        new ForbiddenException(
          'You do not have permission to access this resource',
        ),
      );
      return;
    }
    next();
  };
}
