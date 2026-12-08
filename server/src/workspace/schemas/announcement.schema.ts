import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface Announcement {
  _id: string;
  teacherId: string;
  courseId?: string;
  targetChildIds: string[];
  isTargeted: boolean;
  title: string;
  message: string;
  isPublished: boolean;
  publishedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type AnnouncementDocument = HydratedDocument<Announcement>;

export const AnnouncementSchema = new Schema<Announcement>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    courseId: { type: String, ref: 'Course' },
    targetChildIds: {
      type: [{ type: String, ref: 'Child' }],
      default: [],
    },
    isTargeted: { type: Boolean, default: false },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 8_000 },
    isPublished: { type: Boolean, default: true },
    publishedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
AnnouncementSchema.index({ teacherId: 1, isPublished: 1, publishedAt: -1 });
AnnouncementSchema.index({ courseId: 1, isPublished: 1, publishedAt: -1 });
AnnouncementSchema.index({
  teacherId: 1,
  isPublished: 1,
  isTargeted: 1,
  targetChildIds: 1,
});
AnnouncementSchema.plugin(auditPlugin);
