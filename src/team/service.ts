import type { AccessTokens } from '../auth/tokens.js';
import { createInvitationToken, hashRefreshToken } from '../auth/tokens.js';
import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';
import type { Invitation } from '../generated/prisma/client.js';
import { HttpError } from '../http/errors.js';
import { addDays } from '../lib/dates.js';
import type { InvitationSummary, InviteInput, MemberRole, NewInvitation, Team } from './schemas.js';

/** With the owner and the invitations that wait. */
export const MAX_TEAM = 10;
const INVITATION_DAYS = 7;

const notFound = () => new HttpError(404, 'member_not_found', 'This person is not in your team.');

/** Who may open the dashboard of a business. Only the owner uses this. */
export function createTeamService(database: Database, accessTokens: Pick<AccessTokens, 'forget'>) {
  return {
    get(tenantId: string): Promise<Team> {
      return withTenant(database, tenantId, async (tx) => {
        const users = await tx.user.findMany({ orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
        const invitations = await tx.invitation.findMany({
          where: { expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'asc' },
        });
        return {
          members: users.map(({ id, name, email, role, createdAt }) => ({
            id,
            name,
            email,
            role,
            joinedAt: createdAt.toISOString(),
          })),
          invitations: invitations.map(toSummary),
        };
      });
    },

    /** The app sends no email, so the owner gives the link to the person. */
    invite(tenantId: string, { name, role }: InviteInput): Promise<NewInvitation> {
      return withTenant(database, tenantId, async (tx) => {
        const now = new Date();
        await tx.invitation.deleteMany({ where: { expiresAt: { lte: now } } });
        if ((await tx.user.count()) + (await tx.invitation.count()) >= MAX_TEAM) {
          const message = `A team can have ${MAX_TEAM} people. Remove one first.`;
          throw new HttpError(409, 'team_full', message);
        }
        const token = createInvitationToken(tenantId);
        const expiresAt = addDays(now, INVITATION_DAYS);
        const invitation = await tx.invitation.create({
          data: { tenantId, name, role, expiresAt, tokenHash: hashRefreshToken(token) },
        });
        return { ...toSummary(invitation), token };
      });
    },

    async cancelInvitation(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.invitation.deleteMany({ where: { id } }),
      );
      if (count === 0) throw notFound();
    },

    async changeRole(tenantId: string, id: string, role: MemberRole): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.user.updateMany({ where: { id, role: { not: 'owner' } }, data: { role } }),
      );
      if (count === 0) throw notFound();
      accessTokens.forget(id, role);
    },

    /** Logs the member out everywhere. What they wrote to customers stays. */
    async remove(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.user.deleteMany({ where: { id, role: { not: 'owner' } } }),
      );
      if (count === 0) throw notFound();
      accessTokens.forget(id, null);
    },
  };
}

export type TeamService = ReturnType<typeof createTeamService>;

const toSummary = ({ id, name, role, expiresAt }: Invitation): InvitationSummary => ({
  id,
  name,
  // The database allows no invitation for an owner.
  role: role as MemberRole,
  expiresAt: expiresAt.toISOString(),
});
