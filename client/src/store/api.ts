import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
} from '@reduxjs/toolkit/query/react'
import { apiBaseUrl } from '../lib/api-client'
import {
  createApiError,
  toApiErrorBody,
  type ApiErrorBody,
} from '../lib/api-error'
import { clearSession, setSession, type SessionResponse } from './auth-slice'

export interface ChildOption {
  _id?: string
  id?: string
  firstName: string
  lastName: string
}

export interface TeacherProfile {
  name: string
  email: string
  meetingUrl?: string
  timeZone: string
  currency: string
  onboardingCompleted: boolean
}

export interface GmailStatus {
  /** False when the server has no Google OAuth client configured. */
  available: boolean
  status: 'NOT_CONNECTED' | 'ACTIVE' | 'NEEDS_RECONNECT'
  address?: string
  connectedAt?: string
  bounceTracking: boolean
  lastError?: string
}

export type LiveRole = 'TEACHER' | 'STUDENT' | 'OBSERVER'

export interface LiveIceServer {
  urls: string[]
  username?: string
  credential?: string
}

export interface LiveClassInfo {
  role: LiveRole
  classSession: {
    id: string
    title?: string
    number?: number
    scheduledAt: string
    durationMinutes: number
    status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED'
    courseTitle?: string
    courseId: string
    childId: string
    lessonId?: string
  }
  teacherName: string
  studentName: string
  opensAt: string
  closesAt: string
  isOpen: boolean
  hasEnded: boolean
  iceServers: LiveIceServer[]
}

export interface LiveLessonResource {
  id: string
  title: string
  type: 'DOCUMENT' | 'PDF' | 'PPT' | 'VIDEO' | 'CODE' | 'LINK'
  contentType?: string
  url?: string
}

export interface LiveLesson {
  lessons: { id: string; title: string }[]
  classLessonId: string | null
  lesson: {
    id: string
    title: string
    objectives: string[]
    homeworkInstruction?: string
    expectedResult?: string
    expectedImageUrl?: string
    starterCode?: string
    codingLanguage: 'javascript' | 'html-css' | 'python'
    resources: LiveLessonResource[]
  } | null
}

export interface LiveTimeline {
  role: LiveRole
  classSession: { id: string; title?: string; number?: number; scheduledAt: string; durationMinutes: number }
  teacherName: string
  studentName: string
  /** Parents (and so students) get only the chat and transcript; the rest is for the teacher. */
  restricted: boolean
  attendance?: LiveAttendance
  events?: { role: LiveRole; type: 'JOINED' | 'LEFT' | 'FOCUS_LOST' | 'FOCUS_BACK'; at: string }[]
  chat: { id: string; senderName: string; role: LiveRole; text: string; sentAt: string }[]
  transcript: { id: string; speakerName: string; role: LiveRole; text: string; at: string }[]
  notes?: string
  agenda?: { id: string; text: string; done: boolean }[]
  code?: string
  codeLanguage?: string | null
  whiteboards?: { id: string; image: string; reason: 'CLEARED' | 'ENDED' | 'MANUAL'; takenAt: string }[]
}

/** Homework or an assessment a teacher prepared for a class, to assign after a live class. */
export interface PreparedWork {
  kind: 'HOMEWORK' | 'ASSESSMENT'
  id: string
  title: string
  lessonId: string | null
  lessonTitle: string | null
  instructions?: string
  maxScore?: number
  questionCount?: number
  assignedAt: string | null
}

export interface LiveAttendance {
  attendance: 'PRESENT' | 'LATE' | 'ABSENT'
  firstJoinedAt: string | null
  minutesInClass: number
}

type Body = Record<string, unknown>
type Week = { from: string; to: string }

/** Just enough of the store's shape for the base query; avoids a circular import with store.ts. */
type AuthRoot = { auth: { accessToken: string | null } }

const rawBaseQuery = fetchBaseQuery({
  baseUrl: apiBaseUrl,
  credentials: 'include',
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as AuthRoot).auth.accessToken
    if (token) headers.set('Authorization', `Bearer ${token}`)
    return headers
  },
  // The API answers with JSON or nothing (204). Anything else (an HTML error page from a
  // proxy, for example) is reported as an unexpected response instead of crashing.
  responseHandler: async (response) => {
    const text = await response.text()
    return text ? (JSON.parse(text) as unknown) : null
  },
})

const NETWORK_MESSAGE =
  "We couldn't connect to the server. Check your connection and try again."
const UNEXPECTED_MESSAGE =
  'The server returned an unexpected response. Please try again.'

function toErrorBody(error: {
  status: unknown
  data?: unknown
  originalStatus?: number
}): ApiErrorBody {
  if (typeof error.status === 'number') {
    return toApiErrorBody(createApiError(error.status, error.data))
  }
  if (error.status === 'PARSING_ERROR') {
    const status = error.originalStatus ?? 502
    return status >= 400
      ? toApiErrorBody(createApiError(status, null))
      : { status, message: UNEXPECTED_MESSAGE, code: 'INVALID_RESPONSE' }
  }
  if (error.status === 'TIMEOUT_ERROR') {
    return toApiErrorBody(createApiError(504, null))
  }
  return { status: 0, message: NETWORK_MESSAGE, code: 'NETWORK_ERROR' }
}

// One refresh at a time: if several requests expire together they all wait on the same call.
let refreshInFlight: Promise<boolean> | null = null

function refreshAccessToken(
  api: Parameters<typeof rawBaseQuery>[1],
  extraOptions: Parameters<typeof rawBaseQuery>[2],
): Promise<boolean> {
  refreshInFlight ??= (async () => {
    const result = await rawBaseQuery(
      { url: '/auth/refresh', method: 'POST' },
      api,
      extraOptions,
    )
    if (result.data) {
      api.dispatch(setSession(result.data as SessionResponse))
      return true
    }
    // Only a rejected session ends the login. A dropped connection keeps it, so the user
    // is not signed out because the network blipped.
    const status = result.error?.status
    if (status === 401 || status === 403) api.dispatch(clearSession())
    return false
  })().finally(() => {
    refreshInFlight = null
  })
  return refreshInFlight
}

/**
 * Sends the request with the access token. When the token has expired (401) it quietly renews
 * the session from the refresh cookie and retries once, so people stay signed in for as long
 * as the refresh cookie lives instead of being thrown out after the access token's 15 minutes.
 */
const baseQuery: BaseQueryFn<string | FetchArgs, unknown, ApiErrorBody> = async (
  args,
  api,
  extraOptions,
) => {
  const url = typeof args === 'string' ? args : args.url
  let result = await rawBaseQuery(args, api, extraOptions)
  const hadToken = (api.getState() as AuthRoot).auth.accessToken !== null
  if (
    result.error?.status === 401 &&
    hadToken &&
    !url.startsWith('/auth/') &&
    (await refreshAccessToken(api, extraOptions))
  ) {
    result = await rawBaseQuery(args, api, extraOptions)
  }
  if (result.error) {
    return {
      error: toErrorBody(
        result.error as { status: unknown; data?: unknown; originalStatus?: number },
      ),
    }
  }
  return { data: result.data, meta: result.meta }
}

const query = encodeURIComponent

export const api = createApi({
  reducerPath: 'api',
  baseQuery,
  // `Portal` is everything behind the sign-in (teacher and parent data). Any change a user
  // makes refreshes what is on screen. `Children` is the parent's learner list.
  tagTypes: ['Portal', 'Children', 'Gmail'],
  endpoints: (build) => {
    const portalMutation = <Arg, Result = unknown>(
      request: (arg: Arg) => FetchArgs,
    ) =>
      build.mutation<Result, Arg>({
        query: request,
        invalidatesTags: ['Portal', 'Children'],
      })

    return {
      // ---- Authentication
      login: build.mutation<SessionResponse, { email: string; password: string }>({
        query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      }),
      registerTeacher: build.mutation<
        SessionResponse,
        { name: string; email: string; password: string }
      >({
        query: (body) => ({ url: '/auth/teacher/register', method: 'POST', body }),
      }),
      refreshSession: build.mutation<SessionResponse, void>({
        query: () => ({ url: '/auth/refresh', method: 'POST' }),
      }),
      changePassword: build.mutation<
        SessionResponse,
        { currentPassword: string; newPassword: string }
      >({
        query: (body) => ({ url: '/auth/change-password', method: 'POST', body }),
      }),
      logout: build.mutation<{ success: boolean }, void>({
        query: () => ({ url: '/auth/logout', method: 'POST' }),
        async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
          try {
            await queryFulfilled
          } finally {
            dispatch(clearSession())
            // Never show the next person on this browser the last person's cached data.
            dispatch(api.util.resetApiState())
          }
        },
      }),
      forgotPassword: build.mutation<unknown, { email: string }>({
        query: (body) => ({ url: '/auth/forgot-password', method: 'POST', body }),
      }),
      validateResetToken: build.mutation<{ valid: boolean }, { token: string }>({
        query: (body) => ({ url: '/auth/reset-password/validate', method: 'POST', body }),
      }),
      resetPassword: build.mutation<unknown, { token: string; newPassword: string }>({
        query: (body) => ({ url: '/auth/reset-password', method: 'POST', body }),
      }),

      // ---- Public
      createEnquiry: build.mutation<{ message: string }, Body>({
        query: (body) => ({ url: '/enquiries', method: 'POST', body }),
      }),

      // ---- Teacher: reading
      getTeacherProfile: build.query<TeacherProfile, void>({
        query: () => '/teacher/profile',
        providesTags: ['Portal'],
      }),
      getTeacherDashboard: build.query<unknown, void>({
        query: () => '/teacher/dashboard',
        providesTags: ['Portal'],
      }),
      getTeacherAvailability: build.query<unknown[], void>({
        query: () => '/teacher/availability',
        providesTags: ['Portal'],
      }),
      getTeacherCourses: build.query<unknown[], void>({
        query: () => '/teacher/courses',
        providesTags: ['Portal'],
      }),
      getTeacherCurriculum: build.query<unknown, string>({
        query: (courseId) => `/teacher/courses/${query(courseId)}/curriculum`,
        providesTags: ['Portal'],
      }),
      getTeacherStudents: build.query<unknown[], void>({
        query: () => '/teacher/students',
        providesTags: ['Portal'],
      }),
      getTeacherQuizzes: build.query<unknown[], void>({
        query: () => '/teacher/quizzes',
        providesTags: ['Portal'],
      }),
      getTeacherClasses: build.query<unknown[], Week>({
        query: ({ from, to }) => `/teacher/classes?from=${query(from)}&to=${query(to)}`,
        providesTags: ['Portal'],
      }),
      getTeacherPayments: build.query<unknown, void>({
        query: () => '/teacher/payments',
        providesTags: ['Portal'],
      }),
      getReviewWork: build.query<unknown[], void>({
        query: () => '/teacher/review-work',
        providesTags: ['Portal'],
      }),

      // ---- Teacher: Gmail sending
      getGmailStatus: build.query<GmailStatus, void>({
        query: () => '/gmail/status',
        providesTags: ['Gmail'],
      }),
      connectGmail: build.mutation<{ url: string }, void>({
        query: () => ({ url: '/gmail/connect', method: 'POST', body: {} }),
      }),
      disconnectGmail: build.mutation<{ success: boolean }, void>({
        query: () => ({ url: '/gmail/connection', method: 'DELETE' }),
        invalidatesTags: ['Gmail'],
      }),

      // ---- Teacher: changing things
      updateTeacherProfile: portalMutation<Body>((body) => ({
        url: '/teacher/profile',
        method: 'PATCH',
        body,
      })),
      completeOnboarding: portalMutation<void>(() => ({
        url: '/teacher/onboarding/complete',
        method: 'POST',
        body: {},
      })),
      addAvailability: portalMutation<Body>((body) => ({
        url: '/teacher/availability',
        method: 'POST',
        body,
      })),
      removeAvailability: portalMutation<string>((slotId) => ({
        url: `/teacher/availability/${query(slotId)}`,
        method: 'DELETE',
      })),
      createCourse: portalMutation<Body>((body) => ({
        url: '/teacher/courses',
        method: 'POST',
        body,
      })),
      createModule: portalMutation<{ courseId: string; body: Body }>(
        ({ courseId, body }) => ({
          url: `/teacher/courses/${query(courseId)}/modules`,
          method: 'POST',
          body,
        }),
      ),
      createLesson: portalMutation<{ moduleId: string; body: Body }, Body>(
        ({ moduleId, body }) => ({
          url: `/teacher/modules/${query(moduleId)}/lessons`,
          method: 'POST',
          body,
        }),
      ),
      updateLesson: portalMutation<{ lessonId: string; body: Body }, Body>(
        ({ lessonId, body }) => ({
          url: `/teacher/lessons/${query(lessonId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      uploadLessonAsset: portalMutation<{ lessonId: string; file: File; kind: string }>(
        ({ lessonId, file, kind }) => {
          const body = new FormData()
          body.append('file', file)
          body.append('kind', kind)
          return {
            url: `/teacher/lessons/${query(lessonId)}/assets`,
            method: 'POST',
            body,
          }
        },
      ),
      addLessonResource: portalMutation<{ lessonId: string; body: Body }>(
        ({ lessonId, body }) => ({
          url: `/teacher/lessons/${query(lessonId)}/resources`,
          method: 'POST',
          body,
        }),
      ),
      createQuiz: portalMutation<Body>((body) => ({
        url: '/teacher/quizzes',
        method: 'POST',
        body,
      })),
      updateQuiz: portalMutation<{ quizId: string; body: Body }>(
        ({ quizId, body }) => ({
          url: `/teacher/quizzes/${query(quizId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      deleteQuiz: portalMutation<string>((quizId) => ({
        url: `/teacher/quizzes/${query(quizId)}`,
        method: 'DELETE',
      })),
      updateModule: portalMutation<{ moduleId: string; body: Body }>(
        ({ moduleId, body }) => ({
          url: `/teacher/modules/${query(moduleId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      deleteModule: portalMutation<string>((moduleId) => ({
        url: `/teacher/modules/${query(moduleId)}`,
        method: 'DELETE',
      })),
      updateAssignment: portalMutation<{ assignmentId: string; body: Body }>(
        ({ assignmentId, body }) => ({
          url: `/teacher/assignments/${query(assignmentId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      deleteAssignment: portalMutation<string>((assignmentId) => ({
        url: `/teacher/assignments/${query(assignmentId)}`,
        method: 'DELETE',
      })),
      updateAnnouncement: portalMutation<{ announcementId: string; body: Body }>(
        ({ announcementId, body }) => ({
          url: `/teacher/announcements/${query(announcementId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      deleteAnnouncement: portalMutation<string>((announcementId) => ({
        url: `/teacher/announcements/${query(announcementId)}`,
        method: 'DELETE',
      })),
      createStudent: portalMutation<Body>((body) => ({
        url: '/teacher/students',
        method: 'POST',
        body,
      })),
      resendInvitation: portalMutation<string>((childId) => ({
        url: `/teacher/students/${query(childId)}/resend-invitation`,
        method: 'POST',
        body: {},
      })),
      enrollChild: portalMutation<{ childId: string; body: Body }>(
        ({ childId, body }) => ({
          url: `/teacher/children/${query(childId)}/enrollments`,
          method: 'POST',
          body,
        }),
      ),
      // ---- Live classes
      getLiveClass: build.query<LiveClassInfo, string>({
        query: (classId) => `/live/classes/${query(classId)}`,
        keepUnusedDataFor: 0,
      }),
      getLiveAttendance: build.query<LiveAttendance, string>({
        query: (classId) => `/live/classes/${query(classId)}/attendance`,
        keepUnusedDataFor: 0,
      }),
      getLiveLesson: build.query<LiveLesson, { classId: string; lessonId?: string }>({
        query: ({ classId, lessonId }) =>
          `/live/classes/${query(classId)}/lesson${lessonId ? `?lessonId=${query(lessonId)}` : ''}`,
        // File links are signed for a few minutes, so always fetch fresh ones.
        keepUnusedDataFor: 0,
      }),
      getLiveTimeline: build.query<LiveTimeline, string>({
        query: (classId) => `/live/classes/${query(classId)}/timeline`,
        keepUnusedDataFor: 30,
      }),
      saveWhiteboardSnapshot: build.mutation<
        { id: string; takenAt: string },
        { classId: string; image: string; reason: 'CLEARED' | 'ENDED' | 'MANUAL' }
      >({
        query: ({ classId, image, reason }) => ({
          url: `/live/classes/${query(classId)}/whiteboard-snapshots`,
          method: 'POST',
          body: { image, reason },
        }),
      }),
      getLivePreparedWork: build.query<{ lessonId: string | null; items: PreparedWork[] }, string>({
        query: (classId) => `/live/classes/${query(classId)}/prepared-work`,
        providesTags: ['Portal'],
        keepUnusedDataFor: 0,
      }),
      assignLiveWork: portalMutation<
        { classId: string; kind: PreparedWork['kind']; templateId: string; dueAt?: string },
        { kind: PreparedWork['kind']; id: string; title: string; dueAt: string | null }
      >(({ classId, ...body }) => ({
        url: `/live/classes/${query(classId)}/assign-work`,
        method: 'POST',
        body,
      })),
      getLessonPreparedWork: build.query<PreparedWork[], string>({
        query: (lessonId) => `/teacher/lessons/${query(lessonId)}/prepared-work`,
        providesTags: ['Portal'],
      }),
      removePreparedWork: portalMutation<{ kind: PreparedWork['kind']; id: string }>(({ kind, id }) => ({
        url: `/teacher/prepared-work/${query(kind)}/${query(id)}`,
        method: 'DELETE',
      })),
      createAssignment: portalMutation<{
        courseId: string
        lessonId?: string
        targetChildIds?: string[]
        title: string
        instructions: string
        maxScore?: number
        dueAt?: string
        isTemplate?: boolean
      }>((body) => ({ url: '/teacher/assignments', method: 'POST', body })),

      updateClass: portalMutation<{ classId: string; body: Body }>(
        ({ classId, body }) => ({
          url: `/teacher/classes/${query(classId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      updatePayment: portalMutation<{ paymentId: string; body: Body }>(
        ({ paymentId, body }) => ({
          url: `/teacher/payments/${query(paymentId)}`,
          method: 'PATCH',
          body,
        }),
      ),
      evaluateSubmission: portalMutation<{ submissionId: string; body: Body }>(
        ({ submissionId, body }) => ({
          url: `/teacher/submissions/${query(submissionId)}`,
          method: 'PATCH',
          body,
        }),
      ),

      // ---- Parent: reading
      getParentChildren: build.query<ChildOption[], void>({
        query: () => '/parent/children',
        providesTags: ['Children'],
      }),
      getParentDashboard: build.query<unknown, string>({
        query: (childId) =>
          `/parent/dashboard${childId ? `?childId=${query(childId)}` : ''}`,
        providesTags: ['Portal'],
      }),
      getParentClasses: build.query<unknown[], Week & { childId: string }>({
        query: ({ childId, from, to }) =>
          `/parent/classes?childId=${query(childId)}&from=${query(from)}&to=${query(to)}`,
        providesTags: ['Portal'],
      }),
      getParentCourses: build.query<unknown[], string>({
        query: (childId) => `/parent/courses?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),
      getParentCurriculum: build.query<unknown, { childId: string; courseId: string }>({
        query: ({ childId, courseId }) =>
          `/parent/courses/${query(courseId)}/curriculum?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),
      getParentBookingSlots: build.query<unknown, { childId: string; courseId: string }>({
        query: ({ childId, courseId }) =>
          `/parent/booking-slots?childId=${query(childId)}&courseId=${query(courseId)}`,
        providesTags: ['Portal'],
      }),
      getParentHomework: build.query<unknown[], { childId: string; status: string }>({
        query: ({ childId, status }) =>
          `/parent/homework?childId=${query(childId)}${status === 'ALL' ? '' : `&status=${query(status)}`}`,
        providesTags: ['Portal'],
      }),
      getParentQuizzes: build.query<unknown[], string>({
        query: (childId) => `/parent/quizzes?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),
      getParentMaterials: build.query<unknown[], string>({
        query: (childId) => `/parent/materials?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),
      getParentProgress: build.query<unknown, string>({
        query: (childId) => `/parent/progress?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),
      getParentInvoices: build.query<unknown[], string>({
        query: (childId) => `/parent/invoices?childId=${query(childId)}`,
        providesTags: ['Portal'],
      }),

      // ---- Parent: changing things
      bookParentClass: portalMutation<Body>((body) => ({
        url: '/parent/classes',
        method: 'POST',
        body,
      })),
      cancelParentClass: portalMutation<string>((classId) => ({
        url: `/parent/classes/${query(classId)}`,
        method: 'DELETE',
      })),
      submitAssignment: portalMutation<{ assignmentId: string; body: Body }>(
        ({ assignmentId, body }) => ({
          url: `/parent/assignments/${query(assignmentId)}/submissions`,
          method: 'POST',
          body,
        }),
      ),
      attemptQuiz: portalMutation<{ quizId: string; body: Body }>(
        ({ quizId, body }) => ({
          url: `/parent/quizzes/${query(quizId)}/attempts`,
          method: 'POST',
          body,
        }),
      ),
    }
  },
})

export const {
  useLoginMutation,
  useRegisterTeacherMutation,
  useRefreshSessionMutation,
  useChangePasswordMutation,
  useLogoutMutation,
  useForgotPasswordMutation,
  useValidateResetTokenMutation,
  useResetPasswordMutation,
  useCreateEnquiryMutation,
  useGetTeacherProfileQuery,
  useGetTeacherDashboardQuery,
  useGetTeacherAvailabilityQuery,
  useGetTeacherCoursesQuery,
  useGetTeacherCurriculumQuery,
  useGetTeacherStudentsQuery,
  useGetTeacherQuizzesQuery,
  useGetTeacherClassesQuery,
  useGetTeacherPaymentsQuery,
  useGetReviewWorkQuery,
  useUpdateTeacherProfileMutation,
  useGetGmailStatusQuery,
  useConnectGmailMutation,
  useDisconnectGmailMutation,
  useCompleteOnboardingMutation,
  useAddAvailabilityMutation,
  useRemoveAvailabilityMutation,
  useCreateCourseMutation,
  useCreateModuleMutation,
  useCreateLessonMutation,
  useUpdateLessonMutation,
  useUploadLessonAssetMutation,
  useAddLessonResourceMutation,
  useCreateQuizMutation,
  useUpdateQuizMutation,
  useDeleteQuizMutation,
  useUpdateModuleMutation,
  useDeleteModuleMutation,
  useUpdateAssignmentMutation,
  useDeleteAssignmentMutation,
  useUpdateAnnouncementMutation,
  useDeleteAnnouncementMutation,
  useCreateStudentMutation,
  useResendInvitationMutation,
  useEnrollChildMutation,
  useUpdateClassMutation,
  useGetLiveClassQuery,
  useLazyGetLiveAttendanceQuery,
  useGetLiveLessonQuery,
  useGetLiveTimelineQuery,
  useSaveWhiteboardSnapshotMutation,
  useCreateAssignmentMutation,
  useGetLivePreparedWorkQuery,
  useAssignLiveWorkMutation,
  useGetLessonPreparedWorkQuery,
  useRemovePreparedWorkMutation,
  useUpdatePaymentMutation,
  useEvaluateSubmissionMutation,
  useGetParentChildrenQuery,
  useGetParentDashboardQuery,
  useGetParentClassesQuery,
  useGetParentCoursesQuery,
  useGetParentCurriculumQuery,
  useGetParentBookingSlotsQuery,
  useGetParentHomeworkQuery,
  useGetParentQuizzesQuery,
  useGetParentMaterialsQuery,
  useGetParentProgressQuery,
  useGetParentInvoicesQuery,
  useBookParentClassMutation,
  useCancelParentClassMutation,
  useSubmitAssignmentMutation,
  useAttemptQuizMutation,
} = api
