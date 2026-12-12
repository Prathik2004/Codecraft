import { AttendanceStatus } from '../workspace/schemas/class-session.schema';
import {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';

/** A student who joins more than this many minutes after the start is marked late. */
export const LATE_AFTER_MINUTES = 10;

export interface AttendanceEvent {
  role: LiveParticipantRole;
  type: LiveEventType;
  at: Date;
}

export interface AttendanceSuggestion {
  attendance: AttendanceStatus;
  firstJoinedAt: Date | null;
  minutesInClass: number;
}

/**
 * Suggests the student's attendance from the room's join and leave events. The teacher still
 * confirms it, so a dropped connection or a class run outside the app never decides on its own.
 */
export function suggestAttendance(
  events: AttendanceEvent[],
  scheduledAt: Date,
  now: Date = new Date(),
): AttendanceSuggestion {
  const studentEvents = events
    .filter((event) => event.role === LiveParticipantRole.STUDENT)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  let firstJoinedAt: Date | null = null;
  let openSince: Date | null = null;
  let openCount = 0;
  let milliseconds = 0;
  for (const event of studentEvents) {
    if (event.type === LiveEventType.JOINED) {
      firstJoinedAt ??= event.at;
      if (openCount === 0) openSince = event.at;
      openCount += 1;
    } else if (event.type === LiveEventType.LEFT && openCount > 0) {
      openCount -= 1;
      if (openCount === 0 && openSince) {
        milliseconds += event.at.getTime() - openSince.getTime();
        openSince = null;
      }
    }
  }
  if (openSince)
    milliseconds += Math.max(0, now.getTime() - openSince.getTime());

  if (!firstJoinedAt) {
    return {
      attendance: AttendanceStatus.ABSENT,
      firstJoinedAt: null,
      minutesInClass: 0,
    };
  }
  const lateAfter = scheduledAt.getTime() + LATE_AFTER_MINUTES * 60_000;
  return {
    attendance:
      firstJoinedAt.getTime() > lateAfter
        ? AttendanceStatus.LATE
        : AttendanceStatus.PRESENT,
    firstJoinedAt,
    minutesInClass: Math.round(milliseconds / 60_000),
  };
}
