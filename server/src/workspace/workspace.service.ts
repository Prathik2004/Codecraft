import type { Connection } from 'mongoose';
import { SendGridEmailService } from '../email/sendgrid-email.service';
import { S3Storage } from '../storage/s3-storage';
import { TeacherProfileService } from './services/teacher-profile.service';
import { OverviewService } from './services/overview.service';
import { StudentsService } from './services/students.service';
import { CoursesService } from './services/courses.service';
import { SchedulingService } from './services/scheduling.service';
import { ClassesService } from './services/classes.service';
import { HomeworkService } from './services/homework.service';
import { QuizzesService } from './services/quizzes.service';
import { ProgressService } from './services/progress.service';
import { AnnouncementsService } from './services/announcements.service';
import { BillingService } from './services/billing.service';

/**
 * Entry point for the workspace API. Each domain lives in its own service under
 * ./services; this class wires them to one connection, S3 client and email client,
 * and re-exposes their public methods so routes can keep calling `service.x()`.
 */
export class WorkspaceService {
  readonly teacherProfile: TeacherProfileService;
  readonly overview: OverviewService;
  readonly students: StudentsService;
  readonly courses: CoursesService;
  readonly scheduling: SchedulingService;
  readonly classes: ClassesService;
  readonly homework: HomeworkService;
  readonly quizzes: QuizzesService;
  readonly progress: ProgressService;
  readonly announcements: AnnouncementsService;
  readonly billing: BillingService;

  constructor(connection: Connection) {
    const storage = new S3Storage();
    const email = new SendGridEmailService();
    this.teacherProfile = new TeacherProfileService(connection, storage, email);
    this.overview = new OverviewService(connection, storage, email);
    this.students = new StudentsService(connection, storage, email);
    this.courses = new CoursesService(connection, storage, email);
    this.scheduling = new SchedulingService(connection, storage, email);
    this.classes = new ClassesService(connection, storage, email);
    this.homework = new HomeworkService(connection, storage, email);
    this.quizzes = new QuizzesService(connection, storage, email);
    this.progress = new ProgressService(connection, storage, email);
    this.announcements = new AnnouncementsService(connection, storage, email);
    this.billing = new BillingService(connection, storage, email);
  }

  // Teacher profile and onboarding.
  readonly getTeacherProfile: TeacherProfileService['getTeacherProfile'] = (
    ...args
  ) => this.teacherProfile.getTeacherProfile(...args);
  readonly completeTeacherOnboarding: TeacherProfileService['completeTeacherOnboarding'] =
    (...args) => this.teacherProfile.completeTeacherOnboarding(...args);
  readonly updateTeacherProfile: TeacherProfileService['updateTeacherProfile'] =
    (...args) => this.teacherProfile.updateTeacherProfile(...args);

  // Dashboard summaries for teachers and parents.
  readonly teacherOverview: OverviewService['teacherOverview'] = (...args) =>
    this.overview.teacherOverview(...args);
  readonly parentOverview: OverviewService['parentOverview'] = (...args) =>
    this.overview.parentOverview(...args);

  // Teacher rosters, parent invitations and parent-managed children.
  readonly listTeacherStudents: StudentsService['listTeacherStudents'] = (
    ...args
  ) => this.students.listTeacherStudents(...args);
  readonly createTeacherStudent: StudentsService['createTeacherStudent'] = (
    ...args
  ) => this.students.createTeacherStudent(...args);
  readonly resendParentInvitation: StudentsService['resendParentInvitation'] = (
    ...args
  ) => this.students.resendParentInvitation(...args);
  readonly unlinkTeacherStudent: StudentsService['unlinkTeacherStudent'] = (
    ...args
  ) => this.students.unlinkTeacherStudent(...args);
  readonly listParentChildren: StudentsService['listParentChildren'] = (
    ...args
  ) => this.students.listParentChildren(...args);
  readonly createParentChild: StudentsService['createParentChild'] = (
    ...args
  ) => this.students.createParentChild(...args);
  readonly updateParentChild: StudentsService['updateParentChild'] = (
    ...args
  ) => this.students.updateParentChild(...args);
  readonly archiveParentChild: StudentsService['archiveParentChild'] = (
    ...args
  ) => this.students.archiveParentChild(...args);
  readonly linkParentChildTeacher: StudentsService['linkParentChildTeacher'] = (
    ...args
  ) => this.students.linkParentChildTeacher(...args);
  readonly unlinkParentChildTeacher: StudentsService['unlinkParentChildTeacher'] =
    (...args) => this.students.unlinkParentChildTeacher(...args);
  readonly listParentChildTeachers: StudentsService['listParentChildTeachers'] =
    (...args) => this.students.listParentChildTeachers(...args);

  // Courses, curriculum (modules, lessons, resources) and lesson asset uploads.
  readonly listTeacherCourses: CoursesService['listTeacherCourses'] = (
    ...args
  ) => this.courses.listTeacherCourses(...args);
  readonly createCourse: CoursesService['createCourse'] = (...args) =>
    this.courses.createCourse(...args);
  readonly updateCourse: CoursesService['updateCourse'] = (...args) =>
    this.courses.updateCourse(...args);
  readonly archiveCourse: CoursesService['archiveCourse'] = (...args) =>
    this.courses.archiveCourse(...args);
  readonly listParentCourses: CoursesService['listParentCourses'] = (...args) =>
    this.courses.listParentCourses(...args);
  readonly getTeacherCourseCurriculum: CoursesService['getTeacherCourseCurriculum'] =
    (...args) => this.courses.getTeacherCourseCurriculum(...args);
  readonly getParentCourseCurriculum: CoursesService['getParentCourseCurriculum'] =
    (...args) => this.courses.getParentCourseCurriculum(...args);
  readonly createModule: CoursesService['createModule'] = (...args) =>
    this.courses.createModule(...args);
  readonly updateModule: CoursesService['updateModule'] = (...args) =>
    this.courses.updateModule(...args);
  readonly deleteModule: CoursesService['deleteModule'] = (...args) =>
    this.courses.deleteModule(...args);
  readonly createLesson: CoursesService['createLesson'] = (...args) =>
    this.courses.createLesson(...args);
  readonly updateLesson: CoursesService['updateLesson'] = (...args) =>
    this.courses.updateLesson(...args);
  readonly createResource: CoursesService['createResource'] = (...args) =>
    this.courses.createResource(...args);
  readonly uploadLessonAsset: CoursesService['uploadLessonAsset'] = (...args) =>
    this.courses.uploadLessonAsset(...args);

  // Course enrollment with weekly schedules, and teacher availability slots.
  readonly enrollChild: SchedulingService['enrollChild'] = (...args) =>
    this.scheduling.enrollChild(...args);
  readonly listTeacherAvailability: SchedulingService['listTeacherAvailability'] =
    (...args) => this.scheduling.listTeacherAvailability(...args);
  readonly addAvailability: SchedulingService['addAvailability'] = (...args) =>
    this.scheduling.addAvailability(...args);
  readonly removeAvailability: SchedulingService['removeAvailability'] = (
    ...args
  ) => this.scheduling.removeAvailability(...args);

  // Class sessions: listing, creating, booking, rescheduling and cancelling.
  readonly listTeacherClasses: ClassesService['listTeacherClasses'] = (
    ...args
  ) => this.classes.listTeacherClasses(...args);
  readonly createTeacherClass: ClassesService['createTeacherClass'] = (
    ...args
  ) => this.classes.createTeacherClass(...args);
  readonly listParentClasses: ClassesService['listParentClasses'] = (...args) =>
    this.classes.listParentClasses(...args);
  readonly getBookingSlots: ClassesService['getBookingSlots'] = (...args) =>
    this.classes.getBookingSlots(...args);
  readonly bookParentClass: ClassesService['bookParentClass'] = (...args) =>
    this.classes.bookParentClass(...args);
  readonly updateTeacherClass: ClassesService['updateTeacherClass'] = (
    ...args
  ) => this.classes.updateTeacherClass(...args);
  readonly cancelParentClass: ClassesService['cancelParentClass'] = (...args) =>
    this.classes.cancelParentClass(...args);

  // Assignments, homework submissions and teacher review.
  readonly createAssignment: HomeworkService['createAssignment'] = (...args) =>
    this.homework.createAssignment(...args);
  readonly updateAssignment: HomeworkService['updateAssignment'] = (...args) =>
    this.homework.updateAssignment(...args);
  readonly deleteAssignment: HomeworkService['deleteAssignment'] = (...args) =>
    this.homework.deleteAssignment(...args);
  readonly listTeacherAssignments: HomeworkService['listTeacherAssignments'] = (
    ...args
  ) => this.homework.listTeacherAssignments(...args);
  readonly listParentHomework: HomeworkService['listParentHomework'] = (
    ...args
  ) => this.homework.listParentHomework(...args);
  readonly submitParentHomework: HomeworkService['submitParentHomework'] = (
    ...args
  ) => this.homework.submitParentHomework(...args);
  readonly listTeacherReviewWork: HomeworkService['listTeacherReviewWork'] = (
    ...args
  ) => this.homework.listTeacherReviewWork(...args);
  readonly evaluateSubmission: HomeworkService['evaluateSubmission'] = (
    ...args
  ) => this.homework.evaluateSubmission(...args);

  // Quizzes and quiz attempts.
  readonly createQuiz: QuizzesService['createQuiz'] = (...args) =>
    this.quizzes.createQuiz(...args);
  readonly updateQuiz: QuizzesService['updateQuiz'] = (...args) =>
    this.quizzes.updateQuiz(...args);
  readonly deleteQuiz: QuizzesService['deleteQuiz'] = (...args) =>
    this.quizzes.deleteQuiz(...args);
  readonly listTeacherQuizzes: QuizzesService['listTeacherQuizzes'] = (
    ...args
  ) => this.quizzes.listTeacherQuizzes(...args);
  readonly listParentQuizzes: QuizzesService['listParentQuizzes'] = (...args) =>
    this.quizzes.listParentQuizzes(...args);
  readonly submitQuizAttempt: QuizzesService['submitQuizAttempt'] = (...args) =>
    this.quizzes.submitQuizAttempt(...args);

  // Parent-facing learning materials and progress reports.
  readonly listParentMaterials: ProgressService['listParentMaterials'] = (
    ...args
  ) => this.progress.listParentMaterials(...args);
  readonly getParentProgress: ProgressService['getParentProgress'] = (
    ...args
  ) => this.progress.getParentProgress(...args);

  // Course announcements.
  readonly listParentAnnouncements: AnnouncementsService['listParentAnnouncements'] =
    (...args) => this.announcements.listParentAnnouncements(...args);
  readonly createAnnouncement: AnnouncementsService['createAnnouncement'] = (
    ...args
  ) => this.announcements.createAnnouncement(...args);
  readonly updateAnnouncement: AnnouncementsService['updateAnnouncement'] = (
    ...args
  ) => this.announcements.updateAnnouncement(...args);
  readonly deleteAnnouncement: AnnouncementsService['deleteAnnouncement'] = (
    ...args
  ) => this.announcements.deleteAnnouncement(...args);
  readonly listTeacherAnnouncements: AnnouncementsService['listTeacherAnnouncements'] =
    (...args) => this.announcements.listTeacherAnnouncements(...args);

  // Invoices and per-class payments.
  readonly listParentInvoices: BillingService['listParentInvoices'] = (
    ...args
  ) => this.billing.listParentInvoices(...args);
  readonly listTeacherInvoices: BillingService['listTeacherInvoices'] = (
    ...args
  ) => this.billing.listTeacherInvoices(...args);
  readonly updateTeacherInvoice: BillingService['updateTeacherInvoice'] = (
    ...args
  ) => this.billing.updateTeacherInvoice(...args);
  readonly listTeacherPayments: BillingService['listTeacherPayments'] = (
    ...args
  ) => this.billing.listTeacherPayments(...args);
  readonly updateTeacherPayment: BillingService['updateTeacherPayment'] = (
    ...args
  ) => this.billing.updateTeacherPayment(...args);
}
