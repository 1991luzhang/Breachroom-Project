import { Fragment, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { TutorCitationTarget } from '../types/game';

interface TutorMarkdownProps {
  text: string;
  knownArtifactIds?: string[];
  onCiteEvidence?: (target: TutorCitationTarget) => void;
}

type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'code'; lang: string; code: string };

const SAFE_EXTERNAL_URL_RE = /^https?:\/\/[^\s)]+$/i;
const CITATION_TOKEN_RE = /\[([a-zA-Z0-9_-]{2,48})(?::[Ll](\d{1,5}))?\](?!\()/;

function parseBlocks(markdown: string): BlockNode[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (supports unclosed blocks while streaming)
    const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].match(/^```\s*$/)) {
        i += 1;
      }
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Blockquotes (styled without thick left accent borders per design standard)
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (coalesce contiguous non-special lines)
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !lines[i].startsWith('>') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

function isLikelyArtifactId(
  id: string,
  hasLineNumber: boolean,
  knownArtifactSet: Set<string> | null
): boolean {
  if (knownArtifactSet && knownArtifactSet.size > 0) {
    return knownArtifactSet.has(id);
  }
  return hasLineNumber || /[-_\d]/.test(id);
}

function renderInlineNodes(
  input: string,
  knownArtifactSet: Set<string> | null,
  onCiteEvidence?: (target: TutorCitationTarget) => void,
  keyPrefix = 'in'
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let remaining = input;
  let step = 0;

  while (remaining.length > 0) {
    // 1. Inline code: `...`
    const codeIdx = remaining.search(/`[^`]+`/);
    // 2. Markdown link: [label](url)
    const linkIdx = remaining.search(/\[([^\]]+)\]\(([^)]+)\)/);
    // 3. Bold: **...**
    const boldIdx = remaining.search(/\*\*[^*]+\*\*/);
    // 4. Italic: *...* (not **)
    const italicIdx = remaining.search(/(?<!\*)\*(?!\*)[^*\n]+(?<!\*)\*(?!\*)/);
    // 5. Evidence citation: [ev-1] or [ev-1:L14]
    const citeIdx = remaining.search(CITATION_TOKEN_RE);

    const candidates = [
      { kind: 'code', idx: codeIdx },
      { kind: 'link', idx: linkIdx },
      { kind: 'bold', idx: boldIdx },
      { kind: 'italic', idx: italicIdx },
      { kind: 'cite', idx: citeIdx },
    ]
      .filter((c) => c.idx !== -1)
      .sort((a, b) => a.idx - b.idx);

    if (candidates.length === 0) {
      nodes.push(<Fragment key={`${keyPrefix}-t-${step}`}>{remaining}</Fragment>);
      break;
    }

    const earliest = candidates[0];
    if (earliest.idx > 0) {
      nodes.push(
        <Fragment key={`${keyPrefix}-pre-${step}`}>
          {remaining.slice(0, earliest.idx)}
        </Fragment>
      );
      remaining = remaining.slice(earliest.idx);
      step += 1;
    }

    if (earliest.kind === 'code') {
      const m = remaining.match(/^`([^`]+)`/);
      if (m) {
        nodes.push(
          <code
            key={`${keyPrefix}-code-${step}`}
            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[12px] text-sky-800 dark:text-sky-200 break-words"
          >
            {m[1]}
          </code>
        );
        remaining = remaining.slice(m[0].length);
        step += 1;
        continue;
      }
    } else if (earliest.kind === 'link') {
      const m = remaining.match(/^\[([^\]]+)\]\(([^)]+)\)/);
      if (m) {
        const label = m[1];
        const href = m[2].trim();
        if (SAFE_EXTERNAL_URL_RE.test(href)) {
          nodes.push(
            <a
              key={`${keyPrefix}-link-${step}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-200 underline underline-offset-2"
            >
              <span>{label}</span>
              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
            </a>
          );
        } else {
          // Neutralize javascript:, data:, or non-http(s) links safely as plain text
          nodes.push(<Fragment key={`${keyPrefix}-unsafe-${step}`}>{label}</Fragment>);
        }
        remaining = remaining.slice(m[0].length);
        step += 1;
        continue;
      }
    } else if (earliest.kind === 'bold') {
      const m = remaining.match(/^\*\*([^*]+)\*\*/);
      if (m) {
        nodes.push(
          <strong
            key={`${keyPrefix}-b-${step}`}
            className="font-semibold text-slate-950 dark:text-slate-50"
          >
            {renderInlineNodes(m[1], knownArtifactSet, onCiteEvidence, `${keyPrefix}-b-${step}`)}
          </strong>
        );
        remaining = remaining.slice(m[0].length);
        step += 1;
        continue;
      }
    } else if (earliest.kind === 'italic') {
      const m = remaining.match(/^\*([^*\n]+)\*/);
      if (m) {
        nodes.push(
          <em key={`${keyPrefix}-i-${step}`} className="italic text-slate-800 dark:text-slate-200">
            {renderInlineNodes(m[1], knownArtifactSet, onCiteEvidence, `${keyPrefix}-i-${step}`)}
          </em>
        );
        remaining = remaining.slice(m[0].length);
        step += 1;
        continue;
      }
    } else if (earliest.kind === 'cite') {
      const m = remaining.match(
        /^\[([a-zA-Z0-9_-]{2,48})(?::[Ll](\d{1,5}))?\](?!\()/
      );
      if (m) {
        const artifactId = m[1];
        const lineNumber = m[2] ? Number.parseInt(m[2], 10) : undefined;
        const validLine =
          typeof lineNumber === 'number' && Number.isInteger(lineNumber) && lineNumber >= 1
            ? lineNumber
            : undefined;
        if (onCiteEvidence && isLikelyArtifactId(artifactId, Boolean(validLine), knownArtifactSet)) {
          const label = validLine ? `${artifactId}:L${validLine}` : artifactId;
          nodes.push(
            <button
              key={`${keyPrefix}-cite-${step}`}
              type="button"
              onClick={() =>
                onCiteEvidence({
                  artifactId,
                  ...(validLine ? { lineNumber: validLine } : {}),
                })
              }
              title={`Jump to evidence ${label}`}
              className="inline-flex items-center mx-0.5 px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 border border-sky-300 dark:border-sky-500/40 text-sky-800 dark:text-sky-300 font-mono text-[12px] tabular-nums transition-colors align-baseline"
            >
              {label}
            </button>
          );
        } else {
          nodes.push(<Fragment key={`${keyPrefix}-cite-txt-${step}`}>{m[0]}</Fragment>);
        }
        remaining = remaining.slice(m[0].length);
        step += 1;
        continue;
      }
    }

    // Fallback advance by 1 character if no regex matched at index 0
    nodes.push(<Fragment key={`${keyPrefix}-ch-${step}`}>{remaining[0]}</Fragment>);
    remaining = remaining.slice(1);
    step += 1;
  }

  return nodes;
}

function CodeBlockCard({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted frames
    }
  };

  return (
    <div className="my-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-400">
        <span>{lang || 'snippet'}</span>
        <button
          type="button"
          aria-label="Copy code block"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[12px] leading-relaxed font-mono text-slate-900 dark:text-slate-100 whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function TutorMarkdown({
  text,
  knownArtifactIds,
  onCiteEvidence,
}: TutorMarkdownProps) {
  const blocks = parseBlocks(text || '');
  const knownSet =
    knownArtifactIds && knownArtifactIds.length > 0 ? new Set(knownArtifactIds) : null;

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200 break-words">
      {blocks.map((block, idx) => {
        const k = `blk-${idx}`;
        switch (block.type) {
          case 'heading': {
            const cls =
              block.level === 1
                ? 'text-base font-bold text-slate-950 dark:text-slate-50 pt-1'
                : block.level === 2
                  ? 'text-sm font-semibold text-slate-900 dark:text-slate-100 pt-1'
                  : 'text-xs font-semibold text-sky-700 dark:text-sky-300 pt-0.5';
            return (
              <p key={k} className={cls}>
                {renderInlineNodes(block.text, knownSet, onCiteEvidence, k)}
              </p>
            );
          }
          case 'paragraph':
            return (
              <p key={k} className="whitespace-pre-wrap">
                {renderInlineNodes(block.text, knownSet, onCiteEvidence, k)}
              </p>
            );
          case 'ul':
            return (
              <ul key={k} className="space-y-1 pl-5 list-disc text-slate-800 dark:text-slate-200">
                {block.items.map((item, j) => (
                  <li key={`${k}-li-${j}`}>
                    {renderInlineNodes(item, knownSet, onCiteEvidence, `${k}-li-${j}`)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={k} className="space-y-1 pl-5 list-decimal text-slate-800 dark:text-slate-200">
                {block.items.map((item, j) => (
                  <li key={`${k}-li-${j}`}>
                    {renderInlineNodes(item, knownSet, onCiteEvidence, `${k}-li-${j}`)}
                  </li>
                ))}
              </ol>
            );
          case 'blockquote':
            return (
              <blockquote
                key={k}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/75 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 space-y-1"
              >
                {block.lines.map((qLine, j) => (
                  <p key={`${k}-q-${j}`}>
                    {renderInlineNodes(qLine, knownSet, onCiteEvidence, `${k}-q-${j}`)}
                  </p>
                ))}
              </blockquote>
            );
          case 'code':
            return <CodeBlockCard key={k} lang={block.lang} code={block.code} />;
        }
      })}
    </div>
  );
}
