import mongoose from 'mongoose';
import { BadRequestException } from './http-error';
import { toApiErrorResponse } from './error-response';

describe('toApiErrorResponse', () => {
  it('preserves application errors and their field information', () => {
    expect(
      new BadRequestException('Enter a valid email address', 'email'),
    ).toMatchObject({
      status: 400,
      message: 'Enter a valid email address',
      field: 'email',
    });

    expect(
      toApiErrorResponse(
        new BadRequestException('Enter a valid email address', 'email'),
      ),
    ).toEqual({
      statusCode: 400,
      message: 'Enter a valid email address',
      code: 'BAD_REQUEST',
      field: 'email',
    });
  });

  it('returns a conflict for duplicate database records without exposing values', () => {
    expect(
      toApiErrorResponse({
        code: 11000,
        keyPattern: { email: 1 },
        keyValue: { email: 'private@example.com' },
      }),
    ).toEqual({
      statusCode: 409,
      message: 'A record with this email already exists.',
      code: 'DUPLICATE_RECORD',
      field: 'email',
    });
  });

  it('reports malformed JSON and oversized request bodies clearly', () => {
    expect(toApiErrorResponse({ type: 'entity.parse.failed' })).toMatchObject({
      statusCode: 400,
      code: 'INVALID_JSON',
    });
    expect(toApiErrorResponse({ type: 'entity.too.large' })).toMatchObject({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('does not expose unexpected internal error details', () => {
    expect(toApiErrorResponse(new Error('database connection secret'))).toEqual(
      {
        statusCode: 500,
        message: 'Something went wrong on our end. Please try again.',
        code: 'INTERNAL_SERVER_ERROR',
      },
    );
  });

  it('reports Mongoose validation failures with a field name', () => {
    const error = new mongoose.Error.ValidationError();
    error.addError(
      'email',
      new mongoose.Error.ValidatorError({
        path: 'email',
        message: 'Enter a valid email address',
      }),
    );

    expect(toApiErrorResponse(error)).toMatchObject({
      statusCode: 400,
      message: 'Enter a valid email address',
      code: 'VALIDATION_ERROR',
      field: 'email',
    });
  });
});
