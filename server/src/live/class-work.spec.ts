import {
  AssignmentModel,
  CourseEnrollmentModel,
  QuizModel,
} from '../db/models';
import {
  assignPreparedWork,
  parseDueAt,
  parseWorkKind,
  removePreparedWork,
} from './class-work';

const TEMPLATE_ID = '11111111-1111-4111-8111-111111111111';

function leanResult<T>(value: T) {
  return { lean: () => ({ exec: () => Promise.resolve(value) }) };
}

const base = {
  teacherId: 't1',
  courseId: 'course-1',
  childId: 'c1',
  classSessionId: 'class-1',
  templateId: TEMPLATE_ID,
};

describe('class work', () => {
  afterEach(() => jest.restoreAllMocks());

  it('reads the kind and due date safely', () => {
    expect(parseWorkKind('HOMEWORK')).toBe('HOMEWORK');
    expect(() => parseWorkKind('QUIZ')).toThrow('kind must be');
    const now = new Date('2026-12-12T10:00:00Z');
    expect(parseDueAt(undefined, now)).toBeUndefined();
    expect(parseDueAt('2026-12-19T18:00:00Z', now)?.toISOString()).toBe(
      '2026-12-19T18:00:00.000Z',
    );
    expect(() => parseDueAt('2026-12-01T00:00:00Z', now)).toThrow('passed');
    expect(() => parseDueAt('not a date', now)).toThrow('must be a date');
  });

  it('refuses when the student is no longer enrolled', async () => {
    jest.spyOn(CourseEnrollmentModel, 'exists').mockResolvedValue(null);
    await expect(
      assignPreparedWork({ ...base, kind: 'HOMEWORK' }),
    ).rejects.toThrow('no longer enrolled');
  });

  it('copies prepared homework to the child only, once', async () => {
    jest
      .spyOn(CourseEnrollmentModel, 'exists')
      .mockResolvedValue({ _id: 'e1' });
    const findOne = jest.spyOn(AssignmentModel, 'findOne').mockReturnValue(
      leanResult({
        _id: TEMPLATE_ID,
        lessonId: 'lesson-1',
        title: 'Loops practice',
        instructions: 'Print 1 to 10',
        maxScore: 20,
      }) as never,
    );
    const exists = jest
      .spyOn(AssignmentModel, 'exists')
      .mockResolvedValueOnce(null);
    const create = jest
      .spyOn(AssignmentModel, 'create')
      .mockImplementation(
        (doc: unknown) =>
          Promise.resolve({ _id: 'copy-1', ...(doc as object) }) as never,
      );
    const dueAt = new Date('2026-12-19T18:00:00Z');
    const result = await assignPreparedWork({
      ...base,
      kind: 'HOMEWORK',
      dueAt,
    });

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: TEMPLATE_ID,
        teacherId: 't1',
        courseId: 'course-1',
        isTemplate: true,
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        targetChildIds: ['c1'],
        isTargeted: true,
        isTemplate: false,
        sourceTemplateId: TEMPLATE_ID,
        classSessionId: 'class-1',
        title: 'Loops practice',
        maxScore: 20,
        dueAt,
      }),
    );
    expect(result).toEqual({
      kind: 'HOMEWORK',
      id: 'copy-1',
      title: 'Loops practice',
      dueAt,
    });

    exists.mockResolvedValueOnce({ _id: 'copy-1' });
    await expect(
      assignPreparedWork({ ...base, kind: 'HOMEWORK' }),
    ).rejects.toThrow('already assigned');
  });

  it('copies a prepared assessment with its questions', async () => {
    jest
      .spyOn(CourseEnrollmentModel, 'exists')
      .mockResolvedValue({ _id: 'e1' });
    jest.spyOn(QuizModel, 'findOne').mockReturnValue(
      leanResult({
        _id: TEMPLATE_ID,
        lessonId: 'lesson-1',
        title: 'Loops quiz',
        questions: [
          {
            _id: 'q1',
            prompt: 'What repeats code?',
            choices: ['if', 'for'],
            correctChoice: 1,
            points: 2,
          },
        ],
      }) as never,
    );
    jest.spyOn(QuizModel, 'exists').mockResolvedValue(null);
    const create = jest
      .spyOn(QuizModel, 'create')
      .mockImplementation(
        (doc: unknown) =>
          Promise.resolve({ _id: 'quiz-copy', ...(doc as object) }) as never,
      );
    await assignPreparedWork({ ...base, kind: 'ASSESSMENT' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        targetChildIds: ['c1'],
        isTargeted: true,
        questions: [
          {
            prompt: 'What repeats code?',
            choices: ['if', 'for'],
            correctChoice: 1,
            points: 2,
          },
        ],
      }),
    );
  });

  it('only removes the teacher’s own prepared items', async () => {
    const updateOne = jest.spyOn(QuizModel, 'updateOne').mockReturnValue({
      exec: () => Promise.resolve({ matchedCount: 0 }),
    } as never);
    await expect(
      removePreparedWork('t1', 'ASSESSMENT', TEMPLATE_ID),
    ).rejects.toThrow('Assessment not found');
    expect(updateOne).toHaveBeenCalledWith(
      { _id: TEMPLATE_ID, teacherId: 't1', isTemplate: true, isActive: true },
      { $set: { isActive: false } },
    );
  });
});
