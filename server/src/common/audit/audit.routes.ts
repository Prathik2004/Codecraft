import { Router } from 'express';
import { Types } from 'mongoose';
import { authenticate, requireRoles } from '../../auth/auth.middleware';
import { UserRole } from '../../users/schemas/user.schema';
import { BadRequestException } from '../http-error';
import { AuditAction } from './audit-log.schema';
import { AuditLogModel } from '../../db/models';

export const auditRouter = Router();

auditRouter.get(
  '/',
  authenticate,
  requireRoles(UserRole.TEACHER, UserRole.PARENT),
  async (request, response, next) => {
    try {
      const {
        action,
        entity,
        from,
        to,
        before,
        limit: limitValue,
      } = request.query;
      if (
        action !== undefined &&
        !Object.values(AuditAction).includes(action as AuditAction)
      ) {
        throw new BadRequestException('action is invalid');
      }
      if (
        entity !== undefined &&
        (typeof entity !== 'string' || entity.length > 100)
      ) {
        throw new BadRequestException('entity is invalid');
      }
      const parseDate = (value: unknown, name: string) => {
        if (value === undefined) return undefined;
        if (typeof value !== 'string') {
          throw new BadRequestException(`${name} must be a date`);
        }
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) {
          throw new BadRequestException(`${name} must be a valid date`);
        }
        return date;
      };
      const fromDate = parseDate(from, 'from');
      const toDate = parseDate(to, 'to');
      const beforeDate = parseDate(before, 'before');
      if (fromDate && toDate && fromDate >= toDate) {
        throw new BadRequestException('"from" must be earlier than "to"');
      }
      const limit =
        limitValue === undefined
          ? 50
          : typeof limitValue === 'string'
            ? Number(limitValue)
            : Number.NaN;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new BadRequestException('limit must be between 1 and 100');
      }
      const filter: Record<string, unknown> = {
        actorId: request.user!.id,
      };
      if (action) filter.action = action;
      if (entity) filter.entity = entity;
      const occurredAt: Record<string, Date> = {};
      if (fromDate) occurredAt.$gte = fromDate;
      if (toDate) occurredAt.$lte = toDate;
      if (beforeDate) occurredAt.$lt = beforeDate;
      if (Object.keys(occurredAt).length) filter.occurredAt = occurredAt;

      const [items, total] = await Promise.all([
        AuditLogModel.find(filter)
          .select(
            'actorId actorRole action entity entityId changes requestId ip userAgent occurredAt',
          )
          .sort({ occurredAt: -1, _id: -1 })
          .limit(limit)
          .lean()
          .exec(),
        AuditLogModel.countDocuments(filter).exec(),
      ]);
      response.json({ items, total, limit });
    } catch (error) {
      next(error);
    }
  },
);
