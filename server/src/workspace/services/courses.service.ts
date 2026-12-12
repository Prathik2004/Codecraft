import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import {
  CreateCourseDto,
  CreateLessonDto,
  CreateModuleDto,
  CreateResourceDto,
  UpdateCourseDto,
  UpdateLessonDto,
  UpdateModuleDto,
  UploadLessonAssetDto,
} from '../dto/workspace.dto';
import {
  createLessonAssetKey,
  validateLessonAsset,
  type LessonAssetFile,
} from '../../storage/lesson-asset';
import { ClassSessionStatus } from '../schemas/class-session.schema';
import type { Id } from './workspace-time';
import { WorkspaceDomain } from './workspace-domain';

/** Courses, curriculum (modules, lessons, resources) and lesson asset uploads. */
export class CoursesService extends WorkspaceDomain {
  async listTeacherCourses(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.courses
      .find({ teacherId })
      .select('_id title description classCount isActive createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()
      .exec();
  }

  async createCourse(user: AuthenticatedUser, input: CreateCourseDto) {
    const teacherId = this.objectId(user.id, 'user id');
    const course = await this.courses.create({
      ...input,
      teacherId,
    });
    return course;
  }

  async updateCourse(
    user: AuthenticatedUser,
    courseIdValue: string,
    input: UpdateCourseDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    const course = await this.courses
      .findOneAndUpdate(
        { _id: courseId, teacherId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  async archiveCourse(user: AuthenticatedUser, courseIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    await this.courses.updateOne(
      { _id: courseId, teacherId },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async listParentCourses(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const enrollments = await this.enrollments
      .find({ childId, isActive: true })
      .select('courseId teacherId enrolledAt feePerClassCents')
      .sort({ enrolledAt: -1 })
      .lean()
      .exec();
    const courseIds = enrollments.map((entry) => entry.courseId);
    const courses = await this.courses
      .find({ _id: { $in: courseIds }, isActive: true })
      .select('_id title description classCount teacherId')
      .lean()
      .exec();
    const teacherIds = [
      ...new Set(courses.map((course) => course.teacherId.toString())),
    ].map((id) => id);
    const teachers = await this.teachers
      .find({
        _id: { $in: teacherIds },
        isActive: true,
      })
      .select('name currency')
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const teacherById = new Map(
      teachers.map((teacher) => [teacher._id.toString(), teacher]),
    );
    return enrollments.flatMap((enrollment) => {
      const course = courseById.get(enrollment.courseId.toString());
      if (!course) return [];
      return [
        {
          enrollmentId: enrollment._id,
          enrolledAt: enrollment.enrolledAt,
          feePerClassCents: enrollment.feePerClassCents,
          course: {
            id: course._id,
            title: course.title,
            description: course.description,
            classCount: course.classCount,
            teacher: teacherById.get(course.teacherId.toString()) ?? null,
          },
        },
      ];
    });
  }

  async getTeacherCourseCurriculum(
    user: AuthenticatedUser,
    courseIdValue: string,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    const course = await this.requireTeacherCourse(teacherId, courseId);
    return this.buildCourseCurriculum(course);
  }

  async getParentCourseCurriculum(
    user: AuthenticatedUser,
    childIdValue: string,
    courseIdValue: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const courseId = this.objectId(courseIdValue, 'courseId');
    const { course } = await this.requireParentEnrollment(
      parentId,
      childId,
      courseId,
    );
    return this.buildCourseCurriculum(course);
  }

  private async buildCourseCurriculum(course: {
    _id: Id;
    title: string;
    description: string;
    classCount?: number;
  }) {
    const modules = await this.modules
      .find({ courseId: course._id })
      .select('_id title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const lessons = modules.length
      ? await this.lessons
          .find({ moduleId: { $in: modules.map((module) => module._id) } })
          .select(
            '_id moduleId title objectives homeworkInstruction expectedResult expectedImageKey expectedImageContentType expectedImageName starterCode codingLanguage position',
          )
          .sort({ position: 1 })
          .lean()
          .exec()
      : [];
    const resources = lessons.length
      ? await this.resources
          .find({ lessonId: { $in: lessons.map((lesson) => lesson._id) } })
          .select(
            '_id lessonId title type url storageKey contentType originalName createdAt',
          )
          .sort({ createdAt: -1 })
          .lean()
          .exec()
      : [];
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
    const resourcesByLesson = new Map<string, typeof displayResources>();
    for (const resource of displayResources) {
      const key = resource.lessonId.toString();
      const items = resourcesByLesson.get(key) ?? [];
      items.push(resource);
      resourcesByLesson.set(key, items);
    }
    const displayLessons = await Promise.all(
      lessons.map(async (lesson) => ({
        ...lesson,
        expectedImageUrl:
          lesson.expectedImageKey && lesson.expectedImageContentType
            ? await this.storage.createDownloadUrl(
                lesson.expectedImageKey,
                lesson.expectedImageContentType,
                lesson.expectedImageName,
              )
            : undefined,
      })),
    );
    const lessonsByModule = new Map<string, typeof displayLessons>();
    for (const lesson of displayLessons) {
      const key = lesson.moduleId.toString();
      const items = lessonsByModule.get(key) ?? [];
      items.push(lesson);
      lessonsByModule.set(key, items);
    }
    return {
      course: {
        id: course._id,
        title: course.title,
        description: course.description,
        classCount: course.classCount,
      },
      modules: modules.map((module) => ({
        ...module,
        lessons: (lessonsByModule.get(module._id.toString()) ?? []).map(
          (lesson) => ({
            ...lesson,
            resources: resourcesByLesson.get(lesson._id.toString()) ?? [],
          }),
        ),
      })),
    };
  }

  async createModule(
    user: AuthenticatedUser,
    courseIdValue: string,
    input: CreateModuleDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    try {
      return await this.modules.create({ ...input, courseId });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A module already uses that position');
      }
      throw error;
    }
  }

  async createLesson(
    user: AuthenticatedUser,
    moduleIdValue: string,
    input: CreateLessonDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.modules.findById(moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    try {
      return await this.lessons.create({ ...input, moduleId });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A lesson already uses that position');
      }
      throw error;
    }
  }

  async updateLesson(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: UpdateLessonDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    const updated = await this.lessons
      .findOneAndUpdate(
        { _id: lessonId, moduleId: lesson.moduleId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Lesson not found');
    return updated;
  }

  async createResource(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: CreateResourceDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    return this.resources.create({ ...input, lessonId });
  }

  async uploadLessonAsset(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: UploadLessonAssetDto,
    file: LessonAssetFile,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);

    const details = validateLessonAsset(file, input.kind);
    const key = createLessonAssetKey(
      teacherId.toString(),
      lessonId.toString(),
      input.kind,
      details.originalName,
    );
    await this.storage.putObject(key, file, details.contentType);
    try {
      if (input.kind === 'slides') {
        if (!details.resourceType) {
          throw new BadRequestException('Could not determine slide file type');
        }
        const url = await this.storage.createDownloadUrl(
          key,
          details.contentType,
          details.originalName,
        );
        const objectUrl = this.storage.createObjectUrl(key);
        const resource = await this.resources.create({
          lessonId,
          title: input.title || details.originalName,
          type: details.resourceType,
          url: objectUrl,
          storageKey: key,
          contentType: details.contentType,
          originalName: details.originalName,
        });
        return {
          id: resource._id,
          lessonId: resource.lessonId,
          title: resource.title,
          type: resource.type,
          url,
          createdAt: resource.createdAt,
          updatedAt: resource.updatedAt,
        };
      }

      const url = await this.storage.createDownloadUrl(
        key,
        details.contentType,
        details.originalName,
      );
      const objectUrl = this.storage.createObjectUrl(key);
      const updatedLesson = await this.lessons
        .findOneAndUpdate(
          { _id: lessonId, moduleId: lesson.moduleId },
          {
            $set: {
              expectedImageKey: key,
              expectedImageUrl: objectUrl,
              expectedImageContentType: details.contentType,
              expectedImageName: details.originalName,
            },
          },
          { new: true, runValidators: true },
        )
        .lean()
        .exec();
      if (!updatedLesson) throw new NotFoundException('Lesson not found');
      if (lesson.expectedImageKey) {
        try {
          await this.storage.deleteObject(lesson.expectedImageKey);
        } catch (cleanupError) {
          console.error(
            'Unable to remove the replaced lesson image from object storage',
            cleanupError,
          );
        }
      }
      return { ...updatedLesson, expectedImageUrl: url };
    } catch (error) {
      try {
        await this.storage.deleteObject(key);
      } catch (cleanupError) {
        console.error(
          'Unable to remove an unlinked lesson asset',
          cleanupError,
        );
      }
      throw error;
    }
  }

  private async requireTeacherModule(teacherId: Id, moduleId: Id) {
    const module = await this.modules.findById(moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    return module;
  }

  async updateModule(
    user: AuthenticatedUser,
    moduleIdValue: string,
    input: UpdateModuleDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.requireTeacherModule(teacherId, moduleId);
    try {
      const updated = await this.modules
        .findOneAndUpdate(
          { _id: moduleId, courseId: module.courseId },
          { $set: input },
          { new: true, runValidators: true },
        )
        .lean()
        .exec();
      if (!updated) throw new NotFoundException('Module not found');
      return updated;
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A module already uses that position');
      }
      throw error;
    }
  }

  /**
   * Deletes a module with its lessons and their resources. Refused while any of
   * those lessons is still used by an active assignment or quiz, or by a class
   * that has not happened yet, so learners never lose work they can see.
   */
  async deleteModule(user: AuthenticatedUser, moduleIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.requireTeacherModule(teacherId, moduleId);
    const storageKeys = await this.inTransaction(async (session) => {
      const lessons = await this.lessons
        .find({ moduleId })
        .select('_id expectedImageKey')
        .session(session)
        .lean()
        .exec();
      const lessonIds = lessons.map((lesson) => lesson._id);
      const resources = lessonIds.length
        ? await this.resources
            .find({ lessonId: { $in: lessonIds } })
            .select('storageKey')
            .session(session)
            .lean()
            .exec()
        : [];
      if (lessonIds.length) {
        const [assignments, quizzes, upcomingClasses] = await Promise.all([
          this.assignments
            .countDocuments({ lessonId: { $in: lessonIds }, isActive: true })
            .session(session),
          this.quizzes
            .countDocuments({ lessonId: { $in: lessonIds }, isActive: true })
            .session(session),
          this.classSessions
            .countDocuments({
              lessonId: { $in: lessonIds },
              status: ClassSessionStatus.SCHEDULED,
            })
            .session(session),
        ]);
        if (assignments + quizzes + upcomingClasses > 0) {
          throw new ConflictException(
            'This module has classes that are still used by assignments, quizzes or scheduled sessions. Delete or move those first.',
          );
        }
        await this.resources.deleteMany(
          { lessonId: { $in: lessonIds } },
          { session },
        );
        await this.lessons.deleteMany({ moduleId }, { session });
      }
      await this.modules.deleteOne(
        { _id: moduleId, courseId: module.courseId },
        { session },
      );
      return [
        ...resources.map((resource) => resource.storageKey),
        ...lessons.map((lesson) => lesson.expectedImageKey),
      ].filter((key): key is string => Boolean(key));
    });
    // Stored files go only after the delete has committed. A file that fails to
    // delete is left behind rather than failing a delete that already happened.
    await Promise.allSettled(
      storageKeys.map((key) => this.storage.deleteObject(key)),
    );
    return { success: true };
  }
}
