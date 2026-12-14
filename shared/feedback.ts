export const FEEDBACK_CONTACT_EMAIL = 'breachroom2026@gmail.com';
export const APP_VERSION = '1.0.0';

export const BUG_REPORT_SUBJECT_PREFIX = '[Breachroom Bug Report]';
export const FEATURE_REQUEST_SUBJECT_PREFIX = '[Breachroom Feature Request]';
export const GENERAL_FEEDBACK_SUBJECT_PREFIX = '[Breachroom Feedback]';
export const FEEDBACK_DAILY_LIMIT_MESSAGE =
  'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.';

export type FeedbackKind = 'bug' | 'feature' | 'general';

export const FEEDBACK_EXPERIENCE_MODES = [
  'Training Academy',
  'Dynamic Challenge',
  'Campaign',
  'Overall Experience',
] as const;

export type FeedbackExperienceMode = (typeof FEEDBACK_EXPERIENCE_MODES)[number];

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

export interface GeneralFeedbackSubmission {
  kind: 'general';
  rating?: number | null;
  mode: FeedbackExperienceMode;
  liked?: string;
  improve?: string;
  replyEmail?: string;
  appVersion?: string;
  timestamp?: string;
  website?: string;
  formElapsedMs?: number;
}

export type FeedbackSubmissionPayload =
  | BugReportSubmission
  | FeatureRequestSubmission
  | GeneralFeedbackSubmission;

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
  generalCommentMax: 1500,
  generalMeaningfulMinChars: 3,
  replyEmailMax: 254,
  diagnosticFieldMax: 160,
  maxUrlsInBody: 5,
  maxMailtoBodyChars: 1650,
} as const;

export function stripSingleLineControls(value: string): string {
  return value.replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isFeedbackExperienceMode(value: unknown): value is FeedbackExperienceMode {
  return (
    typeof value === 'string' &&
    (FEEDBACK_EXPERIENCE_MODES as readonly string[]).includes(value)
  );
}

export function resolveDefaultFeedbackExperienceMode(contextMode?: string): FeedbackExperienceMode {
  const normalized = (contextMode || '').trim().toLowerCase();
  if (normalized.includes('campaign')) return 'Campaign';
  if (normalized.includes('academy')) return 'Training Academy';
  if (normalized.includes('dynamic')) return 'Dynamic Challenge';
  return 'Overall Experience';
}

export function hasMeaningfulFeedbackText(value: string | undefined | null): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < FEEDBACK_LIMITS.generalMeaningfulMinChars) return false;
  const alphanumericMatches = trimmed.match(/[\p{L}\p{N}]/gu);
  return Boolean(
    alphanumericMatches && alphanumericMatches.length >= FEEDBACK_LIMITS.generalMeaningfulMinChars
  );
}

export function buildFeedbackSubject(kind: FeedbackKind, title: string): string {
  const prefix =
    kind === 'bug'
      ? BUG_REPORT_SUBJECT_PREFIX
      : kind === 'feature'
        ? FEATURE_REQUEST_SUBJECT_PREFIX
        : GENERAL_FEEDBACK_SUBJECT_PREFIX;
  const cleanTitle = stripSingleLineControls(title).slice(0, FEEDBACK_LIMITS.titleMax);
  return cleanTitle ? `${prefix} ${cleanTitle}` : prefix;
}

export function getFeedbackSubmissionSubject(payload: FeedbackSubmissionPayload): string {
  if (payload.kind === 'general') {
    const ratingSuffix =
      typeof payload.rating === 'number' && payload.rating >= 1 && payload.rating <= 5
        ? ` (${payload.rating}/5)`
        : '';
    return buildFeedbackSubject('general', `${payload.mode}${ratingSuffix}`);
  }
  return buildFeedbackSubject(payload.kind, payload.title);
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
  } else if (payload.kind === 'feature') {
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
  } else {
    const hasRating =
      typeof payload.rating === 'number' &&
      Number.isInteger(payload.rating) &&
      payload.rating >= 1 &&
      payload.rating <= 5;
    const ratingLabel = hasRating
      ? `${payload.rating} / 5 ${payload.rating === 1 ? 'star' : 'stars'}`
      : 'Not provided';
    const appVersion = stripSingleLineControls(payload.appVersion || APP_VERSION) || APP_VERSION;
    const timestamp =
      typeof payload.timestamp === 'string' && payload.timestamp.trim()
        ? stripSingleLineControls(payload.timestamp)
        : new Date().toISOString();

    lines.push('Breachroom General Feedback');
    lines.push('===========================');
    lines.push('Category: Share Feedback');
    lines.push(`Overall Rating: ${ratingLabel}`);
    lines.push(`Selected Mode: ${stripSingleLineControls(payload.mode)}`);
    if (payload.replyEmail?.trim()) {
      lines.push(`Reply Email: ${stripSingleLineControls(payload.replyEmail)}`);
    }
    lines.push('');
    lines.push('What did you like?:');
    lines.push(payload.liked?.trim() || 'Not provided');
    lines.push('');
    lines.push('What could we improve?:');
    lines.push(payload.improve?.trim() || 'Not provided');
    lines.push('');
    lines.push('Submission Details:');
    lines.push(`- Application Version: ${appVersion}`);
    lines.push(`- Timestamp (UTC): ${timestamp}`);
  }

  return lines.join('\n');
}

export function buildFeedbackMailtoHref(payload: FeedbackSubmissionPayload): string {
  const subject = getFeedbackSubmissionSubject(payload);
  let body = formatFeedbackPlainText(payload);
  if (body.length > FEEDBACK_LIMITS.maxMailtoBodyChars) {
    body = `${body.slice(0, FEEDBACK_LIMITS.maxMailtoBodyChars - 45).trimEnd()}\n\n[Truncated for email client URI length]`;
  }
  return `mailto:${FEEDBACK_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
