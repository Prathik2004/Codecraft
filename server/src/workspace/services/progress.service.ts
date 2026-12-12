import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import {
  AttendanceStatus,
  ClassSessionStatus,
} from '../schemas/class-session.schema';
import { WorkspaceDomain } from './workspace-domain';

/** Parent-facing learning materials and progress reports. */
export class ProgressService extends WorkspaceDomain {
  async listParentMaterials(user: AuthenticatedUser, childIdValue?: string) {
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
    const childIds = children.map((child) => child._id);
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId')
      .lean()
      .exec();
    const courseIds = [
      ...new Set(enrollments.map((entry) => entry.courseId.toString())),
    ].map((id) => id);
    if (!courseIds.length) return [];
    const [courses, modules] = await Promise.all([
      this.courses
        .find({ _id: { $in: courseIds }, isActive: true })
        .select('_id title')
        .lean()
        .exec(),
      this.modules
        .find({ courseId: { $in: courseIds } })
        .select('_id courseId title position')
        .sort({ position: 1 })
        .lean()
        .exec(),
    ]);
    const lessons = await this.lessons
      .find({ moduleId: { $in: modules.map((module) => module._id) } })
      .select('_id moduleId title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const resources = await this.resources
      .find({ lessonId: { $in: lessons.map((lesson) => lesson._id) } })
      .select(
        '_id lessonId title type url storageKey contentType originalName createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(1_000)
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const moduleById = new Map(
      modules.map((module) => [module._id.toString(), module]),
    );
    const lessonById = new Map(
      lessons.map((lesson) => [lesson._id.toString(), lesson]),
    );
    const childByCourse = new Map<string, string[]>();
    for (const enrollment of enrollments) {
      const key = enrollment.courseId.toString();
      const items = childByCourse.get(key) ?? [];
      items.push(enrollment.childId.toString());
      childByCourse.set(key, items);
    }
    const displayResources = await Promise.all(
      resources.map(async (resource) => {
        const { storageKey, contentType, originalName, ...displayResource } =
          resource;
        return {
          ...displayResource,
          url:
            storageKey && contentType
              ? await this.storage.createDownloadUrl(
                  storageKey,
                  contentType,
                  originalName,
                )
              : resource.url,
        };
      }),
    );
    return displayResources.flatMap((resource) => {
      const lesson = lessonById.get(resource.lessonId.toString());
      const module = lesson && moduleById.get(lesson.moduleId.toString());
      const course = module && courseById.get(module.courseId.toString());
      if (!lesson || !module || !course) return [];
      return [
        {
          ...resource,
          lesson: { id: lesson._id, title: lesson.title },
          module: { id: module._id, title: module.title },
          course: { id: course._id, title: course.title },
          childIds: childByCourse.get(course._id.toString()) ?? [],
        },
      ];
    });
  }

  async getParentProgress(user: AuthenticatedUser, childIdValue?: string) {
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
    if (!children.length) return { children: [], attendance: null };
    const childIds = children.map((child) => child._id);
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId feePerClassCents')
      .lean()
      .exec();
    const courseIds = [
      ...new Set(enrollments.map((item) => item.courseId.toString())),
    ].map((id) => id);
    const [courses, modules, sessions] = await Promise.all([
      this.courses
        .find({ _id: { $in: courseIds } })
        .select('_id title classCount')
        .lean()
        .exec(),
      this.modules
        .find({ courseId: { $in: courseIds } })
        .select('_id courseId')
        .lean()
        .exec(),
      this.classSessions
        .find({
          childId: { $in: childIds },
          status: ClassSessionStatus.COMPLETED,
        })
        .select('childId courseId lessonId attendance')
        .lean()
        .exec(),
    ]);
    const lessons = await this.lessons
      .find({ moduleId: { $in: modules.map((module) => module._id) } })
      .select('_id moduleId title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const moduleById = new Map(
      modules.map((module) => [module._id.toString(), module]),
    );
    const lessonsByCourse = new Map<string, typeof lessons>();
    for (const lesson of lessons) {
      const module = moduleById.get(lesson.moduleId.toString());
      if (!module) continue;
      const key = module.courseId.toString();
      const list = lessonsByCourse.get(key) ?? [];
      list.push(lesson);
      lessonsByCourse.set(key, list);
    }
    const progress = children.map((child) => {
      const childEnrollments = enrollments.filter(
        (enrollment) => enrollment.childId.toString() === child._id.toString(),
      );
      const childCourses = childEnrollments.flatMap((enrollment) => {
        const course = courseById.get(enrollment.courseId.toString());
        if (!course) return [];
        const courseLessons = lessonsByCourse.get(course._id.toString()) ?? [];
        const completedSessions = sessions.filter(
          (session) =>
            session.childId.toString() === child._id.toString() &&
            session.courseId.toString() === course._id.toString(),
        );
        const completedLessonIds = new Set(
          completedSessions
            .map((session) => session.lessonId?.toString())
            .filter((id): id is string => !!id),
        );
        const completedCount =
          completedLessonIds.size > 0
            ? completedLessonIds.size
            : completedSessions.length;
        const total = course.classCount ?? courseLessons.length;
        return [
          {
            courseId: course._id,
            course: course.title,
            completedClasses: completedCount,
            totalClasses: total,
            percent:
              total > 0
                ? Math.min(100, Math.round((completedCount / total) * 100))
                : 0,
            nextLesson:
              courseLessons.find(
                (lesson) => !completedLessonIds.has(lesson._id.toString()),
              ) ?? null,
          },
        ];
      });
      return {
        child: {
          id: child._id,
          firstName: child.firstName,
          lastName: child.lastName,
        },
        courses: childCourses,
      };
    });
    const recorded = sessions.filter(
      (session) => session.attendance !== AttendanceStatus.NOT_RECORDED,
    );
    const attended = recorded.filter(
      (session) =>
        session.attendance === AttendanceStatus.PRESENT ||
        session.attendance === AttendanceStatus.LATE,
    ).length;
    return {
      children: progress,
      attendance: {
        total: recorded.length,
        present: recorded.filter(
          (item) => item.attendance === AttendanceStatus.PRESENT,
        ).length,
        late: recorded.filter(
          (item) => item.attendance === AttendanceStatus.LATE,
        ).length,
        absent: recorded.filter(
          (item) => item.attendance === AttendanceStatus.ABSENT,
        ).length,
        percent: recorded.length
          ? Math.round((attended / recorded.length) * 100)
          : 0,
      },
    };
  }
}
