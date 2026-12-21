/**
 * Best-effort detection and redaction of sensitive user-supplied content before
 * transmission to Google Gemini or inclusion in application logs.
 *
 * IMPORTANT: Automated pattern-based redaction is a defense-in-depth safeguard
 * only and cannot guarantee detection of every form of confidential, proprietary,
 * or personally identifiable information.
 */

export interface SensitiveRedactionResult {
  redacted: string;
  redactionCount: number;
  categories: string[];
}

interface RedactionRule {
  category: string;
  pattern: RegExp;
  replacement: string | ((...args: string[]) => string);
}

const REDACTION_RULES: readonly RedactionRule[] = [
  // Multi-line PEM private key blocks
  {
    category: 'private_key',
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  // Connection strings with embedded credentials (postgres://user:pass@host, etc.)
  {
    category: 'connection_string',
    pattern: /\b((?:postgres|postgresql|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|ftp|sftp|https?):\/\/)([^:\s/@]+):([^@\s/]+)@/gi,
    replacement: '$1[REDACTED_CREDENTIALS]@',
  },
  // Google / Firebase API keys
  {
    category: 'api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // OpenAI / Anthropic / Stripe / Resend / SendGrid API keys
  {
    category: 'api_key',
    pattern:
      /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|re_[A-Za-z0-9_]{16,}|SG\.[A-Za-z0-9._-]{20,})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // GitHub personal access tokens / fine-grained PATs
  {
    category: 'api_key',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // AWS Access Key IDs
  {
    category: 'cloud_credential',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  // Slack tokens
  {
    category: 'api_key',
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // JWTs (header.payload.signature)
  {
    category: 'auth_token',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  // Breachroom internal signed tokens (sealed scenarios / eligibility tokens)
  {
    category: 'auth_token',
    pattern: /\b(?:brs1|bre1)\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  // Authorization Bearer / Basic headers or inline bearer tokens
  {
    category: 'auth_token',
    pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: '$1 [REDACTED_TOKEN]',
  },
  // Key/value credential assignments (password=..., api_key: ..., secret="...", etc.)
  {
    category: 'credential_assignment',
    pattern:
      /\b(password|passwd|pwd|passphrase|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|session[_-]?token|private[_-]?key|aws[_-]?secret[_-]?access[_-]?key)\s*([:=])\s*(?:"([^"\r\n]{2,200})"|'([^'\r\n]{2,200})'|([^\s,;)}\]]{3,200}))/gi,
    replacement: '$1$2[REDACTED]',
  },
  // Natural language credential phrasing ("my password is ...", "api key is ...")
  {
    category: 'credential_assignment',
    pattern:
      /\b(my\s+(?:password|passphrase|api\s*key|secret|access\s*token|auth\s*token)\s+is\s+)([^\s,;)\r\n]{3,160})/gi,
    replacement: '$1[REDACTED]',
  },
  // Personal email addresses in user-supplied messages/notes/drafts
  {
    category: 'email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
];

/**
 * Applies best-effort redaction to untrusted user-supplied text before sending
 * it to Google Gemini. Should ONLY be applied to user-authored text (question,
 * user history turns, opted-in notes, opted-in answer draft) and NOT to
 * server-owned fictional challenge evidence artifacts.
 */
export function redactSensitiveUserContent(input: string): SensitiveRedactionResult {
  if (!input || typeof input !== 'string') {
    return { redacted: '', redactionCount: 0, categories: [] };
  }

  let text = input;
  let redactionCount = 0;
  const matchedCategories = new Set<string>();

  for (const rule of REDACTION_RULES) {
    // Reset lastIndex for stateful global RegExps
    rule.pattern.lastIndex = 0;
    let matchesInRule = 0;
    text = text.replace(rule.pattern, (...args: unknown[]) => {
      matchesInRule += 1;
      if (typeof rule.replacement === 'function') {
        return rule.replacement(...(args as string[]));
      }
      // Expand $1, $2 capture groups cleanly when using string replacements
      return rule.replacement.replace(/\$(\d+)/g, (_m, idxStr: string) => {
        const idx = Number(idxStr);
        const cap = args[idx];
        return typeof cap === 'string' ? cap : '';
      });
    });
    if (matchesInRule > 0) {
      redactionCount += matchesInRule;
      matchedCategories.add(rule.category);
    }
  }

  return {
    redacted: text,
    redactionCount,
    categories: Array.from(matchedCategories),
  };
}
