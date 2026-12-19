// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCampaignRoomHints,
  getCampaignRoomSolutionAnalysis,
} from '../../server/campaignSolutions';
import { verifyCampaignRoomSolution } from '../../server/campaignSpecs';
import { ROOMS } from '../../src/data/levels';
import { createCampaignFetchHandler } from '../helpers/campaignApiMock';
import { RoomWorkspace } from '../../src/components/RoomWorkspace';
import { Room01Phishing } from '../../src/components/puzzles/Room01Phishing';
import { Room02Hashing } from '../../src/components/puzzles/Room02Hashing';
import { Room03Firewall } from '../../src/components/puzzles/Room03Firewall';
import { Room04PacketForensics } from '../../src/components/puzzles/Room04PacketForensics';
import { Room05SqlInjection } from '../../src/components/puzzles/Room05SqlInjection';
import { Room06DnsTls } from '../../src/components/puzzles/Room06DnsTls';
import { Room07JwtMfa } from '../../src/components/puzzles/Room07JwtMfa';
import { Room08Ransomware } from '../../src/components/puzzles/Room08Ransomware';
import { Room09CloudSsrf } from '../../src/components/puzzles/Room09CloudSsrf';
import { Room10SupplyChain } from '../../src/components/puzzles/Room10SupplyChain';
import type { PuzzleVerifyResult } from '../../src/types/game';

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: null,
    idToken: null,
    getFreshToken: async () => null,
    signInWithGoogle: vi.fn(),
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    signOutUser: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const FORBIDDEN_FEEDBACK_PATTERNS: RegExp[] = [
  /\bcorrelate\b/i,
  /\bcorroborate\b/i,
  /\binspect\b/i,
  /\breview\b/i,
  /\bcompare\b/i,
  /\bcheck\b/i,
  /\bdecode\s+the\b/i,
  /\bsbom\s+tab\b/i,
  /\bruntime\s*&\s*dns\b/i,
  /\bunencrypted\s+traffic\b/i,
  /\bsec-std-204\b/i,
  /\bdedicated\s+password\s+kdf\b/i,
  /\bsalting\s+must\s+be\s+enabled\b/i,
  /\biss,\s*aud\b/i,
  /\bphishing-resistant\b/i,
  /\bpin\s+an\s+explicit\b/i,
  /\benable\s+(?:egress|strict|refresh-token)\b/i,
  /\brotate\s+compromised\b/i,
  /\bschedule\s+trusted\b/i,
  /\bheaderless\s+get\b/i,
  /\bdns-rebinding\b/i,
  /\bleast\s+privilege\b/i,
  /\bprepared\s+statement\b/i,
  /\bparameterized\b/i,
  /\brecovered\s+from\b/i,
  /\bapply\s+least\b/i,
  /\bfirst\s+\d+\s+hex\b/i,
  /\benter\s+at\s+least\b/i,
  /\brnicrosoft\b/i,
  /\bpaypa1-verify\.org\b.*sso/i,
  /\bgate-7492\b/i,
  /\bvssadmin\b/i,
  /\b7c4a8d09\b/i,
  /\bauth-helper\b/i,
  /\bexfil-vault\b/i,
  /\bfido2\b/i,
  /\bimdsv2\b/i,
  /\b19\s*mib\b/i,
  /\b46\s*mib\b/i,
  /\bcost\s*>=\s*12\b/i,
];

function assertNeutralFeedback(reason: string | undefined, context: string) {
  expect(reason, `${context}: expected failure reason`).toBeTruthy();
  const text = reason as string;
  for (const pattern of FORBIDDEN_FEEDBACK_PATTERNS) {
    expect(text, `${context}: leaked investigative/remediation hint matching ${pattern}: "${text}"`).not.toMatch(
      pattern
    );
  }
}

function createServerBackedVerifier(roomId: number) {
  return vi.fn(async (solution: Record<string, unknown>): Promise<PuzzleVerifyResult> => {
    const verdict = verifyCampaignRoomSolution(roomId, solution);
    if (verdict.valid) {
      return { ok: true, evaluationTrace: verdict.evaluationTrace };
    }
    return {
      ok: false,
      error: verdict.reason,
      penaltyApplied: true,
      evaluationTrace: verdict.evaluationTrace,
    };
  });
}

describe('Campaign Failed-Submission Feedback Leakage & Parity Regression Suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
    const campaignMock = createCampaignFetchHandler();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await campaignMock.handle(input, init);
        if (res) return res;
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('enforces strict neutral failed-submission feedback across all 10 rooms in server/campaignSpecs.ts', () => {
    const failingCases: Array<{ roomId: number; label: string; solution: Record<string, unknown>; exact?: string }> = [
      // Room 1
      {
        roomId: 1,
        label: 'Room 1 missing verdicts',
        solution: { isolatedDomain: '' },
        exact: 'Email classifications are missing.',
      },
      {
        roomId: 1,
        label: 'Room 1 wrong classifications',
        solution: {
          verdicts: { 'mail-1': 'safe', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
          isolatedDomain: 'rnicrosoft-sso.com',
        },
        exact: 'One or more email classifications are incorrect.',
      },
      {
        roomId: 1,
        label: 'Room 1 missing domain',
        solution: {
          verdicts: { 'mail-1': 'phishing', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
          isolatedDomain: '',
        },
        exact: 'No domain IOC has been extracted yet.',
      },
      {
        roomId: 1,
        label: 'Room 1 wrong domain',
        solution: {
          verdicts: { 'mail-1': 'phishing', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
          isolatedDomain: 'acme-invoices.co',
        },
        exact: 'The selected domain "acme-invoices.co" is incorrect.',
      },

      // Room 2
      {
        roomId: 2,
        label: 'Room 2 missing password',
        solution: { duplicatePassword: '', algorithm: 'argon2id', perUserSalt: true },
        exact: 'No shared password has been entered yet.',
      },
      {
        roomId: 2,
        label: 'Room 2 wrong password',
        solution: { duplicatePassword: 'admin', algorithm: 'argon2id', perUserSalt: true },
        exact: 'The submitted shared password is incorrect.',
      },
      {
        roomId: 2,
        label: 'Room 2 weak algorithm',
        solution: { duplicatePassword: 'password', algorithm: 'sha256', perUserSalt: true },
        exact: 'The selected password hashing algorithm does not meet policy requirements.',
      },
      {
        roomId: 2,
        label: 'Room 2 missing salt',
        solution: { duplicatePassword: 'password', algorithm: 'argon2id', perUserSalt: false },
        exact: 'The salt configuration does not meet policy requirements.',
      },
      {
        roomId: 2,
        label: 'Room 2 low bcrypt cost',
        solution: { duplicatePassword: 'password', algorithm: 'bcrypt', perUserSalt: true, bcryptCost: 10 },
        exact: 'The configured bcrypt cost factor does not meet policy requirements.',
      },
      {
        roomId: 2,
        label: 'Room 2 weak Argon2id params',
        solution: {
          duplicatePassword: 'password',
          algorithm: 'argon2id',
          perUserSalt: true,
          argon2MemoryMiB: 8,
          argon2Iterations: 1,
          argon2Parallelism: 1,
        },
        exact: 'The configured Argon2id parameters do not meet policy requirements.',
      },

      // Room 3
      {
        roomId: 3,
        label: 'Room 3 failing firewall policy',
        solution: {
          rules: [
            { id: 'r-any', action: 'ALLOW' },
            { id: 'r-https', action: 'ALLOW' },
            { id: 'r-ssh-vpn', action: 'ALLOW' },
            { id: 'r-smb', action: 'ALLOW' },
            { id: 'r-catchall', action: 'DENY' },
          ],
        },
        exact: 'The firewall policy failed one or more traffic simulation checks.',
      },

      // Room 4
      {
        roomId: 4,
        label: 'Room 4 no flagged frames',
        solution: { flaggedFrameIds: [], overrideKey: '' },
        exact: 'No packet frames have been flagged yet.',
      },
      {
        roomId: 4,
        label: 'Room 4 wrong flagged frames',
        solution: { flaggedFrameIds: [1, 2], overrideKey: 'GATE-7492' },
        exact: 'The flagged frame selection is incomplete or incorrect.',
      },
      {
        roomId: 4,
        label: 'Room 4 missing override key',
        solution: { flaggedFrameIds: [5, 6], overrideKey: '' },
        exact: 'No override key has been entered yet.',
      },
      {
        roomId: 4,
        label: 'Room 4 wrong override key',
        solution: { flaggedFrameIds: [5, 6], overrideKey: 'GATE-0000' },
        exact: 'The submitted override key is incorrect.',
      },

      // Room 5
      {
        roomId: 5,
        label: 'Room 5 missing stage 1 payload',
        solution: { exploitPayload: '', selectedPatch: 'prepared' },
        exact: 'A verified Stage 1 payload is required before submitting.',
      },
      {
        roomId: 5,
        label: 'Room 5 non-bypass stage 1 payload',
        solution: { exploitPayload: "j.miller' OR '1'='1", selectedPatch: 'prepared' },
        exact: 'The submitted input did not produce an authentication bypass.',
      },
      {
        roomId: 5,
        label: 'Room 5 broken status filter patch',
        solution: { exploitPayload: "' OR '1'='1", selectedPatch: 'prepared_missing_status' },
        exact: 'The selected query implementation does not satisfy the required authentication behavior.',
      },
      {
        roomId: 5,
        label: 'Room 5 insecure patch',
        solution: { exploitPayload: "' OR '1'='1", selectedPatch: 'escape' },
        exact: 'The selected query implementation does not adequately remediate the vulnerability.',
      },

      // Room 6
      {
        roomId: 6,
        label: 'Room 6 missing actions',
        solution: { pinPrefix: '' },
        exact: 'Tunnel capture actions are missing.',
      },
      {
        roomId: 6,
        label: 'Room 6 wrong capture actions',
        solution: { actions: { A: 'pin_trust', B: 'reject_cert', C: 'quarantine_dns' }, pinPrefix: '7c4a8d09' },
        exact: 'One or more capture response actions are incorrect.',
      },
      {
        roomId: 6,
        label: 'Room 6 missing pin',
        solution: { actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' }, pinPrefix: '' },
        exact: 'No SHA-256 certificate fingerprint prefix has been entered yet.',
      },
      {
        roomId: 6,
        label: 'Room 6 short pin',
        solution: { actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' }, pinPrefix: '7c4a' },
        exact: 'The submitted SHA-256 certificate fingerprint prefix is too short.',
      },
      {
        roomId: 6,
        label: 'Room 6 wrong pin',
        solution: { actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' }, pinPrefix: 'd41d8cd9' },
        exact: 'The submitted SHA-256 certificate fingerprint prefix is incorrect.',
      },

      // Room 7
      {
        roomId: 7,
        label: 'Room 7 no revocations',
        solution: { revokedIds: [] },
        exact: 'No active sessions have been revoked yet.',
      },
      {
        roomId: 7,
        label: 'Room 7 wrong revocations',
        solution: { revokedIds: ['sess-1'] },
        exact: 'The revoked session selection is incomplete or incorrect.',
      },
      {
        roomId: 7,
        label: 'Room 7 honor_header JWT policy',
        solution: { revokedIds: ['sess-2', 'sess-3'], jwtPolicy: 'honor_header' },
        exact: 'The selected JWT signature verification policy is insecure.',
      },
      {
        roomId: 7,
        label: 'Room 7 strict_hs256 JWT policy',
        solution: { revokedIds: ['sess-2', 'sess-3'], jwtPolicy: 'strict_hs256' },
        exact: 'The selected JWT signature verification policy is incompatible with this environment.',
      },
      {
        roomId: 7,
        label: 'Room 7 disabled claim validation',
        solution: { revokedIds: ['sess-2', 'sess-3'], jwtPolicy: 'strict_rs256_es256', validateClaims: false },
        exact: 'The JWT claim validation setting is insufficient.',
      },
      {
        roomId: 7,
        label: 'Room 7 insufficient MFA policy',
        solution: {
          revokedIds: ['sess-2', 'sess-3'],
          jwtPolicy: 'strict_rs256_es256',
          validateClaims: true,
          mfaPolicy: 'number_match',
        },
        exact: 'The selected enterprise MFA policy is insufficient.',
      },
      {
        roomId: 7,
        label: 'Room 7 missing credential rotation',
        solution: {
          revokedIds: ['sess-2', 'sess-3'],
          jwtPolicy: 'strict_rs256_es256',
          validateClaims: true,
          mfaPolicy: 'fido2_webauthn',
          rotateCredentials: false,
        },
        exact: 'The session and credential containment configuration is incomplete.',
      },

      // Room 8
      {
        roomId: 8,
        label: 'Room 8 no hosts isolated',
        solution: { isolatedIds: [] },
        exact: 'No hosts have been isolated yet.',
      },
      {
        roomId: 8,
        label: 'Room 8 wrong host isolation',
        solution: { isolatedIds: ['ws04', 'webdmz'] },
        exact: 'The host isolation selection is incomplete or incorrect.',
      },
      {
        roomId: 8,
        label: 'Room 8 missing shadow utility',
        solution: { isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'], shadowCmd: '' },
        exact: 'No shadow-copy deletion utility has been selected yet.',
      },
      {
        roomId: 8,
        label: 'Room 8 wrong shadow utility',
        solution: { isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'], shadowCmd: 'certutil' },
        exact: 'The selected shadow-copy deletion utility is incorrect.',
      },
      {
        roomId: 8,
        label: 'Room 8 incomplete operational safeguards',
        solution: {
          isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
          shadowCmd: 'vssadmin',
          preserveEvidence: true,
          validateBackups: false,
        },
        exact: 'The selected operational response safeguards are incomplete.',
      },

      // Room 9
      {
        roomId: 9,
        label: 'Room 9 missing egress block',
        solution: { blockLinkLocal: false, imdsVersion: 'v2', revokeCompromisedCreds: true, iamAction: 's3_get', iamResource: 'specific_bucket' },
        exact: 'The outbound SSRF egress configuration is insufficient.',
      },
      {
        roomId: 9,
        label: 'Room 9 IMDSv1',
        solution: { blockLinkLocal: true, imdsVersion: 'v1', revokeCompromisedCreds: true, iamAction: 's3_get', iamResource: 'specific_bucket' },
        exact: 'The instance metadata configuration is insecure.',
      },
      {
        roomId: 9,
        label: 'Room 9 missing credential revocation',
        solution: { blockLinkLocal: true, imdsVersion: 'v2', revokeCompromisedCreds: false, iamAction: 's3_get', iamResource: 'specific_bucket' },
        exact: 'Active credential containment is incomplete.',
      },
      {
        roomId: 9,
        label: 'Room 9 overly permissive IAM',
        solution: { blockLinkLocal: true, imdsVersion: 'v2', revokeCompromisedCreds: true, iamAction: 'wildcard', iamResource: 'specific_bucket' },
        exact: 'The IAM role policy is overly permissive.',
      },

      // Room 10
      {
        roomId: 10,
        label: 'Room 10 missing artifact',
        solution: { selectedArtifact: '' },
        exact: 'No build artifact has been selected yet.',
      },
      {
        roomId: 10,
        label: 'Room 10 wrong artifact',
        solution: { selectedArtifact: 'pino-logger-9.1.0.tgz' },
        exact: 'The selected build artifact is incorrect.',
      },
      {
        roomId: 10,
        label: 'Room 10 missing hash prefix',
        solution: { selectedArtifact: 'auth-helper-2.4.1.tgz', hashPrefix: '' },
        exact: 'No artifact SHA-256 checksum prefix has been entered yet.',
      },
      {
        roomId: 10,
        label: 'Room 10 wrong hash prefix',
        solution: { selectedArtifact: 'auth-helper-2.4.1.tgz', hashPrefix: 'deadbeef' },
        exact: 'The submitted artifact SHA-256 checksum prefix is incorrect.',
      },
      {
        roomId: 10,
        label: 'Room 10 missing C2 domain',
        solution: { selectedArtifact: 'auth-helper-2.4.1.tgz', hashPrefix: '9f8e7d', c2Domain: '' },
        exact: 'No C2 exfiltration domain has been entered yet.',
      },
      {
        roomId: 10,
        label: 'Room 10 wrong C2 domain',
        solution: { selectedArtifact: 'auth-helper-2.4.1.tgz', hashPrefix: '9f8e7d', c2Domain: 'wrong.example' },
        exact: 'The submitted C2 domain "wrong.example" is incorrect.',
      },
      {
        roomId: 10,
        label: 'Room 10 incomplete containment',
        solution: {
          selectedArtifact: 'auth-helper-2.4.1.tgz',
          hashPrefix: '9f8e7d',
          c2Domain: 'exfil-vault.badc2.net',
          sinkholeEnabled: true,
          rotatePipelineSecrets: false,
          rebuildAffectedDeployments: false,
        },
        exact: 'The selected containment measures do not fully address the compromise.',
      },
    ];

    for (const tc of failingCases) {
      const verdict = verifyCampaignRoomSolution(tc.roomId, tc.solution);
      expect(verdict.valid, tc.label).toBe(false);
      assertNeutralFeedback(verdict.reason, tc.label);
      if (tc.exact) {
        expect(verdict.reason, tc.label).toBe(tc.exact);
      }
    }
  });

  it('produces identical neutral failure feedback in guest and authenticated modes across all 10 rooms', async () => {
    // Room 01: wrong email classifications
    {
      const expected = 'One or more email classifications are incorrect.';
      const triggerRoom1 = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
        fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
        fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
        fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
        fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
        fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
        fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
        fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
      };

      const g = render(<Room01Phishing onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(1)} />);
      triggerRoom1();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room01Phishing onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(1)} />);
      triggerRoom1();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 02: wrong password
    {
      const expected = 'The submitted shared password is incorrect.';
      const triggerRoom2 = () => {
        fireEvent.change(screen.getByPlaceholderText(/Enter cracked shared password/i), {
          target: { value: 'wrongpass' },
        });
        fireEvent.click(screen.getByRole('button', { name: /Rotate Credentials & Unlock Door/i }));
      };

      const g = render(<Room02Hashing onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(2)} />);
      triggerRoom2();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room02Hashing onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(2)} />);
      triggerRoom2();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 03: failing firewall policy preserves live traffic simulation output AND shows neutral error in both modes
    {
      const expected = 'The firewall policy failed one or more traffic simulation checks.';
      const g = render(<Room03Firewall onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(3)} />);
      fireEvent.click(screen.getByRole('button', { name: /Test Traffic Flow/i }));
      expect(await screen.findByText(expected)).toBeInTheDocument();
      expect(screen.getByText(/Packet Simulation Trace/i)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room03Firewall onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(3)} />);
      fireEvent.click(screen.getByRole('button', { name: /Test Traffic Flow/i }));
      expect(await screen.findByText(expected)).toBeInTheDocument();
      expect(screen.getByText(/Packet Simulation Trace/i)).toBeInTheDocument();
      a.unmount();
    }

    // Room 04: wrong override key
    {
      const expected = 'The submitted override key is incorrect.';
      const triggerRoom4 = () => {
        const flagButtons = screen.getAllByRole('button', { name: 'Flag Anomaly' });
        fireEvent.click(flagButtons[4]); // Frame #5
        fireEvent.click(flagButtons[5]); // Frame #6
        fireEvent.change(screen.getByLabelText(/Leaked Override Key/i), { target: { value: 'GATE-0000' } });
        fireEvent.click(screen.getByRole('button', { name: /Seal Wiretap & Unlock Door/i }));
      };

      const g = render(<Room04PacketForensics onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(4)} />);
      triggerRoom4();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room04PacketForensics onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(4)} />);
      triggerRoom4();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 05: Stage 1 SQL simulation output preserved; Stage 2 insecure patch produces identical neutral error
    {
      const expected = 'The selected query implementation does not adequately remediate the vulnerability.';
      const triggerRoom5 = () => {
        const input = screen.getByLabelText(/Login Form Input/i);
        fireEvent.change(input, { target: { value: "' OR '1'='1" } });
        fireEvent.click(screen.getByRole('button', { name: /Execute Sandbox Query/i }));
        expect(screen.getByText(/Simulated Query Execution Result/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Deploy Patch & Unlock Door/i }));
      };

      const g = render(<Room05SqlInjection onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(5)} />);
      triggerRoom5();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room05SqlInjection onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(5)} />);
      triggerRoom5();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 06: wrong capture actions
    {
      const expected = 'One or more capture response actions are incorrect.';
      const triggerRoom6 = () => {
        fireEvent.click(screen.getAllByRole('button', { name: /Pin & Trust Tunnel/ })[0]);
        fireEvent.click(screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })[1]);
        fireEvent.click(screen.getAllByRole('button', { name: 'Quarantine Poisoned DNS' })[2]);
        fireEvent.click(screen.getByRole('button', { name: 'Establish Trusted Tunnel' }));
      };

      const g = render(<Room06DnsTls onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(6)} />);
      triggerRoom6();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room06DnsTls onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(6)} />);
      triggerRoom6();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 07: insufficient MFA policy after correct session revocations and JWT policy
    {
      const expected = 'The selected enterprise MFA policy is insufficient.';
      const triggerRoom7 = () => {
        const revokeBtns = screen.getAllByRole('button', { name: 'Revoke' });
        fireEvent.click(revokeBtns[1]); // sess-2
        fireEvent.click(revokeBtns[2]); // sess-3
        fireEvent.click(screen.getByRole('button', { name: /Strict RS256 JWKS Allowlist/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply Identity Lockdown' }));
      };

      const g = render(<Room07JwtMfa onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(7)} />);
      triggerRoom7();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room07JwtMfa onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(7)} />);
      triggerRoom7();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 08: incomplete operational safeguards
    {
      const expected = 'The selected operational response safeguards are incomplete.';
      const triggerRoom8 = () => {
        const isolateBtns = screen.getAllByRole('button', { name: 'Isolate Host' });
        fireEvent.click(isolateBtns[0]);
        fireEvent.click(isolateBtns[1]);
        fireEvent.click(isolateBtns[2]);
        fireEvent.click(isolateBtns[3]);
        fireEvent.click(screen.getByRole('button', { name: 'vssadmin.exe' }));
        fireEvent.click(screen.getByRole('button', { name: /Execute Network Containment/i }));
      };

      const g = render(<Room08Ransomware onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(8)} />);
      triggerRoom8();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room08Ransomware onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(8)} />);
      triggerRoom8();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 09: insecure IMDS configuration after enabling egress block
    {
      const expected = 'The instance metadata configuration is insecure.';
      const triggerRoom9 = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Permitted' }));
        fireEvent.click(screen.getByRole('button', { name: /Deploy Cloud Hardening & Unlock/i }));
      };

      const g = render(<Room09CloudSsrf onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(9)} />);
      triggerRoom9();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room09CloudSsrf onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(9)} />);
      triggerRoom9();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }

    // Room 10: incomplete containment measures
    {
      const expected = 'The selected containment measures do not fully address the compromise.';
      const triggerRoom10 = () => {
        fireEvent.click(screen.getByText('auth-helper-2.4.1.tgz'));
        fireEvent.change(screen.getByPlaceholderText('e.g. 3a7c9e'), { target: { value: '9f8e7d' } });
        fireEvent.change(screen.getByPlaceholderText('Decoded domain...'), {
          target: { value: 'exfil-vault.badc2.net' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
        fireEvent.click(screen.getByRole('button', { name: /Seal Core Vault & Escape/i }));
      };

      const g = render(<Room10SupplyChain onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(10)} />);
      triggerRoom10();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      g.unmount();

      const a = render(<Room10SupplyChain onSolve={vi.fn()} onVerifySolution={createServerBackedVerifier(10)} />);
      triggerRoom10();
      expect(await screen.findByText(expected)).toBeInTheDocument();
      a.unmount();
    }
  });

  it('does not render unrevealed hints or Solution & Analysis prematurely in active Campaign rooms', () => {
    for (const roomId of [1, 5, 7, 10]) {
      const room = ROOMS.find((r) => r.id === roomId)!;
      const { unmount } = render(
        <RoomWorkspace
          room={room}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={() => []}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      );

      const hints = getCampaignRoomHints(roomId, 3);
      const solutionAnalysis = getCampaignRoomSolutionAnalysis(roomId)!;
      for (const hint of hints) {
        expect(screen.queryByText(hint), `Room ${roomId} rendered unrevealed hint prematurely`).not.toBeInTheDocument();
      }
      expect(
        screen.queryByText(solutionAnalysis.incidentSummary),
        `Room ${roomId} rendered incidentSummary prematurely`
      ).not.toBeInTheDocument();
      if (solutionAnalysis.rootCause) {
        expect(
          screen.queryByText(solutionAnalysis.rootCause),
          `Room ${roomId} rendered rootCause prematurely`
        ).not.toBeInTheDocument();
      }
      if (solutionAnalysis.stepByStepSolution[0]) {
        expect(
          screen.queryByText(solutionAnalysis.stepByStepSolution[0]),
          `Room ${roomId} rendered stepByStepSolution prematurely`
        ).not.toBeInTheDocument();
      }
      expect(
        screen.queryByText(/Solution & Analysis/i),
        `Room ${roomId} rendered Solution & Analysis heading prematurely`
      ).not.toBeInTheDocument();

      unmount();
    }
  });
});
