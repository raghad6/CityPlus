export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export interface PasswordChecks {
  minLength: boolean;
  upper: boolean;
  lower: boolean;
  digit: boolean;
  symbol: boolean;
}

/** Evaluates each strong-password rule matching the backend policy (12-128 chars, upper, lower, digit, symbol). */
export function checkPasswordRules(password: string): PasswordChecks {
  return {
    minLength: password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    digit: /[0-9]/.test(password),
    symbol: /[^A-Za-z0-9\s]/.test(password),
  };
}

export function isStrongPassword(password: string): boolean {
  const checks = checkPasswordRules(password);
  return checks.minLength && checks.upper && checks.lower && checks.digit && checks.symbol;
}
