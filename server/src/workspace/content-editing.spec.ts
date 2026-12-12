import { Connection } from 'mongoose';
import { newId } from '../common/uuid';
import { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import {
  AnnouncementModel,
  AssignmentModel,
  AssignmentSubmissionModel,
  ClassSessionModel,
  CourseModel,
  CourseModuleModel,
  LessonModel,
  LessonResourceModel,
  QuizAttemptModel,
  QuizModel,
} from '../db/models';
import { S3Storage } from '../storage/s3-storage';
import { UserRole } from '../users/schemas/user.schema';
import { WorkspaceService } from './workspace.service';

function resultQuery<T>(result: T) {
  const query = {
    select: jest.fn(),
    session: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  query.select.mockReturnValue(query);
  query.session.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
}

function countQuery(count: number) {
  const query = {
    session: jest.fn(),
    then: (resolve: (value: number) => unknown) => resolve(count),
  };
  query.session.mockReturnValue(query);
  return query;
}

describe('WorkspaceService teacher content editing', () => {
  const teacherId = newId();
  const teacher: AuthenticatedUser = {
    id: teacherId,
    email: 'teacher@example.com',
    name: 'Teacher',
    role: UserRole.TEACHER,
    mustChangePassword: false,
  };
  const session = {
    withTransaction: async (work: () => Promise<void>) => work(),
    endSession: jest.fn().mockResolvedValue(undefined),
  };
  const connection = {
    startSession: jest.fn().mockResolvedValue(session),
  } as unknown as Connection;
  const service = new WorkspaceService(connection);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('refuses to edit a module in a course the teacher does not own', async () => {
    const courseId = newId();
    jest
      .spyOn(CourseModuleModel, 'findById')
      .mockReturnValue(resultQuery({ _id: newId(), courseId }) as never);
    const courseFind = jest
      .spyOn(CourseModel, 'findOne')
      .mockReturnValue(resultQuery(null) as never);
    const update = jest.spyOn(CourseModuleModel, 'findOneAndUpdate');

    await expect(
      service.updateModule(teacher, newId(), { title: 'New title' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(courseFind).toHaveBeenCalledWith({ _id: courseId, teacherId });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses to delete a module whose classes are still used', async () => {
    const courseId = newId();
    const lessonId = newId();
    jest
      .spyOn(CourseModuleModel, 'findById')
      .mockReturnValue(resultQuery({ _id: newId(), courseId }) as never);
    jest
      .spyOn(CourseModel, 'findOne')
      .mockReturnValue(resultQuery({ _id: courseId, teacherId }) as never);
    jest
      .spyOn(LessonModel, 'find')
      .mockReturnValue(resultQuery([{ _id: lessonId }]) as never);
    jest
      .spyOn(LessonResourceModel, 'find')
      .mockReturnValue(resultQuery([]) as never);
    jest
      .spyOn(AssignmentModel, 'countDocuments')
      .mockReturnValue(countQuery(1) as never);
    jest
      .spyOn(QuizModel, 'countDocuments')
      .mockReturnValue(countQuery(0) as never);
    jest
      .spyOn(ClassSessionModel, 'countDocuments')
      .mockReturnValue(countQuery(0) as never);
    const deleteLessons = jest.spyOn(LessonModel, 'deleteMany');
    const deleteModule = jest.spyOn(CourseModuleModel, 'deleteOne');
    const deleteFile = jest.spyOn(S3Storage.prototype, 'deleteObject');

    await expect(service.deleteModule(teacher, newId())).rejects.toMatchObject({
      status: 409,
    });
    expect(deleteLessons).not.toHaveBeenCalled();
    expect(deleteModule).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('only deletes assignments owned by the teacher', async () => {
    const assignmentId = newId();
    const update = jest
      .spyOn(AssignmentModel, 'updateOne')
      .mockResolvedValue({ matchedCount: 0 } as never);

    await expect(
      service.deleteAssignment(teacher, assignmentId),
    ).rejects.toMatchObject({ status: 404 });
    expect(update).toHaveBeenCalledWith(
      { _id: assignmentId, teacherId, isActive: true },
      { $set: { isActive: false } },
    );
  });

  it('refuses a max score below a score already given', async () => {
    jest
      .spyOn(AssignmentModel, 'findOne')
      .mockReturnValue(resultQuery({ _id: newId() }) as never);
    jest
      .spyOn(AssignmentSubmissionModel, 'countDocuments')
      .mockResolvedValue(1);
    const update = jest.spyOn(AssignmentModel, 'findOneAndUpdate');

    await expect(
      service.updateAssignment(teacher, newId(), { maxScore: 10 }),
    ).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses to change quiz questions once learners have answered', async () => {
    jest
      .spyOn(QuizModel, 'findOne')
      .mockReturnValue(resultQuery({ _id: newId() }) as never);
    jest.spyOn(QuizAttemptModel, 'countDocuments').mockResolvedValue(2);
    const update = jest.spyOn(QuizModel, 'findOneAndUpdate');

    await expect(
      service.updateQuiz(teacher, newId(), {
        questions: [{ prompt: 'Q', choices: ['a', 'b'], correctChoice: 0 }],
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(update).not.toHaveBeenCalled();
  });

  it('only deletes announcements owned by the teacher', async () => {
    const announcementId = newId();
    const remove = jest
      .spyOn(AnnouncementModel, 'deleteOne')
      .mockResolvedValue({ deletedCount: 0 } as never);

    await expect(
      service.deleteAnnouncement(teacher, announcementId),
    ).rejects.toMatchObject({ status: 404 });
    expect(remove).toHaveBeenCalledWith({ _id: announcementId, teacherId });
  });
});
