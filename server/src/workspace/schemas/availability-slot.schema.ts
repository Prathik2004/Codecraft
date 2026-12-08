import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface AvailabilitySlot {
  _id: string;
  teacherId: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  timeZone: string;
  startDate?: Date;
  endDate?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type AvailabilitySlotDocument = HydratedDocument<AvailabilitySlot>;

export const AvailabilitySlotSchema = new Schema<AvailabilitySlot>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    dayOfWeek: { type: Number, required: true, min: 0, max: 6 },
    startMinute: { type: Number, required: true, min: 0, max: 1_380 },
    endMinute: { type: Number, required: true, min: 60, max: 1_440 },
    timeZone: { type: String, required: true, trim: true },
    startDate: { type: Date },
    endDate: { type: Date },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
AvailabilitySlotSchema.index({
  teacherId: 1,
  isActive: 1,
  dayOfWeek: 1,
  startMinute: 1,
});
AvailabilitySlotSchema.plugin(auditPlugin);
