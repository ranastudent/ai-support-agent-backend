import { z } from 'zod';

const email = z
  .string({ error: 'Enter an email address.' })
  .trim()
  .toLowerCase()
  .max(254, 'This email address is too long.')
  .pipe(z.email('Enter a valid email address.'));

export const signupSchema = z.object({
  businessName: z
    .string({ error: 'Enter the name of your business.' })
    .trim()
    .min(1, 'Enter the name of your business.')
    .max(80, 'Use at most 80 characters.'),
  email,
  password: z
    .string({ error: 'Enter a password.' })
    .min(10, 'Use at least 10 characters.')
    .max(128, 'Use at most 128 characters.'),
});

export const loginSchema = z.object({
  email,
  password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(128),
});

export const sessionSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int(),
});

export const accountSchema = z.object({
  user: z.object({ id: z.uuid(), email: z.string() }),
  business: z.object({ id: z.uuid(), name: z.string() }),
});

export type SignupInput = z.output<typeof signupSchema>;
export type LoginInput = z.output<typeof loginSchema>;
export type Account = z.output<typeof accountSchema>;
