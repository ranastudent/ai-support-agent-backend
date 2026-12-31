import { z } from 'zod';

/** From the fewest rights to the most. Each role may do all that the ones before it may do. */
const ROLES = ['staff', 'manager', 'owner'] as const;

export const roleSchema = z.enum(ROLES);
export type Role = z.output<typeof roleSchema>;

/** The owner cannot be invited, and a business has only one. */
export const memberRoleSchema = z.enum(['manager', 'staff'], 'Choose a role.');

export const mayAct = (role: Role, needed: Role): boolean =>
  ROLES.indexOf(role) >= ROLES.indexOf(needed);
