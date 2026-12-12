import { Router } from 'express';
import { authenticate, requireRoles } from '../../auth/auth.middleware';
import { UserRole } from '../../users/schemas/user.schema';
import { BadRequestException } from '../http-error';
import { AuditAction, AuditCategory, AuditOutcome } from './audit-log.schema';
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
        category,
        outcome,
        requestId,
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
        category !== undefined &&
        !Object.values(AuditCategory).includes(category as AuditCategory)
      ) {
        throw new BadRequestException('category is invalid');
      }
      if (
        outcome !== undefined &&
        !Object.values(AuditOutcome).includes(outcome as AuditOutcome)
      ) {
        throw new BadRequestException('outcome is invalid');
      }
      if (
        requestId !== undefined &&
        (typeof requestId !== 'string' || requestId.length > 128)
      ) {
        throw new BadRequestException('requestId is invalid');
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
      if (category) filter.category = category;
      if (outcome) filter.outcome = outcome;
      if (requestId) filter.requestId = requestId;
      if (entity) filter.entity = entity;
      const occurredAt: Record<string, Date> = {};
      if (fromDate) occurredAt.$gte = fromDate;
      if (toDate) occurredAt.$lte = toDate;
      if (beforeDate) occurredAt.$lt = beforeDate;
      if (Object.keys(occurredAt).length) filter.occurredAt = occurredAt;

      const [items, total] = await Promise.all([
        AuditLogModel.find(filter)
          .select(
            'category actorId actorRole action outcome entity entityId changes http email auth error requestId ip userAgent occurredAt',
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
