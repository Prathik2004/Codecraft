export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'REQUEST_ERROR',
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export class BadRequestException extends HttpError {
  constructor(message: string, field?: string) {
    super(400, message, 'BAD_REQUEST', field);
  }
}

export class UnauthorizedException extends HttpError {
  constructor(message: string) {
    super(401, message, 'UNAUTHORIZED');
  }
}

export class ForbiddenException extends HttpError {
  constructor(message: string) {
    super(403, message, 'FORBIDDEN');
  }
}

export class NotFoundException extends HttpError {
  constructor(message: string) {
    super(404, message, 'NOT_FOUND');
  }
}

export class ConflictException extends HttpError {
  constructor(message: string) {
    super(409, message, 'CONFLICT');
  }
}

export class ServiceUnavailableException extends HttpError {
  constructor(message: string) {
    super(503, message, 'SERVICE_UNAVAILABLE');
  }
}

export class PayloadTooLargeException extends HttpError {
  constructor(message: string) {
    super(413, message, 'PAYLOAD_TOO_LARGE');
  }
}
