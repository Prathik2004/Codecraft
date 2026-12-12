import { AttendanceStatus } from '../workspace/schemas/class-session.schema';
import { suggestAttendance } from './live-attendance';
import {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';

const start = new Date('2026-12-12T10:00:00Z');
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
const student = (type: LiveEventType, minutes: number) => ({
  role: LiveParticipantRole.STUDENT,
  type,
  at: at(minutes),
});

describe('suggestAttendance', () => {
  it('marks a student who never joined as absent, even if the teacher did', () => {
    expect(
      suggestAttendance(
        [
          {
            role: LiveParticipantRole.TEACHER,
            type: LiveEventType.JOINED,
            at: at(0),
          },
        ],
        start,
        at(60),
      ),
    ).toEqual({
      attendance: AttendanceStatus.ABSENT,
      firstJoinedAt: null,
      minutesInClass: 0,
    });
  });

  it('marks an on-time student present and adds up their time across reconnects', () => {
    const result = suggestAttendance(
      [
        student(LiveEventType.JOINED, -2),
        student(LiveEventType.LEFT, 20),
        student(LiveEventType.JOINED, 25),
        student(LiveEventType.LEFT, 60),
      ],
      start,
      at(70),
    );
    expect(result.attendance).toBe(AttendanceStatus.PRESENT);
    expect(result.firstJoinedAt).toEqual(at(-2));
    expect(result.minutesInClass).toBe(57);
  });

  it('marks a student late after ten minutes and counts time still in the room', () => {
    const result = suggestAttendance(
      [student(LiveEventType.JOINED, 11)],
      start,
      at(41),
    );
    expect(result.attendance).toBe(AttendanceStatus.LATE);
    expect(result.minutesInClass).toBe(30);
  });

  it('does not double count overlapping tabs', () => {
    const result = suggestAttendance(
      [
        student(LiveEventType.JOINED, 0),
        student(LiveEventType.JOINED, 5),
        student(LiveEventType.LEFT, 10),
        student(LiveEventType.LEFT, 30),
      ],
      start,
      at(60),
    );
    expect(result.minutesInClass).toBe(30);
  });

  it('ignores tab switches when adding up time in class', () => {
    const result = suggestAttendance(
      [
        student(LiveEventType.JOINED, 0),
        student(LiveEventType.FOCUS_LOST, 10),
        student(LiveEventType.FOCUS_BACK, 12),
        student(LiveEventType.LEFT, 40),
      ],
      start,
      at(60),
    );
    expect(result.minutesInClass).toBe(40);
  });
});
