import {
  ChildModel,
  ClassSessionModel,
  LiveChatMessageModel,
  LiveClassRecordModel,
  LiveSessionEventModel,
  LiveTranscriptLineModel,
  TeacherModel,
  UserModel,
} from '../db/models';
import { EmailService } from '../email/email.service';
import type { AgendaItem } from './schemas/live-class-record.schema';
import type {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';

const CHAT_HISTORY_LIMIT = 200;

export interface ChatMessage {
  id: string;
  userId: string;
  senderName: string;
  role: LiveParticipantRole;
  text: string;
  sentAt: string;
}

export interface RoomRecord {
  notes: string;
  agenda: AgendaItem[];
  finalCode?: string;
  codeLanguage?: string;
}

/** Everything the live gateway saves. Kept behind one interface so tests can swap in fakes. */
export interface LiveStore {
  recordEvent: (event: {
    classSessionId: string;
    userId: string;
    role: LiveParticipantRole;
    type: LiveEventType;
    at: Date;
  }) => Promise<void>;
  saveChat: (message: {
    classSessionId: string;
    userId: string;
    senderName: string;
    role: LiveParticipantRole;
    text: string;
  }) => Promise<ChatMessage>;
  chatHistory: (classSessionId: string) => Promise<ChatMessage[]>;
  loadRecord: (classSessionId: string) => Promise<RoomRecord>;
  saveAgenda: (classSessionId: string, agenda: AgendaItem[]) => Promise<void>;
  saveNotes: (classSessionId: string, notes: string) => Promise<void>;
  saveCode: (
    classSessionId: string,
    code: string,
    language: string | undefined,
  ) => Promise<void>;
  saveTranscriptLine: (line: {
    classSessionId: string;
    userId: string;
    speakerName: string;
    role: LiveParticipantRole;
    text: string;
    at: Date;
  }) => Promise<void>;
  /** Emails the parent the first time their child joins a class. Never throws. */
  notifyChildJoined: (
    classSessionId: string,
    parentUserId: string,
  ) => Promise<void>;
}

function toChatMessage(message: {
  _id: unknown;
  userId: string;
  senderName: string;
  role: LiveParticipantRole;
  text: string;
  createdAt: Date;
}): ChatMessage {
  return {
    id: String(message._id),
    userId: message.userId,
    senderName: message.senderName,
    role: message.role,
    text: message.text,
    sentAt: message.createdAt.toISOString(),
  };
}

const upsert = { upsert: true, setDefaultsOnInsert: true, runValidators: true };

export function createMongoLiveStore(
  email: Pick<EmailService, 'sendChildJoinedClassEmail'> = new EmailService(),
): LiveStore {
  return {
    recordEvent: async (event) => {
      await LiveSessionEventModel.create(event);
    },
    saveChat: async (message) =>
      toChatMessage(await LiveChatMessageModel.create(message)),
    chatHistory: async (classSessionId) => {
      const messages = await LiveChatMessageModel.find({ classSessionId })
        .sort({ createdAt: -1 })
        .limit(CHAT_HISTORY_LIMIT)
        .lean()
        .exec();
      return messages.reverse().map(toChatMessage);
    },
    loadRecord: async (classSessionId) => {
      const record = await LiveClassRecordModel.findOne({ classSessionId })
        .select('notes agenda finalCode codeLanguage')
        .lean()
        .exec();
      return {
        notes: record?.notes ?? '',
        agenda: record?.agenda ?? [],
        finalCode: record?.finalCode,
        codeLanguage: record?.codeLanguage,
      };
    },
    saveAgenda: async (classSessionId, agenda) => {
      await LiveClassRecordModel.findOneAndUpdate(
        { classSessionId },
        { $set: { agenda } },
        upsert,
      ).exec();
    },
    saveNotes: async (classSessionId, notes) => {
      await LiveClassRecordModel.findOneAndUpdate(
        { classSessionId },
        { $set: { notes } },
        upsert,
      ).exec();
    },
    saveCode: async (classSessionId, code, language) => {
      await LiveClassRecordModel.findOneAndUpdate(
        { classSessionId },
        { $set: { finalCode: code, codeLanguage: language } },
        upsert,
      ).exec();
    },
    saveTranscriptLine: async (line) => {
      await LiveTranscriptLineModel.create(line);
    },
    notifyChildJoined: async (classSessionId, parentUserId) => {
      try {
        // Claim the notification first, so two joins at once still send one email.
        const claimed = await LiveClassRecordModel.findOneAndUpdate(
          { classSessionId, childJoinedNotifiedAt: { $exists: false } },
          { $set: { childJoinedNotifiedAt: new Date() } },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
          .lean()
          .exec()
          .catch((error: unknown) => {
            // A duplicate key means another join already created and claimed the record.
            if ((error as { code?: number }).code === 11000) return null;
            throw error;
          });
        if (!claimed) return;
        const session = await ClassSessionModel.findById(classSessionId)
          .select('teacherId childId title courseId')
          .populate<{ courseId: { title?: string } | null }>(
            'courseId',
            'title',
          )
          .lean()
          .exec();
        if (!session) return;
        const [parent, child, teacher] = await Promise.all([
          UserModel.findById(parentUserId).select('name email').lean().exec(),
          ChildModel.findById(session.childId)
            .select('firstName')
            .lean()
            .exec(),
          TeacherModel.findById(session.teacherId)
            .select('name email timeZone')
            .lean()
            .exec(),
        ]);
        if (!parent?.email || !child) return;
        const timeZone = teacher?.timeZone || 'UTC';
        await email.sendChildJoinedClassEmail({
          ...(teacher
            ? {
                sender: {
                  teacherId: teacher._id,
                  name: teacher.name,
                  email: teacher.email,
                },
              }
            : {}),
          recipientEmail: parent.email,
          recipientName: parent.name,
          learnerName: child.firstName,
          teacherName: teacher?.name ?? 'their teacher',
          classTitle: session.title || session.courseId?.title || 'their class',
          classId: classSessionId,
          joinedAtText: new Intl.DateTimeFormat('en', {
            hour: 'numeric',
            minute: '2-digit',
            timeZone,
            timeZoneName: 'short',
          }).format(new Date()),
        });
      } catch (error) {
        console.warn('Could not send the "child joined class" email', error);
      }
    },
  };
}
