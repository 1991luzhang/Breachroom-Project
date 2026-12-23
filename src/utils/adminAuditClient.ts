export type ClientAdminAuditStatus = 'success' | 'failure' | 'access_denied';

export type ClientAdminAuditEvent =
  | {
      eventType: 'admin_dashboard_viewed' | 'admin_dashboard_refreshed';
      status: ClientAdminAuditStatus;
      sourceMode?: 'collection_group' | 'per_user_fallback';
      durationMs?: number;
    }
  | {
      eventType: 'admin_user_detail_viewed';
      status: ClientAdminAuditStatus;
      targetUid: string;
      durationMs?: number;
    };

export type AdminAuditTokenResolver = () => Promise<string | null>;

const ADMIN_AUDIT_TIMEOUT_MS = 5_000;

/**
 * Best-effort, fire-and-forget reporter for client-observed Admin Activity dashboard actions.
 * - Never sends email addresses, display names, or private user content.
 * - Never throws or rejects so audit logging failures cannot disrupt the UI or gameplay.
 * - Server derives administrator identity exclusively from the verified Firebase ID token.
 */
export async function reportAdminAuditEvent(
  event: ClientAdminAuditEvent,
  resolveToken?: AdminAuditTokenResolver
): Promise<void> {
  if (typeof fetch !== 'function' || typeof resolveToken !== 'function') {
    return;
  }

  let token: string | null = null;
  try {
    token = await resolveToken();
  } catch {
    return;
  }

  if (!token || typeof token !== 'string' || !token.trim()) {
    return;
  }

  const sanitizedDurationMs =
    typeof event.durationMs === 'number' && Number.isFinite(event.durationMs)
      ? Math.min(300_000, Math.max(0, Math.round(event.durationMs)))
      : undefined;

  const body: Record<string, unknown> = {
    eventType: event.eventType,
    status: event.status,
  };

  if (sanitizedDurationMs !== undefined) {
    body.durationMs = sanitizedDurationMs;
  }

  if (event.eventType === 'admin_user_detail_viewed') {
    const trimmedUid = typeof event.targetUid === 'string' ? event.targetUid.trim() : '';
    if (!trimmedUid) return;
    body.targetUid = trimmedUid;
  } else if (event.sourceMode === 'collection_group' || event.sourceMode === 'per_user_fallback') {
    body.sourceMode = event.sourceMode;
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore abort errors
        }
      }, ADMIN_AUDIT_TIMEOUT_MS)
    : null;

  try {
    await fetch('/api/admin/audit-events', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token.trim()}`,
      },
      body: JSON.stringify(body),
      keepalive: true,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    // Fail-safe: logging failures must never affect admin UI or gameplay.
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
