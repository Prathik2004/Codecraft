import mongoose from 'mongoose';
import { HttpError } from './http-error';

export interface ApiErrorResponse {
  statusCode: number;
  message: string;
  code: string;
  field?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function toApiErrorResponse(error: unknown): ApiErrorResponse {
  if (error instanceof HttpError) {
    return {
      statusCode: error.status,
      message: error.message,
      code: error.code,
      ...(error.field ? { field: error.field } : {}),
    };
  }

  if (error instanceof mongoose.Error.ValidationError) {
    const violations = Object.values(error.errors);
    const firstField = violations[0]?.path;
    return {
      statusCode: 400,
      message:
        violations.map((violation) => violation.message).join('; ') ||
        'Some fields are invalid. Review them and try again.',
      code: 'VALIDATION_ERROR',
      ...(firstField ? { field: firstField } : {}),
    };
  }

  if (error instanceof mongoose.Error.CastError) {
    return {
      statusCode: 400,
      message: `${error.path} is invalid.`,
      code: 'INVALID_VALUE',
      field: error.path,
    };
  }

  if (isRecord(error) && error.code === 11000) {
    const keyPattern = isRecord(error.keyPattern) ? error.keyPattern : {};
    const fields = Object.keys(keyPattern);
    const field = fields.length === 1 ? fields[0] : undefined;
    return {
      statusCode: 409,
      message: field
        ? `A record with this ${field} already exists.`
        : 'A record with these details already exists.',
      code: 'DUPLICATE_RECORD',
      ...(field ? { field } : {}),
    };
  }

  if (isRecord(error)) {
    if (error.type === 'entity.parse.failed') {
      return {
        statusCode: 400,
        message: 'The request body contains invalid JSON.',
        code: 'INVALID_JSON',
      };
    }

    if (error.type === 'entity.too.large') {
      return {
        statusCode: 413,
        message: 'The request body is too large.',
        code: 'PAYLOAD_TOO_LARGE',
      };
    }
  }

  return {
    statusCode: 500,
    message: 'Something went wrong on our end. Please try again.',
    code: 'INTERNAL_SERVER_ERROR',
  };
}
