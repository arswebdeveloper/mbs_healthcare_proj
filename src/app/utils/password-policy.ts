export interface PasswordPolicyCheck {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  valid: boolean;
}

export function evaluatePasswordPolicy(password: string): PasswordPolicyCheck {
  const pw = password || '';
  const minLength = pw.length >= 8;
  const hasUpper = /[A-Z]/.test(pw);
  const hasLower = /[a-z]/.test(pw);
  const hasNumber = /[0-9]/.test(pw);
  const hasSpecial = /[^A-Za-z0-9]/.test(pw);
  return {
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    hasSpecial,
    valid: minLength && hasUpper && hasLower && hasNumber && hasSpecial,
  };
}
