import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isPasswordWithinBcryptLimit } from '../../common/auth/password-policy';

export function MaxBcryptPasswordBytes(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    registerDecorator({
      name: 'maxBcryptPasswordBytes',
      target: target.constructor,
      propertyName: String(propertyKey),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'string' && isPasswordWithinBcryptLimit(value)
          );
        },
        defaultMessage(): string {
          return 'Password must be no more than 72 UTF-8 bytes';
        },
      },
    });
  };
}
