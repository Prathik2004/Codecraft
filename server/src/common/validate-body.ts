import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validate } from 'class-validator';
import type { RequestHandler } from 'express';
import { BadRequestException } from './http-error';

export function validateBody<T extends object>(
  dto: ClassConstructor<T>,
): RequestHandler {
  return async (request, _response, next) => {
    try {
      const instance = plainToInstance(dto, request.body, {
        enableImplicitConversion: false,
      });
      const errors = await validate(instance, {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      });
      if (errors.length > 0) {
        const messages = errors.flatMap((error) =>
          Object.values(error.constraints ?? {}),
        );
        throw new BadRequestException(
          messages.join(', ') || 'Invalid request body',
          errors[0]?.property,
        );
      }
      request.body = instance;
      next();
    } catch (error) {
      next(error);
    }
  };
}
