import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../../users/schemas/user.schema';
import {
  CreateChildDto,
  CreateStudentDto,
  UpdateChildDto,
} from '../dto/workspace.dto';
import {
  EmailDeliveryError,
  type StudentRegistrationEmail,
} from '../../email/sendgrid-email.service';
import { WorkspaceDomain } from './workspace-domain';

/** Teacher rosters, parent invitations and parent-managed children. */
export class StudentsService extends WorkspaceDomain {
  async listTeacherStudents(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    const pageSize = Math.min(Math.max(limit, 1), 200);
    const links = await this.teacherStudents
      .find({ teacherId, isActive: true })
      .select('_id childId createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(pageSize)
      .lean()
      .exec();
    const childIds = links.map((link) => link.childId);
    if (childIds.length === 0) return [];

    const children = await this.children
      .find({ _id: { $in: childIds }, isArchived: false })
      .select('parentId firstName lastName dateOfBirth')
      .lean()
      .exec();
    const parentIds = [
      ...new Set(children.map((child) => child.parentId.toString())),
    ].map((id) => id);
    const parents = await this.users
      .find({ _id: { $in: parentIds }, role: UserRole.PARENT, isActive: true })
      .select('name email phone mustChangePassword')
      .lean()
      .exec();
    const childById = new Map(
      children.map((child) => [child._id.toString(), child]),
    );
    const parentById = new Map(
      parents.map((parent) => [parent._id.toString(), parent]),
    );

    return links.flatMap((link) => {
      const child = childById.get(link.childId.toString());
      if (!child) return [];
      const parent = parentById.get(child.parentId.toString());
      return [
        {
          id: link._id,
          linkedAt: link.createdAt,
          child: {
            id: child._id,
            firstName: child.firstName,
            lastName: child.lastName,
            dateOfBirth: child.dateOfBirth,
            parent: parent
              ? {
                  id: parent._id,
                  name: parent.name,
                  email: parent.email,
                  phone: parent.phone,
                  mustChangePassword: parent.mustChangePassword,
                }
              : null,
          },
        },
      ];
    });
  }

  async createTeacherStudent(user: AuthenticatedUser, input: CreateStudentDto) {
    const teacherId = this.objectId(user.id, 'user id');
    const temporaryPassword = randomBytes(8).toString('base64url').slice(0, 10);
    const passwordHash = await hash(temporaryPassword, 12);
    const dateOfBirth = input.dateOfBirth
      ? this.date(input.dateOfBirth, 'dateOfBirth')
      : undefined;
    if (dateOfBirth && dateOfBirth > new Date()) {
      throw new BadRequestException('dateOfBirth cannot be in the future');
    }

    const registration = await this.inTransaction(async (session) => {
      let parent = await this.users
        .findOne({ email: input.parentEmail })
        .session(session)
        .exec();
      const createdParent = !parent;
      if (parent && parent.role !== UserRole.PARENT) {
        throw new ConflictException(
          'That email is already used by a teacher account',
        );
      }
      if (parent && !parent.isActive) {
        throw new ConflictException(
          'That parent account is currently unavailable',
        );
      }
      if (!parent) {
        [parent] = await this.users.create(
          [
            {
              name: input.parentName,
              email: input.parentEmail,
              phone: input.phone,
              passwordHash,
              role: UserRole.PARENT,
              mustChangePassword: true,
              mustChangePasswordUntil: new Date(
                Date.now() + 7 * 24 * 60 * 60 * 1_000,
              ),
            },
          ],
          { session, ordered: true },
        );
      } else if (input.phone && !parent.phone) {
        parent.phone = input.phone;
        await parent.save({ session });
      }

      const [child] = await this.children.create(
        [
          {
            parentId: parent._id,
            firstName: input.childFirstName,
            lastName: input.childLastName,
            dateOfBirth,
          },
        ],
        { session, ordered: true },
      );
      await this.teacherStudents.create(
        [
          {
            teacherId,
            childId: child._id,
            linkedBy: teacherId,
          },
        ],
        { session, ordered: true },
      );

      return {
        child: {
          id: child._id,
          firstName: child.firstName,
          lastName: child.lastName,
          dateOfBirth: child.dateOfBirth,
        },
        parent: {
          id: parent._id,
          name: parent.name,
          email: parent.email,
          phone: parent.phone,
        },
        ...(createdParent
          ? { temporaryPassword, mustChangePassword: true }
          : { parentAlreadyHadAccount: true }),
      };
    });

    const emailTemporaryPassword =
      'temporaryPassword' in registration
        ? registration.temporaryPassword
        : undefined;
    const emailResult = await this.sendStudentRegistrationEmail({
      recipientEmail: registration.parent.email,
      recipientName: registration.parent.name,
      teacherName: user.name,
      learnerName: `${registration.child.firstName} ${registration.child.lastName}`,
      ...(emailTemporaryPassword
        ? { temporaryPassword: emailTemporaryPassword }
        : {}),
    });
    return { ...registration, ...emailResult };
  }

  async resendParentInvitation(user: AuthenticatedUser, childIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const temporaryPassword = randomBytes(8).toString('base64url').slice(0, 10);
    const passwordHash = await hash(temporaryPassword, 12);
    const registration = await this.inTransaction(async (session) => {
      const child = await this.requireTeacherChild(teacherId, childId, {
        session,
      });
      const parent = await this.users
        .findOne({
          _id: child.parentId,
          role: UserRole.PARENT,
          isActive: true,
        })
        .session(session)
        .exec();
      if (!parent) throw new NotFoundException('Parent account not found');
      if (!parent.mustChangePassword) {
        throw new ConflictException(
          'The parent has already set a password; there is no one-time password to resend',
        );
      }

      parent.passwordHash = passwordHash;
      parent.mustChangePasswordUntil = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1_000,
      );
      await parent.save({ session });

      return {
        child: {
          firstName: child.firstName,
          lastName: child.lastName,
        },
        parent: {
          name: parent.name,
          email: parent.email,
        },
        temporaryPassword,
        mustChangePassword: true,
      };
    });
    const emailResult = await this.sendStudentRegistrationEmail({
      recipientEmail: registration.parent.email,
      recipientName: registration.parent.name,
      teacherName: user.name,
      learnerName: `${registration.child.firstName} ${registration.child.lastName}`,
      temporaryPassword,
    });
    return { ...registration, ...emailResult };
  }

  private async sendStudentRegistrationEmail(
    details: StudentRegistrationEmail,
  ) {
    try {
      await this.email.sendStudentRegistrationEmail(details);
      return { emailSent: true as const };
    } catch (error) {
      if (!(error instanceof EmailDeliveryError)) throw error;
      console.error('Student registration email failed', { code: error.code });
      return {
        emailSent: false as const,
        emailMessage: details.temporaryPassword
          ? 'The learner was added, but the sign-in email could not be sent. Share the one-time password securely with the parent.'
          : 'The learner was added, but the parent notification email could not be sent. The parent can still use their existing sign-in details.',
      };
    }
  }

  async unlinkTeacherStudent(user: AuthenticatedUser, childIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireTeacherChild(teacherId, childId);
    await this.teacherStudents.updateOne(
      { teacherId, childId, isActive: true },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async listParentChildren(user: AuthenticatedUser) {
    const parentId = this.objectId(user.id, 'user id');
    return this.children
      .find({ parentId, isArchived: false })
      .select('_id firstName lastName dateOfBirth createdAt')
      .sort({ createdAt: 1 })
      .lean()
      .exec();
  }

  async createParentChild(user: AuthenticatedUser, input: CreateChildDto) {
    const parentId = this.objectId(user.id, 'user id');
    const dateOfBirth = input.dateOfBirth
      ? this.date(input.dateOfBirth, 'dateOfBirth')
      : undefined;
    if (dateOfBirth && dateOfBirth > new Date()) {
      throw new BadRequestException('dateOfBirth cannot be in the future');
    }
    const child = await this.children.create({
      parentId,
      firstName: input.firstName,
      lastName: input.lastName,
      dateOfBirth,
    });
    return {
      id: child._id,
      firstName: child.firstName,
      lastName: child.lastName,
      dateOfBirth: child.dateOfBirth,
    };
  }

  async updateParentChild(
    user: AuthenticatedUser,
    childIdValue: string,
    input: UpdateChildDto,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    if (input.dateOfBirth) {
      const dateOfBirth = this.date(input.dateOfBirth, 'dateOfBirth');
      if (dateOfBirth > new Date()) {
        throw new BadRequestException('dateOfBirth cannot be in the future');
      }
      input.dateOfBirth = dateOfBirth.toISOString();
    }
    const updated = await this.children
      .findOneAndUpdate(
        { _id: childId, parentId, isArchived: false },
        { $set: input },
        { new: true, runValidators: true },
      )
      .select('_id firstName lastName dateOfBirth')
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Student not found');
    return updated;
  }

  async archiveParentChild(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    await this.children.updateOne(
      { _id: childId, parentId, isArchived: false },
      { $set: { isArchived: true } },
    );
    await this.teacherStudents.updateMany(
      { childId, isActive: true },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async linkParentChildTeacher(
    user: AuthenticatedUser,
    childIdValue: string,
    teacherEmail: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const teacher = await this.teachers
      .findOne({
        email: teacherEmail.trim().toLowerCase(),
        isActive: true,
      })
      .select('_id name email')
      .lean()
      .exec();
    if (!teacher) throw new NotFoundException('Teacher not found');
    const teacherId = teacher._id;
    const existing = await this.teacherStudents.findOne({
      teacherId,
      childId,
    });
    if (existing?.isActive) {
      throw new ConflictException(
        'This student is already linked to that teacher',
      );
    }
    if (existing) {
      await this.teacherStudents.updateOne(
        { _id: existing._id, isActive: false },
        { $set: { isActive: true, linkedBy: parentId } },
      );
    } else {
      await this.teacherStudents.create({
        teacherId,
        childId,
        linkedBy: parentId,
      });
    }
    return {
      teacher: { id: teacher._id, name: teacher.name, email: teacher.email },
    };
  }

  async unlinkParentChildTeacher(
    user: AuthenticatedUser,
    childIdValue: string,
    teacherIdValue: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const teacherId = this.objectId(teacherIdValue, 'teacherId');
    await this.requireParentChild(parentId, childId);
    const result = await this.teacherStudents.updateOne(
      { teacherId, childId, isActive: true },
      { $set: { isActive: false } },
    );
    if (result.modifiedCount !== 1) {
      throw new NotFoundException('Teacher link not found');
    }
    return { success: true };
  }

  async listParentChildTeachers(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const links = await this.teacherStudents
      .find({ childId, isActive: true })
      .select('teacherId createdAt')
      .lean()
      .exec();
    const teachers = await this.teachers
      .find({
        _id: { $in: links.map((link) => link.teacherId) },
        isActive: true,
      })
      .select('name email')
      .lean()
      .exec();
    const byId = new Map(
      teachers.map((teacher) => [teacher._id.toString(), teacher]),
    );
    return links.flatMap((link) => {
      const teacher = byId.get(link.teacherId.toString());
      return teacher
        ? [
            {
              id: teacher._id,
              name: teacher.name,
              email: teacher.email,
              linkedAt: link.createdAt,
            },
          ]
        : [];
    });
  }
}
