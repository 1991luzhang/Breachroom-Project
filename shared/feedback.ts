export const FEEDBACK_CONTACT_EMAIL = 'breachroom2026@gmail.com';
export const APP_VERSION = '1.0.0';

export const BUG_REPORT_SUBJECT_PREFIX = '[Breachroom Bug Report]';
export const FEATURE_REQUEST_SUBJECT_PREFIX = '[Breachroom Feature Request]';
export const FEEDBACK_DAILY_LIMIT_MESSAGE =
  'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.';

export type FeedbackKind = 'bug' | 'feature';

export interface FeedbackDiagnostics {
  appVersion: string;
  currentPage: string;
  mode: string;
  roomOrChallengeId: string;
  browser: string;
  os: string;
  timestamp: string;
}

export interface BugReportSubmission {
  kind: 'bug';
  title: string;
  description: string;
  stepsToReproduce: string;
  expectedBehavior: string;
  actualBehavior: string;
  replyEmail?: string;
  diagnostics: FeedbackDiagnostics;
  website?: string;
  formElapsedMs?: number;
}

export interface FeatureRequestSubmission {
  kind: 'feature';
  title: string;
  description: string;
  usefulness: string;
  replyEmail?: string;
  website?: string;
  formElapsedMs?: number;
}

export type FeedbackSubmissionPayload = BugReportSubmission | FeatureRequestSubmission;

export interface FeedbackStatusResponse {
  directDeliveryEnabled: boolean;
  dailyLimitReached?: boolean;
  contactEmail: string;
}

export interface FeedbackSubmitSuccessResponse {
  ok: true;
  delivered: true;
  messageId: string;
  subject: string;
}

export interface FeedbackSubmitErrorResponse {
  ok?: false;
  delivered: false;
  dailyLimitReached?: boolean;
  fallbackMode?: 'mailto';
  error: string;
  retryAfterSeconds?: number;
}

export const FEEDBACK_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  descriptionMin: 10,
  descriptionMax: 2500,
  stepsToReproduceMin: 5,
  stepsToReproduceMax: 2000,
  expectedBehaviorMax: 1500,
  actualBehaviorMax: 1500,
  usefulnessMin: 5,
  usefulnessMax: 1500,
  replyEmailMax: 254,
  diagnosticFieldMax: 160,
  maxUrlsInBody: 5,
  maxMailtoBodyChars: 1650,
} as const;

export function stripSingleLineControls(value: string): string {
  return value.replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function buildFeedbackSubject(kind: FeedbackKind, title: string): string {
  const prefix = kind === 'bug' ? BUG_REPORT_SUBJECT_PREFIX : FEATURE_REQUEST_SUBJECT_PREFIX;
  const cleanTitle = stripSingleLineControls(title).slice(0, FEEDBACK_LIMITS.titleMax);
  return cleanTitle ? `${prefix} ${cleanTitle}` : prefix;
}

export function formatFeedbackPlainText(payload: FeedbackSubmissionPayload): string {
  const lines: string[] = [];

  if (payload.kind === 'bug') {
    lines.push('Breachroom Bug Report');
    lines.push('=====================');
    lines.push(`Title: ${stripSingleLineControls(payload.title)}`);
    if (payload.replyEmail?.trim()) {
      lines.push(`Reply Email: ${stripSingleLineControls(payload.replyEmail)}`);
    }
    lines.push('');
    lines.push('Description:');
    lines.push(payload.description.trim());
    lines.push('');
    lines.push('Steps to Reproduce:');
    lines.push(payload.stepsToReproduce.trim());
    lines.push('');
    lines.push('Expected Behavior:');
    lines.push(payload.expectedBehavior.trim() || 'Not specified');
    lines.push('');
    lines.push('Actual Behavior:');
    lines.push(payload.actualBehavior.trim() || 'Not specified');
    lines.push('');
    lines.push('Diagnostic Information (Non-Sensitive):');
    lines.push(`- Application Version: ${payload.diagnostics.appVersion}`);
    lines.push(`- Current Page: ${payload.diagnostics.currentPage}`);
    lines.push(`- Mode: ${payload.diagnostics.mode}`);
    lines.push(`- Room / Challenge ID: ${payload.diagnostics.roomOrChallengeId}`);
    lines.push(`- Browser: ${payload.diagnostics.browser}`);
    lines.push(`- Operating System: ${payload.diagnostics.os}`);
    lines.push(`- Timestamp (UTC): ${payload.diagnostics.timestamp}`);
  } else {
    lines.push('Breachroom Feature Request');
    lines.push('==========================');
    lines.push(`Title: ${stripSingleLineControls(payload.title)}`);
    if (payload.replyEmail?.trim()) {
      lines.push(`Reply Email: ${stripSingleLineControls(payload.replyEmail)}`);
    }
    lines.push('');
    lines.push('Feature Description:');
    lines.push(payload.description.trim());
    lines.push('');
    lines.push('Why This Feature Would Be Useful:');
    lines.push(payload.usefulness.trim());
  }

  return lines.join('\n');
}

export function buildFeedbackMailtoHref(payload: FeedbackSubmissionPayload): string {
  const subject = buildFeedbackSubject(payload.kind, payload.title);
  let body = formatFeedbackPlainText(payload);
  if (body.length > FEEDBACK_LIMITS.maxMailtoBodyChars) {
    body = `${body.slice(0, FEEDBACK_LIMITS.maxMailtoBodyChars - 45).trimEnd()}\n\n[Truncated for email client URI length]`;
  }
  return `mailto:${FEEDBACK_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
