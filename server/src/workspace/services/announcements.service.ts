import { NotFoundException } from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import type { UpdateAnnouncementDto } from '../dto/workspace.dto';
import { WorkspaceDomain } from './workspace-domain';

/** Course announcements. */
export class AnnouncementsService extends WorkspaceDomain {
  async listParentAnnouncements(
    user: AuthenticatedUser,
    childIdValue?: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const children = childIdValue
      ? [
          await this.requireParentChild(
            parentId,
            this.objectId(childIdValue, 'childId'),
          ),
        ]
      : await this.children
          .find({ parentId, isArchived: false })
          .select('_id firstName lastName')
          .lean()
          .exec();
    if (!children.length) return [];
    return this.getParentAnnouncements(children.map((child) => child._id));
  }

  async createAnnouncement(
    user: AuthenticatedUser,
    input: {
      courseId?: string;
      targetChildIds?: string[];
      title: string;
      message: string;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = input.courseId
      ? this.objectId(input.courseId, 'courseId')
      : undefined;
    if (courseId) await this.requireTeacherCourse(teacherId, courseId);
    const targetChildIds = [...new Set(input.targetChildIds ?? [])].map((id) =>
      this.objectId(id, 'targetChildId'),
    );
    if (targetChildIds.length) {
      const [linked, enrolled] = await Promise.all([
        this.teacherStudents.countDocuments({
          teacherId,
          childId: { $in: targetChildIds },
          isActive: true,
        }),
        courseId
          ? this.enrollments.countDocuments({
              teacherId,
              courseId,
              childId: { $in: targetChildIds },
              isActive: true,
            })
          : Promise.resolve(targetChildIds.length),
      ]);
      if (
        linked !== targetChildIds.length ||
        enrolled !== targetChildIds.length
      ) {
        throw new NotFoundException(
          'One or more students are not linked to you',
        );
      }
    }
    return this.announcements.create({
      teacherId,
      courseId,
      targetChildIds,
      isTargeted: targetChildIds.length > 0,
      title: input.title,
      message: input.message,
    });
  }

  async listTeacherAnnouncements(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.announcements
      .find({ teacherId })
      .select(
        '_id courseId targetChildIds title message isPublished publishedAt createdAt',
      )
      .sort({ publishedAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  async updateAnnouncement(
    user: AuthenticatedUser,
    announcementIdValue: string,
    input: UpdateAnnouncementDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const announcementId = this.objectId(announcementIdValue, 'announcementId');
    const updated = await this.announcements
      .findOneAndUpdate(
        { _id: announcementId, teacherId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Announcement not found');
    return updated;
  }

  async deleteAnnouncement(
    user: AuthenticatedUser,
    announcementIdValue: string,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const announcementId = this.objectId(announcementIdValue, 'announcementId');
    const result = await this.announcements.deleteOne({
      _id: announcementId,
      teacherId,
    });
    if (result.deletedCount === 0) {
      throw new NotFoundException('Announcement not found');
    }
    return { success: true };
  }
}
