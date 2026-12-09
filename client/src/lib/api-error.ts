const statusMessages: Record<number, string> = {
  400: 'Some information is missing or invalid. Review it and try again.',
  401: 'Your session has expired. Sign in again.',
  403: "You don't have permission to do that.",
  404: "We couldn't find what you requested.",
  409: 'This change conflicts with existing data. Refresh and try again.',
  413: 'The selected file or request is too large.',
  422: 'Some information could not be accepted. Review it and try again.',
  429: 'Too many requests. Wait a moment and try again.',
  500: 'Something went wrong on our end. Please try again.',
  502: 'The server is temporarily unavailable. Try again shortly.',
  503: 'This service is temporarily unavailable. Try again shortly.',
  504: 'The server took too long to respond. Try again.',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export class ApiError extends Error {
  readonly statusCode: number
  readonly code?: string
  readonly field?: string

  constructor(
    message: string,
    statusCode: number,
    code?: string,
    field?: string,
  ) {
    super(message)
    this.name = 'ApiError'
    this.statusCode = statusCode
    this.code = code
    this.field = field
  }
}

export function createApiError(statusCode: number, payload: unknown): ApiError {
  const body = isRecord(payload) ? payload : {}
  const rawMessage = body.message
  const message = Array.isArray(rawMessage)
    ? rawMessage.filter((item): item is string => typeof item === 'string').join('; ')
    : typeof rawMessage === 'string'
      ? rawMessage
      : ''

  return new ApiError(
    message || statusMessages[statusCode] || 'The request could not be completed.',
    statusCode,
    typeof body.code === 'string' ? body.code : undefined,
    typeof body.field === 'string' ? body.field : undefined,
  )
}

/** The plain, serializable error shape RTK Query stores and hands back to components. */
export interface ApiErrorBody {
  status: number
  message: string
  code?: string
  field?: string
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    isRecord(value) &&
    typeof value.status === 'number' &&
    typeof value.message === 'string'
  )
}

export function toApiErrorBody(error: ApiError): ApiErrorBody {
  return {
    status: error.statusCode,
    message: error.message,
    ...(error.code ? { code: error.code } : {}),
    ...(error.field ? { field: error.field } : {}),
  }
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  if (isApiErrorBody(error)) return error.message
  if (error instanceof TypeError) {
    return "We couldn't connect to the server. Check your connection and try again."
  }
  return fallback
}
