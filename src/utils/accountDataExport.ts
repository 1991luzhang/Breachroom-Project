import { fetchJsonWithTimeout, isAbortError, isTimeoutError } from './fetchWithTimeout';

const ACCOUNT_EXPORT_TIMEOUT_MS = 25_000;
const EXPORT_FILENAME_PATTERN = /^breachroom-data-export-\d{4}-\d{2}-\d{2}\.json$/;

export interface DownloadPersonalDataOptions {
  expectedUid: string;
  getIdToken: () => Promise<string | null>;
  isSessionActive?: () => boolean;
  signal?: AbortSignal;
  triggerBrowserDownload?: (jsonText: string, filename: string) => void;
}

export interface DownloadPersonalDataResult {
  downloaded: boolean;
  filename: string | null;
}

export function extractExportFilename(
  contentDisposition: string | null,
  exportedAtIso?: string | null
): string {
  if (typeof contentDisposition === 'string' && contentDisposition.trim()) {
    const match = contentDisposition.match(/filename="?([^";\r\n]+)"?/i);
    if (match && match[1]) {
      const candidate = match[1].trim();
      if (EXPORT_FILENAME_PATTERN.test(candidate)) {
        return candidate;
      }
    }
  }

  const parsedMs = typeof exportedAtIso === 'string' ? Date.parse(exportedAtIso) : NaN;
  const iso = Number.isFinite(parsedMs)
    ? new Date(parsedMs).toISOString()
    : new Date().toISOString();
  return `breachroom-data-export-${iso.slice(0, 10)}.json`;
}

export function triggerJsonBlobDownload(jsonText: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('File download is only supported in a browser environment.');
  }
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.className = 'hidden';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore URL revocation errors
      }
    }, 1000);
  }
}

export async function downloadPersonalDataExport(
  options: DownloadPersonalDataOptions
): Promise<DownloadPersonalDataResult> {
  if (!options.expectedUid) {
    throw new Error('Sign in to download your personal data.');
  }

  const token = await options.getIdToken();
  if (options.signal?.aborted) {
    return { downloaded: false, filename: null };
  }
  if (options.isSessionActive && !options.isSessionActive()) {
    return { downloaded: false, filename: null };
  }
  if (!token) {
    throw new Error('Your sign-in session has expired. Please sign in again to download your data.');
  }

  let response: Response;
  let data: Record<string, unknown> | null;
  let parseError: Error | null;

  try {
    const result = await fetchJsonWithTimeout<Record<string, unknown>>('/api/account/export', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: options.signal,
      timeoutMs: ACCOUNT_EXPORT_TIMEOUT_MS,
      timeoutMessage:
        'Preparing your personal data export timed out. Please check your connection and try again.',
      skipGuestEligibilityHeader: true,
    });
    response = result.response;
    data = result.data;
    parseError = result.parseError;
  } catch (err) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { downloaded: false, filename: null };
    }
    if (isTimeoutError(err)) {
      throw new Error(err.message);
    }
    throw new Error(
      'Unable to reach the server to download your personal data. Please check your connection and try again.'
    );
  }

  if (options.signal?.aborted || (options.isSessionActive && !options.isSessionActive())) {
    return { downloaded: false, filename: null };
  }

  if (!response.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error.trim()
        : response.status === 401
          ? 'Authentication is required to download your personal data. Please sign in again.'
          : response.status === 429
            ? 'Too many personal data export requests. Please wait a moment before trying again.'
            : 'Unable to prepare your personal data export right now. Please try again.';
    throw new Error(serverMessage);
  }

  if (parseError || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(
      'Received an invalid or incomplete export response from the server. Please try again.'
    );
  }

  const metadata =
    data.exportMetadata && typeof data.exportMetadata === 'object' && !Array.isArray(data.exportMetadata)
      ? (data.exportMetadata as Record<string, unknown>)
      : null;
  const account =
    data.account && typeof data.account === 'object' && !Array.isArray(data.account)
      ? (data.account as Record<string, unknown>)
      : null;

  if (
    !metadata ||
    typeof metadata.schemaVersion !== 'string' ||
    typeof metadata.exportedAt !== 'string' ||
    !account ||
    account.uid !== options.expectedUid
  ) {
    throw new Error(
      'Unable to verify the integrity of your personal data export. Please try again.'
    );
  }

  const filename = extractExportFilename(
    response.headers.get('Content-Disposition'),
    metadata.exportedAt
  );
  const formattedJson = `${JSON.stringify(data, null, 2)}\n`;
  const trigger = options.triggerBrowserDownload ?? triggerJsonBlobDownload;
  trigger(formattedJson, filename);

  return {
    downloaded: true,
    filename,
  };
}
