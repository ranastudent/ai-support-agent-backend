import { z } from 'zod';
import { memberRoleSchema, roleSchema } from '../auth/roles.js';

export const inviteSchema = z.object({
  name: z
    .string({ error: 'Enter the name of the person.' })
    .transform((text) => text.normalize('NFC').replaceAll('\0', '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'Enter the name of the person.').max(60, 'Use at most 60 characters.')),
  role: memberRoleSchema,
});

export const changeMemberSchema = z.object({ role: memberRoleSchema });

export const invitationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: memberRoleSchema,
  expiresAt: z.iso.datetime(),
});

export const newInvitationSchema = invitationSchema.extend({
  token: z.string().describe('For the link. It is shown only once.'),
});

export const teamSchema = z.object({
  members: z.array(
    z.object({
      id: z.uuid(),
      name: z.string().nullable(),
      email: z.string(),
      role: roleSchema,
      joinedAt: z.iso.datetime(),
    }),
  ),
  invitations: z.array(invitationSchema),
});

export type InviteInput = z.output<typeof inviteSchema>;
export type MemberRole = z.output<typeof memberRoleSchema>;
export type InvitationSummary = z.output<typeof invitationSchema>;
export type NewInvitation = z.output<typeof newInvitationSchema>;
export type Team = z.output<typeof teamSchema>;
