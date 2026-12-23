import crypto from 'crypto';
import type { Request } from 'express';
import type { AuthenticatedUser } from './auth';
import type { ServerConfig } from './config';
import type { LogLevel, StructuredLogger } from './logger';

export type AdminAuditSource = 'server_authoritative' | 'client_reported';

export type AdminAuditOutcome =
  | 'success'
  | 'failure'
  | 'access_denied'
  | 'rate_limited'
  | 'invalid_request';

export type AdminAuditActorType =
  | 'admin_user'
  | 'operator_token'
  | 'non_admin_user'
  | 'unauthenticated';

export type AdminAuditAuthMethod =
  | 'firebase_admin_email'
  | 'metrics_token'
  | 'firebase_user'
  | 'none'
  | 'invalid_token';

export interface VerifiedOperatorContext {
  actorId: string;
  actorType: 'admin_user' | 'operator_token';
  authMethod: 'firebase_admin_email' | 'metrics_token';
  uid: string | null;
}

export const CLIENT_ADMIN_AUDIT_EVENT_TYPES = [
  'admin_dashboard_viewed',
  'admin_dashboard_refreshed',
  'admin_user_detail_viewed',
] as const;

export type ClientAdminAuditEventType = (typeof CLIENT_ADMIN_AUDIT_EVENT_TYPES)[number];

const CLIENT_AUDIT_EVENT_TYPE_SET = new Set<string>(CLIENT_ADMIN_AUDIT_EVENT_TYPES);
const CLIENT_AUDIT_ALLOWED_BODY_KEYS = new Set<string>([
  'eventType',
  'status',
  'sourceMode',
  'targetUid',
  'durationMs',
]);
const CLIENT_AUDIT_ALLOWED_STATUSES = new Set<string>(['success', 'failure', 'access_denied']);
const CLIENT_AUDIT_ALLOWED_SOURCE_MODES = new Set<string>([
  'collection_group',
  'per_user_fallback',
]);
const VALID_TARGET_UID_REGEX = /^[a-zA-Z0-9_-]{2,128}$/;

export const CLIENT_AUDIT_ACTION_MAP: Record<ClientAdminAuditEventType, string> = {
  admin_dashboard_viewed: 'dashboard.view',
  admin_dashboard_refreshed: 'dashboard.refresh',
  admin_user_detail_viewed: 'user_detail.view',
};

export interface ValidatedClientAdminAuditEvent {
  eventType: ClientAdminAuditEventType;
  action: string;
  outcome: 'success' | 'failure' | 'access_denied';
  sourceMode?: 'collection_group' | 'per_user_fallback';
  targetUid?: string;
  clientDurationMs?: number;
}

export type ClientAuditValidationResult =
  | { ok: true; value: ValidatedClientAdminAuditEvent }
  | { ok: false; reason: string; error: string };

function resolvePseudonymizationSecret(config: ServerConfig): string {
  return (
    config.scenarioSealSecret ||
    config.metricsToken ||
    config.firebaseProjectId ||
    'breachroom-admin-audit-fallback'
  );
}

/**
 * Produces a deterministic, non-reversible keyed HMAC pseudonym for logging.
 * Never returns raw Firebase UIDs or emails.
 */
export function pseudonymizeAuditIdentifier(
  rawId: string,
  scope: 'actor' | 'target',
  config: ServerConfig
): string {
  const normalized = rawId.trim();
  const prefix = scope === 'actor' ? 'adm' : 'usr';
  const digest = crypto
    .createHmac('sha256', resolvePseudonymizationSecret(config))
    .update(`breachroom:admin-audit:v1:${scope}:${normalized}`)
    .digest('hex')
    .slice(0, 16);
  return `${prefix}_${digest}`;
}

export function isAllowlistedAdminUser(
  user: AuthenticatedUser | null | undefined,
  config: ServerConfig
): boolean {
  if (!user || !user.uid || user.emailVerified !== true) {
    return false;
  }
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!email) {
    return false;
  }
  return config.adminEmails.some(
    (allowed) => typeof allowed === 'string' && allowed.trim().toLowerCase() === email
  );
}

export function validateClientAdminAuditPayload(raw: unknown): ClientAuditValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      reason: 'invalid_body_type',
      error: 'Invalid audit event payload.',
    };
  }

  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0 || keys.length > CLIENT_AUDIT_ALLOWED_BODY_KEYS.size) {
    return {
      ok: false,
      reason: 'unexpected_fields',
      error: 'Invalid audit event payload.',
    };
  }
  for (const key of keys) {
    if (!CLIENT_AUDIT_ALLOWED_BODY_KEYS.has(key)) {
      return {
        ok: false,
        reason: 'unexpected_fields',
        error: 'Invalid audit event payload.',
      };
    }
  }

  if (typeof obj.eventType !== 'string' || !CLIENT_AUDIT_EVENT_TYPE_SET.has(obj.eventType)) {
    return {
      ok: false,
      reason: 'invalid_event_type',
      error: 'Unsupported audit event type.',
    };
  }
  const eventType = obj.eventType as ClientAdminAuditEventType;

  let outcome: 'success' | 'failure' | 'access_denied' = 'success';
  if (obj.status !== undefined) {
    if (typeof obj.status !== 'string' || !CLIENT_AUDIT_ALLOWED_STATUSES.has(obj.status)) {
      return {
        ok: false,
        reason: 'invalid_status',
        error: 'Invalid audit event status.',
      };
    }
    outcome = obj.status as 'success' | 'failure' | 'access_denied';
  }

  let sourceMode: 'collection_group' | 'per_user_fallback' | undefined;
  if (obj.sourceMode !== undefined) {
    if (eventType === 'admin_user_detail_viewed') {
      return {
        ok: false,
        reason: 'unexpected_source_mode',
        error: 'sourceMode is not valid for this audit event type.',
      };
    }
    if (
      typeof obj.sourceMode !== 'string' ||
      !CLIENT_AUDIT_ALLOWED_SOURCE_MODES.has(obj.sourceMode)
    ) {
      return {
        ok: false,
        reason: 'invalid_source_mode',
        error: 'Invalid sourceMode value.',
      };
    }
    sourceMode = obj.sourceMode as 'collection_group' | 'per_user_fallback';
  }

  let targetUid: string | undefined;
  if (eventType === 'admin_user_detail_viewed') {
    if (typeof obj.targetUid !== 'string' || !VALID_TARGET_UID_REGEX.test(obj.targetUid.trim())) {
      return {
        ok: false,
        reason: 'invalid_target_uid',
        error: 'A valid targetUid is required for user detail audit events.',
      };
    }
    targetUid = obj.targetUid.trim();
  } else if (obj.targetUid !== undefined) {
    return {
      ok: false,
      reason: 'target_uid_not_allowed',
      error: 'targetUid is not allowed for this audit event type.',
    };
  }

  let clientDurationMs: number | undefined;
  if (obj.durationMs !== undefined) {
    if (
      typeof obj.durationMs !== 'number' ||
      !Number.isFinite(obj.durationMs) ||
      obj.durationMs < 0 ||
      obj.durationMs > 300_000
    ) {
      return {
        ok: false,
        reason: 'invalid_duration',
        error: 'Invalid durationMs value.',
      };
    }
    clientDurationMs = Math.round(obj.durationMs);
  }

  return {
    ok: true,
    value: {
      eventType,
      action: CLIENT_AUDIT_ACTION_MAP[eventType],
      outcome,
      ...(sourceMode ? { sourceMode } : {}),
      ...(targetUid ? { targetUid } : {}),
      ...(clientDurationMs !== undefined ? { clientDurationMs } : {}),
    },
  };
}

export interface AdminAuditLogParams {
  level?: LogLevel;
  event: string;
  auditSource: AdminAuditSource;
  action: string;
  outcome: AdminAuditOutcome;
  actorId: string;
  actorType: AdminAuditActorType;
  authMethod: AdminAuditAuthMethod;
  req: Request;
  httpStatus: number;
  durationMs: number;
  reason?: string;
  targetAccountId?: string;
  targetAccountIds?: string[];
  targetAccountCount?: number;
  clientDurationMs?: number;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Emits a Cloud Logging-compatible structured administrator audit event.
 * Never throws so logging failures cannot disrupt API responses or gameplay.
 */
export function emitAdminAuditEvent(
  logger: StructuredLogger,
  params: AdminAuditLogParams
): void {
  try {
    const level: LogLevel =
      params.level ??
      (params.outcome === 'failure'
        ? 'error'
        : params.outcome === 'access_denied' ||
            params.outcome === 'rate_limited' ||
            params.outcome === 'invalid_request'
          ? 'warn'
          : 'info');

    const payload: Record<string, unknown> = {
      auditCategory: 'admin_audit',
      auditSource: params.auditSource,
      action: params.action,
      outcome: params.outcome,
      actorId: params.actorId,
      actorType: params.actorType,
      authMethod: params.authMethod,
      httpMethod: params.req.method,
      httpPath: params.req.path,
      httpStatus: params.httpStatus,
      requestId: params.req.requestId ?? null,
      durationMs: Math.max(0, Math.round(params.durationMs)),
    };

    if (params.reason) {
      payload.reason = params.reason;
    }
    if (params.targetAccountId) {
      payload.targetAccountId = params.targetAccountId;
    }
    if (Array.isArray(params.targetAccountIds) && params.targetAccountIds.length > 0) {
      payload.targetAccountIds = params.targetAccountIds.slice(0, 20);
    }
    if (typeof params.targetAccountCount === 'number' && Number.isFinite(params.targetAccountCount)) {
      payload.targetAccountCount = Math.max(0, Math.round(params.targetAccountCount));
    }
    if (typeof params.clientDurationMs === 'number' && Number.isFinite(params.clientDurationMs)) {
      payload.clientDurationMs = Math.max(0, Math.round(params.clientDurationMs));
    }
    if (params.metadata && Object.keys(params.metadata).length > 0) {
      payload.metadata = params.metadata;
    }

    logger.log(level, params.event, payload);
  } catch {
    // Fail-safe: audit logging errors must never crash requests or UI rendering.
  }
}
