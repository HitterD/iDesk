/**
 * Access tokens are stateless JWTs (1 h for users, 8 h for staff). To end them early after a
 * password reset, deactivation or role change, the time of revocation is kept per user and
 * any access token issued before it is refused.
 */
export const ACCESS_REVOKED_KEY_PREFIX = 'auth:access-revoked-at:';
/** Longest access-token lifetime plus margin; after that every earlier token has expired anyway. */
export const ACCESS_REVOCATION_TTL_SECONDS = 9 * 60 * 60;

export const accessRevokedKey = (userId: string) => `${ACCESS_REVOKED_KEY_PREFIX}${userId}`;
