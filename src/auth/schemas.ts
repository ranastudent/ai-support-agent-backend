import { z } from 'zod';
import { memberRoleSchema, roleSchema } from './roles.js';

export const emailSchema = z
  .string({ error: 'Enter an email address.' })
  .trim()
  .toLowerCase()
  .max(254, 'This email address is too long.')
  .pipe(z.email('Enter a valid email address.'));

const businessName = z
  .string({ error: 'Enter the name of your business.' })
  .trim()
  .min(1, 'Enter the name of your business.')
  .max(80, 'Use at most 80 characters.');

const newPassword = z
  .string({ error: 'Enter a password.' })
  .min(10, 'Use at least 10 characters.')
  .max(128, 'Use at most 128 characters.');

export const signupSchema = z.object({
  businessName,
  email: emailSchema,
  password: newPassword,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(128),
});

const credential = z
  .string({ error: 'The Google login is missing.' })
  .min(1, 'The Google login is missing.');

export const googleLoginSchema = z.object({ credential, businessName: businessName.optional() });
const invitationToken = z
  .string({ error: 'The link is not complete.' })
  .max(200, 'The link is not complete.');

export const invitationQuerySchema = z.object({ token: invitationToken });
export const invitationInfoSchema = z.object({
  businessName: z.string(),
  name: z.string(),
  role: memberRoleSchema,
});
export const joinSchema = z.object({
  token: invitationToken,
  email: emailSchema,
  password: newPassword,
});
export const googleJoinSchema = z.object({ token: invitationToken, credential });

export const googleLinkSchema = z.object({ credential });

export const sessionSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int(),
});

export const accountSchema = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string().nullable(),
    role: roleSchema,
    emailVerified: z.boolean(),
    hasGoogle: z.boolean(),
    hasPassword: z.boolean(),
  }),
  business: z.object({ id: z.uuid(), name: z.string() }),
});

export type JoinInput = z.output<typeof joinSchema>;
export type InvitationInfo = z.output<typeof invitationInfoSchema>;
export type SignupInput = z.output<typeof signupSchema>;
export type LoginInput = z.output<typeof loginSchema>;
export type Account = z.output<typeof accountSchema>;
