import { HydratedDocument, Schema } from 'mongoose';

export const MAX_AGENDA_ITEMS = 20;
export const MAX_AGENDA_TEXT = 200;
export const MAX_NOTES_LENGTH = 10_000;
export const MAX_CODE_LENGTH = 100_000;

export interface AgendaItem {
  id: string;
  text: string;
  done: boolean;
}

/**
 * Everything a live class leaves behind besides chat and join events: the teacher's notes for the
 * parent, the agenda, the code written together, and when the parent was told the child joined.
 */
export interface LiveClassRecord {
  _id: string;
  classSessionId: string;
  notes?: string;
  agenda: AgendaItem[];
  finalCode?: string;
  codeLanguage?: string;
  childJoinedNotifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type LiveClassRecordDocument = HydratedDocument<LiveClassRecord>;

export const LiveClassRecordSchema = new Schema<LiveClassRecord>(
  {
    classSessionId: {
      type: String,
      ref: 'ClassSession',
      required: true,
      unique: true,
    },
    notes: { type: String, trim: true, maxlength: MAX_NOTES_LENGTH },
    agenda: {
      type: [
        {
          _id: false,
          id: { type: String, required: true, maxlength: 64 },
          text: {
            type: String,
            required: true,
            trim: true,
            maxlength: MAX_AGENDA_TEXT,
          },
          done: { type: Boolean, default: false },
        },
      ],
      default: [],
    },
    finalCode: { type: String, maxlength: MAX_CODE_LENGTH },
    codeLanguage: { type: String, trim: true, maxlength: 20 },
    childJoinedNotifiedAt: { type: Date },
  },
  { timestamps: true },
);
