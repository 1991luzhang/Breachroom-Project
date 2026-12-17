export function formatCampaignRoomDraftSummary(roomId: number, draft: unknown): string {
  if (!draft || typeof draft !== 'object') return '';
  const d = draft as Record<string, unknown>;
  const lines: string[] = [];

  switch (roomId) {
    case 1: {
      if (typeof d.selectedId === 'string' && d.selectedId) {
        lines.push(`Currently inspected email: ${d.selectedId}`);
      }
      if (d.verdicts && typeof d.verdicts === 'object') {
        const entries = Object.entries(d.verdicts as Record<string, unknown>).filter(([, v]) => Boolean(v));
        if (entries.length > 0) {
          lines.push(`Email verdicts: ${entries.map(([k, v]) => `${k}=${v}`).join(', ')}`);
        }
      }
      if (typeof d.isolatedDomain === 'string' && d.isolatedDomain.trim()) {
        lines.push(`Isolated domain: ${d.isolatedDomain.trim()}`);
      }
      if (typeof d.isolatedSourceMailId === 'string' && d.isolatedSourceMailId) {
        lines.push(`Isolated from email: ${d.isolatedSourceMailId}`);
      }
      if (d.extractedByMail && typeof d.extractedByMail === 'object') {
        const extracted = Object.entries(d.extractedByMail as Record<string, unknown>)
          .filter(([, v]) => Array.isArray(v) && v.length > 0)
          .map(([k, v]) => `${k}: ${(v as unknown[]).join(', ')}`);
        if (extracted.length > 0) {
          lines.push(`Extracted IOCs: ${extracted.join(' | ')}`);
        }
      }
      break;
    }
    case 2: {
      if (d.crackedUsers && typeof d.crackedUsers === 'object') {
        const cracked = Object.entries(d.crackedUsers as Record<string, unknown>)
          .filter(([, v]) => Boolean(v))
          .map(([u, p]) => `${u}=${String(p)}`);
        if (cracked.length > 0) lines.push(`Resolved weak passwords: ${cracked.join(', ')}`);
      }
      if (typeof d.duplicatePasswordInput === 'string' && d.duplicatePasswordInput.trim()) {
        lines.push(`Duplicate password input: ${d.duplicatePasswordInput.trim()}`);
      }
      if (typeof d.selectedAlgo === 'string' && d.selectedAlgo) {
        lines.push(`Selected hashing algorithm: ${d.selectedAlgo}`);
      }
      if (d.perUserSalt !== undefined) lines.push(`Per-user CSPRNG salt: ${Boolean(d.perUserSalt)}`);
      if (d.selectedAlgo === 'bcrypt' && d.bcryptCost !== undefined) {
        lines.push(`bcrypt cost factor: ${d.bcryptCost}`);
      }
      if (d.selectedAlgo === 'argon2id') {
        lines.push(
          `Argon2id params: memory=${d.argon2MemoryMiB ?? '?'}MiB, iterations=${d.argon2Iterations ?? '?'}, parallelism=${d.argon2Parallelism ?? '?'}`
        );
      }
      break;
    }
    case 3: {
      if (Array.isArray(d.rules) && d.rules.length > 0) {
        const ordered = (d.rules as Array<Record<string, unknown>>)
          .map((r, idx) => `#${idx + 1} ${String(r.id ?? '?')}:${String(r.action ?? '?')}`)
          .join(' -> ');
        lines.push(`Current firewall rule order: ${ordered}`);
      }
      break;
    }
    case 4: {
      if (typeof d.selectedId === 'number') lines.push(`Selected packet frame: #${d.selectedId}`);
      if (Array.isArray(d.flagged) && d.flagged.length > 0) {
        lines.push(`Flagged packet frames: ${d.flagged.join(', ')}`);
      }
      if (typeof d.overrideInput === 'string' && d.overrideInput.trim()) {
        lines.push(`Override key input: ${d.overrideInput.trim()}`);
      }
      break;
    }
    case 5: {
      if (typeof d.stage === 'string') lines.push(`Current stage: ${d.stage}`);
      if (typeof d.payloadInput === 'string' && d.payloadInput.trim()) {
        lines.push(`Test SQL payload: ${d.payloadInput.trim()}`);
      }
      if (d.exploitConfirmed !== undefined) {
        lines.push(`Exploit confirmed: ${Boolean(d.exploitConfirmed)}`);
      }
      if (typeof d.selectedPatch === 'string' && d.selectedPatch) {
        lines.push(`Selected code patch: ${d.selectedPatch}`);
      }
      if (d.strictValidation !== undefined) {
        lines.push(`Strict input validation: ${Boolean(d.strictValidation)}`);
      }
      break;
    }
    case 6: {
      if (d.actions && typeof d.actions === 'object') {
        const entries = Object.entries(d.actions as Record<string, unknown>)
          .filter(([, v]) => Boolean(v))
          .map(([k, v]) => `Capture ${k}=${String(v)}`);
        if (entries.length > 0) lines.push(`Triage actions: ${entries.join(', ')}`);
      }
      if (typeof d.pinPrefix === 'string' && d.pinPrefix.trim()) {
        lines.push(`Pinned SPKI/fingerprint input: ${d.pinPrefix.trim()}`);
      }
      break;
    }
    case 7: {
      if (typeof d.activeId === 'string' && d.activeId) lines.push(`Active session: ${d.activeId}`);
      if (Array.isArray(d.revokedIds) && d.revokedIds.length > 0) {
        lines.push(`Revoked sessions: ${d.revokedIds.join(', ')}`);
      }
      if (typeof d.jwtPolicy === 'string') lines.push(`JWT verification policy: ${d.jwtPolicy}`);
      if (d.validateClaims !== undefined) lines.push(`Validate iss/aud/exp: ${Boolean(d.validateClaims)}`);
      if (typeof d.mfaPolicy === 'string') lines.push(`MFA hardening policy: ${d.mfaPolicy}`);
      if (d.rotateCredentials !== undefined) lines.push(`Rotate signing keys & passwords: ${Boolean(d.rotateCredentials)}`);
      break;
    }
    case 8: {
      if (typeof d.selectedNodeId === 'string' && d.selectedNodeId) {
        lines.push(`Inspected host: ${d.selectedNodeId}`);
      }
      if (Array.isArray(d.isolatedIds) && d.isolatedIds.length > 0) {
        lines.push(`Isolated hosts: ${d.isolatedIds.join(', ')}`);
      }
      if (typeof d.shadowCmd === 'string' && d.shadowCmd.trim()) {
        lines.push(`Shadow-copy deletion command input: ${d.shadowCmd.trim()}`);
      }
      if (d.preserveEvidence !== undefined) lines.push(`Preserve forensic memory/logs: ${Boolean(d.preserveEvidence)}`);
      if (d.validateBackups !== undefined) lines.push(`Validate immutable backups: ${Boolean(d.validateBackups)}`);
      break;
    }
    case 9: {
      if (d.blockLinkLocal !== undefined) lines.push(`Block 169.254.0.0/16 & RFC1918: ${Boolean(d.blockLinkLocal)}`);
      if (typeof d.imdsVersion === 'string') lines.push(`EC2 metadata service mode: ${d.imdsVersion}`);
      if (d.revokeCompromisedCreds !== undefined) {
        lines.push(`Revoke compromised temporary STS credentials: ${Boolean(d.revokeCompromisedCreds)}`);
      }
      if (typeof d.iamAction === 'string' && d.iamAction) lines.push(`IAM action selection: ${d.iamAction}`);
      if (typeof d.iamResource === 'string' && d.iamResource) lines.push(`IAM resource scope: ${d.iamResource}`);
      break;
    }
    case 10: {
      if (typeof d.evidenceTab === 'string') lines.push(`Viewed tab: ${d.evidenceTab}`);
      if (typeof d.selectedArtifact === 'string' && d.selectedArtifact) {
        lines.push(`Selected tampered artifact: ${d.selectedArtifact}`);
      }
      if (typeof d.hashPrefixInput === 'string' && d.hashPrefixInput.trim()) {
        lines.push(`SHA-256 prefix input: ${d.hashPrefixInput.trim()}`);
      }
      if (typeof d.c2DomainInput === 'string' && d.c2DomainInput.trim()) {
        lines.push(`Decoded C2 domain input: ${d.c2DomainInput.trim()}`);
      }
      if (d.sinkholeEnabled !== undefined) lines.push(`Sinkhole C2 domain: ${Boolean(d.sinkholeEnabled)}`);
      if (d.rotatePipelineSecrets !== undefined) lines.push(`Rotate CI/CD signing secrets: ${Boolean(d.rotatePipelineSecrets)}`);
      if (d.rebuildAffectedDeployments !== undefined) {
        lines.push(`Rebuild affected deployments: ${Boolean(d.rebuildAffectedDeployments)}`);
      }
      break;
    }
    default:
      break;
  }

  return lines.join('\n').slice(0, 2000);
}
