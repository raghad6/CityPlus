import { registerDecorator, ValidationOptions } from 'class-validator';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export const STRONG_PASSWORD_MESSAGE =
  'Password must be 12–128 characters and include at least 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character | يجب أن تتكون كلمة المرور من 12 إلى 128 حرفاً وتتضمن حرفاً كبيراً وحرفاً صغيراً ورقماً ورمزاً خاصاً على الأقل';

export function isStrongPassword(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_PASSWORD_LENGTH || value.length > MAX_PASSWORD_LENGTH) return false;
  if (!/[A-Z]/.test(value)) return false;
  if (!/[a-z]/.test(value)) return false;
  if (!/[0-9]/.test(value)) return false;
  if (!/[^A-Za-z0-9\s]/.test(value)) return false;
  return true;
}

/**
 * Enforces City+ server-side strong password policy:
 * minimum 12 characters (max 128), at least 1 uppercase, 1 lowercase, 1 digit, and 1 special character.
 */
export function IsStrongPassword(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isStrongPassword',
      target: object.constructor,
      propertyName: String(propertyName),
      options: {
        message: STRONG_PASSWORD_MESSAGE,
        ...validationOptions,
      },
      validator: {
        validate(value: unknown) {
          return isStrongPassword(value);
        },
      },
    });
  };
}
