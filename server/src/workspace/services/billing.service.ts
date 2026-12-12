import {
  BadRequestException,
  NotFoundException,
} from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { ClassPaymentStatus } from '../schemas/class-payment.schema';
import { InvoiceStatus } from '../schemas/invoice.schema';
import { WorkspaceDomain } from './workspace-domain';

/** Invoices and per-class payments. */
export class BillingService extends WorkspaceDomain {
  async listParentInvoices(user: AuthenticatedUser, childIdValue?: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childIds = childIdValue
      ? [
          (
            await this.requireParentChild(
              parentId,
              this.objectId(childIdValue, 'childId'),
            )
          )._id,
        ]
      : (
          await this.children
            .find({ parentId, isArchived: false })
            .select('_id')
            .lean()
            .exec()
        ).map((child) => child._id);
    return this.invoices
      .find({ parentId, childId: { $in: childIds } })
      .select(
        '_id teacherId childId courseId number description amountCents currency status dueAt paidAt createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'teacherId', select: 'name' })
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  async listTeacherInvoices(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) return [];
    return this.invoices
      .find({ teacherId, childId: { $in: childIds } })
      .select(
        '_id parentId childId courseId number description amountCents currency status dueAt paidAt createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'parentId', select: 'name email' })
      .populate({ path: 'childId', select: 'firstName lastName' })
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  async updateTeacherInvoice(
    user: AuthenticatedUser,
    invoiceIdValue: string,
    status: InvoiceStatus,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const invoiceId = this.objectId(invoiceIdValue, 'invoiceId');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      throw new NotFoundException('Pending invoice not found');
    }
    if (![InvoiceStatus.PAID, InvoiceStatus.VOID].includes(status)) {
      throw new BadRequestException('Invoice status must be PAID or VOID');
    }
    const updated = await this.invoices
      .findOneAndUpdate(
        {
          _id: invoiceId,
          teacherId,
          childId: { $in: childIds },
          status: InvoiceStatus.PENDING,
        },
        {
          $set: {
            status,
            ...(status === InvoiceStatus.PAID ? { paidAt: new Date() } : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Pending invoice not found');
    return updated;
  }

  async listTeacherPayments(
    user: AuthenticatedUser,
    fromValue?: string,
    limit = 100,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      return {
        totals: { earnedCents: 0, receivedCents: 0, unpaidCount: 0 },
        monthly: [],
        history: [],
      };
    }
    const now = new Date();
    const from = fromValue
      ? this.date(fromValue, 'from')
      : new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const [history, monthly] = await Promise.all([
      this.classPayments
        .find({
          teacherId,
          childId: { $in: childIds },
          createdAt: { $gte: from },
        })
        .select(
          '_id childId courseId classSessionId amountCents status receivedAt createdAt',
        )
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(limit, 1), 200))
        .populate({ path: 'childId', select: 'firstName lastName' })
        .populate({ path: 'courseId', select: 'title' })
        .lean()
        .exec(),
      this.classPayments.aggregate<{
        _id: { year: number; month: number };
        earnedCents: number;
        receivedCents: number;
        unpaidCount: number;
      }>([
        {
          $match: {
            teacherId,
            childId: { $in: childIds },
            createdAt: { $gte: from },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            earnedCents: { $sum: '$amountCents' },
            receivedCents: {
              $sum: {
                $cond: [
                  { $eq: ['$status', ClassPaymentStatus.RECEIVED] },
                  '$amountCents',
                  0,
                ],
              },
            },
            unpaidCount: {
              $sum: {
                $cond: [
                  { $eq: ['$status', ClassPaymentStatus.TO_RECEIVE] },
                  1,
                  0,
                ],
              },
            },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
    ]);
    const totals = monthly.reduce(
      (acc, payment) => ({
        earnedCents: acc.earnedCents + payment.earnedCents,
        receivedCents: acc.receivedCents + payment.receivedCents,
        unpaidCount: acc.unpaidCount + payment.unpaidCount,
      }),
      { earnedCents: 0, receivedCents: 0, unpaidCount: 0 },
    );
    return { totals, monthly, history };
  }

  async updateTeacherPayment(
    user: AuthenticatedUser,
    paymentIdValue: string,
    status: ClassPaymentStatus,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const paymentId = this.objectId(paymentIdValue, 'paymentId');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      throw new NotFoundException('Payment record not found');
    }
    const updated = await this.classPayments
      .findOneAndUpdate(
        {
          _id: paymentId,
          teacherId,
          childId: { $in: childIds },
        },
        {
          $set: {
            status,
            ...(status === ClassPaymentStatus.RECEIVED
              ? { receivedAt: new Date() }
              : {}),
          },
          ...(status === ClassPaymentStatus.TO_RECEIVE
            ? { $unset: { receivedAt: 1 } }
            : {}),
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Payment record not found');
    return updated;
  }
}
