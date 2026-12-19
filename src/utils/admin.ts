export const ADMIN_EMAILS: readonly string[] = [
  '1991luzhang@gmail.com',
  'breachroom2026@gmail.com',
];

export interface AdminCandidateUser {
  email?: string | null;
  emailVerified?: boolean | null;
}

/**
 * UI-only helper to determine whether to show admin controls.
 * All cross-user data access is strictly enforced by Firestore Security Rules (`isAdmin()`).
 */
export function isAdminUser(user: AdminCandidateUser | null | undefined): boolean {
  if (!user || !user.emailVerified || typeof user.email !== 'string') {
    return false;
  }
  return ADMIN_EMAILS.includes(user.email.trim().toLowerCase());
}
