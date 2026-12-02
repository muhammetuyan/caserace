// Rules for a new account password, shared by the reset page and its test.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** Returns the message to show, or null when the new password is acceptable. */
export function newPasswordError(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return `Şifre en az ${PASSWORD_MIN} karakter olmalı.`;
  if (password.length > PASSWORD_MAX) return `Şifre en fazla ${PASSWORD_MAX} karakter olabilir.`;
  if (password !== confirm) return "Şifreler birbiriyle aynı değil.";
  return null;
}
