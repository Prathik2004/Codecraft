import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsIn,
  IsUUID,
  IsOptional,
  IsString,
  IsUrl,
  ArrayUnique,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { SUPPORTED_CURRENCIES } from '../../common/currencies';
import {
  AttendanceStatus,
  ClassSessionStatus,
} from '../schemas/class-session.schema';
import { ClassPaymentStatus } from '../schemas/class-payment.schema';
import { InvoiceStatus } from '../schemas/invoice.schema';
import { LessonResourceType } from '../../curriculum/schemas/lesson-resource.schema';

const trimmedString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizedEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CreateStudentDto {
  @Transform(normalizedEmail)
  @IsEmail()
  @MaxLength(254)
  parentEmail!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  parentName!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  childFirstName!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  childLastName!: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(32)
  phone?: string;
}

export class CreateChildDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  firstName!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  lastName!: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;
}

export class UpdateChildDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  firstName?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  lastName?: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;
}

export class LinkTeacherDto {
  @Transform(normalizedEmail)
  @IsEmail()
  @MaxLength(254)
  teacherEmail!: string;
}

export class CreateCourseDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @Transform(trimmedString)
  @IsString()
  @MaxLength(4_000)
  description!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  classCount?: number;
}

export class UpdateCourseDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(4_000)
  description?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  classCount?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateModuleDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  position!: number;
}

export class CreateLessonDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((item: unknown) => trimmedString({ value: item }))
      : value,
  )
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  objectives?: string[];

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(8_000)
  homeworkInstruction?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(8_000)
  expectedResult?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(20_000)
  starterCode?: string;

  @IsOptional()
  @IsIn(['javascript', 'html-css', 'python'])
  codingLanguage?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  position!: number;
}

export class UpdateLessonDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  objectives?: string[];

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(8_000)
  homeworkInstruction?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(8_000)
  expectedResult?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(20_000)
  starterCode?: string;

  @IsOptional()
  @IsIn(['javascript', 'html-css', 'python'])
  codingLanguage?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  position?: number;
}

export class CreateResourceDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsEnum(LessonResourceType)
  type!: LessonResourceType;

  @Transform(trimmedString)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2_000)
  url!: string;
}

export class UploadLessonAssetDto {
  @IsIn(['slides', 'expected-image'])
  kind!: 'slides' | 'expected-image';

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MaxLength(160)
  title?: string;
}

export class EnrollChildDto {
  @IsUUID('all')
  courseId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  feePerClassCents!: number;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  weekdays!: number[];

  @IsDateString()
  firstClassDate!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_380)
  startMinute!: number;

  @IsOptional()
  @Transform(trimmedString)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/([\w-]+\.)*(zoom\.us|zoom\.com|meet\.google\.com)\//, {
    message: 'meetingUrl must be a Google Meet or Zoom HTTPS link',
  })
  @MaxLength(2_000)
  meetingUrl?: string;
}

export class UpdateTeacherProfileDto {
  @Transform(trimmedString)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/([\w-]+\.)*(zoom\.us|zoom\.com|meet\.google\.com)\//, {
    message: 'meetingUrl must be a Google Meet or Zoom HTTPS link',
  })
  @MaxLength(2_000)
  meetingUrl!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  timeZone!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn([...SUPPORTED_CURRENCIES])
  currency?: string;
}

export class CreateAvailabilityDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  dayOfWeeks?: number[];

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_380)
  startMinute!: number;

  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(1_440)
  endMinute!: number;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  timeZone!: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}

export class CreateClassDto {
  @IsUUID('all')
  childId!: string;

  @IsUUID('all')
  courseId!: string;

  @IsOptional()
  @IsUUID('all')
  lessonId?: string;

  @IsDateString()
  scheduledAt!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(240)
  durationMinutes?: number;

  @IsOptional()
  @Transform(trimmedString)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/([\w-]+\.)*(zoom\.us|zoom\.com|meet\.google\.com)\//, {
    message: 'meetingUrl must be a Google Meet or Zoom HTTPS link',
  })
  @MaxLength(2_000)
  meetingUrl?: string;
}

export class BookClassDto {
  @IsUUID('all')
  childId!: string;

  @IsUUID('all')
  courseId!: string;

  @IsDateString()
  scheduledAt!: string;
}

export class UpdateClassDto {
  @IsOptional()
  @IsEnum(ClassSessionStatus)
  status?: ClassSessionStatus;

  @IsOptional()
  @IsEnum(AttendanceStatus)
  attendance?: AttendanceStatus;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/([\w-]+\.)*(zoom\.us|zoom\.com|meet\.google\.com)\//, {
    message: 'meetingUrl must be a Google Meet or Zoom HTTPS link',
  })
  @MaxLength(2_000)
  meetingUrl?: string;
}

export class CreateAssignmentDto {
  @IsUUID('all')
  courseId!: string;

  @IsOptional()
  @IsUUID('all')
  lessonId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  targetChildIds?: string[];

  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(8_000)
  instructions!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  maxScore?: number;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  /** Prepare it for a class (lesson) and assign it later, from the live class room. */
  @IsOptional()
  @IsBoolean()
  isTemplate?: boolean;
}

export class SubmitAssignmentDto {
  @IsUUID('all')
  childId!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(20_000)
  answer!: string;
}

export class EvaluateSubmissionDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  score!: number;

  @Transform(trimmedString)
  @IsString()
  @MaxLength(8_000)
  feedback!: string;
}

export class QuizQuestionDto {
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  prompt!: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  choices!: string[];

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(7)
  correctChoice!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000)
  points?: number;
}

export class CreateQuizDto {
  @IsUUID('all')
  courseId!: string;

  @IsOptional()
  @IsUUID('all')
  lessonId?: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuizQuestionDto)
  questions!: QuizQuestionDto[];

  /** Prepare it for a class (lesson) and assign it later, from the live class room. */
  @IsOptional()
  @IsBoolean()
  isTemplate?: boolean;
}

export class SubmitQuizDto {
  @IsUUID('all')
  childId!: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuizAnswerDto)
  answers!: QuizAnswerDto[];
}

export class QuizAnswerDto {
  @IsUUID('all')
  questionId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(7)
  selectedChoice!: number;
}

export class MarkPaymentDto {
  @IsEnum(ClassPaymentStatus)
  status!: ClassPaymentStatus;
}

export class UpdateInvoiceStatusDto {
  @IsIn([InvoiceStatus.PAID, InvoiceStatus.VOID])
  status!: InvoiceStatus.PAID | InvoiceStatus.VOID;
}

export class CreateAnnouncementDto {
  @IsOptional()
  @IsUUID('all')
  courseId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  targetChildIds?: string[];

  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(8_000)
  message!: string;
}

export class DateRangeQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class UpdateModuleDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  position?: number;
}

export class UpdateAssignmentDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(8_000)
  instructions?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  maxScore?: number;

  /** A date sets the due date; null clears it. */
  @IsOptional()
  @IsDateString()
  dueAt?: string | null;
}

export class UpdateQuizDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuizQuestionDto)
  questions?: QuizQuestionDto[];
}

export class UpdateAnnouncementDto {
  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @Transform(trimmedString)
  @IsString()
  @MinLength(1)
  @MaxLength(8_000)
  message?: string;
}
