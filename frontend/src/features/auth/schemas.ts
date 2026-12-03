import { z } from 'zod';

const email = z.string().trim().min(1, 'Enter your email address.').email('Enter a valid email address.').max(254);

/** Mirrors the server's main rules so most problems show before submitting. */
export const newPassword = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((v) => !/^\d+$/.test(v), 'Use letters as well as numbers.');

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.'),
});
export type LoginValues = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  full_name: z.string().trim().min(1, 'Enter your name.').max(150, 'Use at most 150 characters.'),
  email,
  password: newPassword,
});
export type RegisterValues = z.infer<typeof registerSchema>;

export const forgotSchema = z.object({ email });
export type ForgotValues = z.infer<typeof forgotSchema>;

export const resetSchema = z
  .object({ password: newPassword, confirm: z.string().min(1, 'Repeat the new password.') })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords don’t match.' });
export type ResetValues = z.infer<typeof resetSchema>;
