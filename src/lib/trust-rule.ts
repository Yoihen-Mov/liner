/**
 * When a member's ratings start counting toward public averages (albums, tracks, Discover's
 * Highest rated). Their ratings always show on their own profile and to people who follow them;
 * this only decides whether they move the public numbers, so a batch of new accounts can't.
 *
 * Kept free of imports so db.ts can use it in its one-time data update without a circular import.
 */
export const TRUST_DAYS = 2;
export const TRUST_LOGS = 3;

/**
 * SQL that's true when the member in row `u` counts: not suspended, not excluded by a moderator
 * after a rating burst, and either a moderator or at least TRUST_DAYS old with TRUST_LOGS logs.
 */
export const trustedSql = (u: string) =>
  `(${u}.suspended_at IS NULL AND ${u}.trust_revoked = 0 AND (${u}.role = 'moderator' OR (
     ${u}.created_at <= datetime('now', '-${TRUST_DAYS} days')
     AND (SELECT COUNT(*) FROM logs l WHERE l.user_id = ${u}.id) >= ${TRUST_LOGS})))`;
