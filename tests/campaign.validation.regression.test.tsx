// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeCampaignDomain,
  normalizeCampaignPassword,
  normalizeHexFingerprint,
  normalizeOverrideKey,
} from '../shared/campaignNormalization';
import { verifyCampaignRoomSolution } from '../server/campaignSpecs';
import { getAllAcademyChallenges } from '../server/academy';
import { gradeAcademySubmission } from '../server/academy/grader';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { Room01Phishing } from '../src/components/puzzles/Room01Phishing';
import { Room06DnsTls } from '../src/components/puzzles/Room06DnsTls';
import { Room08Ransomware } from '../src/components/puzzles/Room08Ransomware';
import { Room10SupplyChain } from '../src/components/puzzles/Room10SupplyChain';
import type { AcademyChallengePublic, AcademyChallengeSummary } from '../shared/academy';
import { createServerBackedPuzzleVerifier } from './helpers/campaignApiMock';

vi.mock('../src/contexts/AuthContext', () => ({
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

describe('Campaign Mode Room 1 & Cross-Room Validation Regression Suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('normalizes domains, hex fingerprints, passwords, and override keys identically across frontend & backend', () => {
    // Domain normalization edge cases
    const variants = [
      'rnicrosoft-sso.com',
      '  RNICROSOFT-SSO.COM  ',
      'rnicrosoft-sso.com.',
      'https://RNICROSOFT-SSO.COM/oauth2/verify?foo=1',
      'hxxps://rnicrosoft-sso[.]com/login',
      '\u200Brnicrosoft-sso.com\uFEFF',
      '"rnicrosoft-sso.com"',
    ];
    for (const raw of variants) {
      expect(normalizeCampaignDomain(raw)).toBe('rnicrosoft-sso.com');
      const res = verifyCampaignRoomSolution(1, {
        verdicts: {
          'mail-1': 'phishing',
          'mail-2': 'safe',
          'mail-3': 'phishing',
          'mail-4': 'phishing',
        },
        isolatedDomain: raw,
      });
      expect(res.valid).toBe(true);
    }

    // Room 10 C2 domain normalization
    expect(
      verifyCampaignRoomSolution(10, {
        selectedArtifact: 'auth-helper-2.4.1.tgz',
        hashPrefix: 'SHA-256: 9F:8E:7D:6C',
        c2Domain: 'https://EXFIL-VAULT.BADC2.NET./beacon',
        sinkholeEnabled: true,
        rotatePipelineSecrets: true,
        rebuildAffectedDeployments: true,
      }).valid
    ).toBe(true);

    // Room 6 SHA-256 fingerprint normalization (colons, spaces, sha256: prefix)
    expect(normalizeHexFingerprint('SHA-256: 7C:4A:8D:09')).toBe('7c4a8d09');
    expect(
      verifyCampaignRoomSolution(6, {
        actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
        pinPrefix: 'sha256: 7C:4A:8D:09',
      }).valid
    ).toBe(true);

    // Room 2 & Room 4 normalization
    expect(normalizeCampaignPassword('  PASSWORD\u200B ')).toBe('password');
    expect(normalizeOverrideKey(' "gate - 7492" ')).toBe('GATE-7492');
    expect(
      verifyCampaignRoomSolution(4, {
        flaggedFrameIds: [5, 6],
        overrideKey: '  gate-7492 ',
      }).valid
    ).toBe(true);
  });

  it('distinguishes missing extraction from incorrect extraction in Room 1 UI and backend', async () => {
    const baseVerdicts = {
      'mail-1': 'phishing',
      'mail-2': 'safe',
      'mail-3': 'phishing',
      'mail-4': 'phishing',
    };

    const missingBackend = verifyCampaignRoomSolution(1, {
      verdicts: baseVerdicts,
      isolatedDomain: '',
    });
    expect(missingBackend.valid).toBe(false);
    expect(missingBackend.reason).toMatch(/no domain IOC has been extracted yet/i);

    const wrongBackend = verifyCampaignRoomSolution(1, {
      verdicts: baseVerdicts,
      isolatedDomain: 'paypa1-verify.org',
    });
    expect(wrongBackend.valid).toBe(false);
    expect(wrongBackend.reason).toBe('The selected domain "paypa1-verify.org" is incorrect.');
    expect(wrongBackend.reason).not.toMatch(/Message 01|Email #1|rnicrosoft/i);

    // Reproduce UI flow: classify all 4 emails without extracting any domain -> missing extraction message
    const onSolve = vi.fn();
    const onMistake = vi.fn();
    render(<Room01Phishing onSolve={onSolve} onMistake={onMistake} onVerifySolution={createServerBackedPuzzleVerifier(1, onMistake)} />);

    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    expect(await screen.findByText(/no domain IOC has been extracted yet/i)).toBeInTheDocument();
    expect(onSolve).not.toHaveBeenCalled();

    // Extract from Message 04 (wrong email) -> incorrect extraction message naming paypa1-verify.org
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    expect(
      await screen.findByText('The selected domain "paypa1-verify.org" is incorrect.')
    ).toBeInTheDocument();

    // Now extract from Message 01 -> switch to rnicrosoft-sso.com and solve cleanly
    fireEvent.click(screen.getByText('Action Required: Corporate SSO Password Expiring in 2 Hours'));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    expect(screen.getByRole('button', { name: /M01: rnicrosoft-sso\.com/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /M04: paypa1-verify\.org/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 2 });
    });
  });

  it('prevents stale state on rapid Extract + Verify clicks and prevents double-submission races in Room 1', async () => {
    let resolveVerify!: (val: { ok: boolean }) => void;
    const onVerifySolution = vi.fn().mockImplementation(
      () =>
        new Promise<{ ok: boolean }>((resolve) => {
          resolveVerify = resolve;
        })
    );
    const onSolve = vi.fn();

    render(<Room01Phishing onSolve={onSolve} onVerifySolution={onVerifySolution} />);

    // Classify all 4 emails
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    // Go back to Message 01 and fire Extract + double Verify back-to-back synchronously
    fireEvent.click(screen.getByText('Action Required: Corporate SSO Password Expiring in 2 Hours'));
    const extractBtn = screen.getByRole('button', { name: 'Extract Domain IOC' });
    const verifyBtn = screen.getByRole('button', { name: 'Verify & Unlock Door' });

    fireEvent.click(extractBtn);
    fireEvent.click(verifyBtn);
    fireEvent.click(verifyBtn);

    // Must submit the freshly extracted domain (never stale '') and only fire ONCE
    expect(onVerifySolution).toHaveBeenCalledTimes(1);
    expect(onVerifySolution.mock.calls[0][0]).toEqual({
      verdicts: {
        'mail-1': 'phishing',
        'mail-2': 'safe',
        'mail-3': 'phishing',
        'mail-4': 'phishing',
      },
      isolatedDomain: 'rnicrosoft-sso.com',
    });

    resolveVerify({ ok: true });
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('does NOT deduct attempts or penalize mistakes/firstTryBonus when server verification fails due to an application error', async () => {
    // Test Room 1: app error -> retry succeeds with 0 mistakes
    const room1Verify = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: 'Unable to reach verification server. No attempt was deducted—please retry.',
      })
      .mockResolvedValueOnce({ ok: true });
    const room1Solve = vi.fn();

    render(<Room01Phishing onSolve={room1Solve} onVerifySolution={room1Verify} />);
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    expect(await screen.findByText(/No attempt was deducted/i)).toBeInTheDocument();
    expect(room1Solve).not.toHaveBeenCalled();

    // Retry succeeds -> mistakes MUST still be 0!
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    await waitFor(() => {
      expect(room1Solve).toHaveBeenCalledWith({ mistakes: 0 });
    });

    // Test Room 8: app error -> retry preserves mistakes: 0 AND firstTryBonus: true
    const room8Verify = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: 'Temporary 503 outage. No attempt was deducted—please retry.',
      })
      .mockResolvedValueOnce({ ok: true });
    const room8Solve = vi.fn();

    render(<Room08Ransomware onSolve={room8Solve} onVerifySolution={room8Verify} />);
    const isolateButtons = screen.getAllByRole('button', { name: 'Isolate Host' });
    fireEvent.click(isolateButtons[0]);
    fireEvent.click(isolateButtons[1]);
    fireEvent.click(isolateButtons[2]);
    fireEvent.click(isolateButtons[3]);
    fireEvent.click(screen.getByRole('button', { name: 'vssadmin.exe' }));
    fireEvent.click(screen.getByRole('button', { name: /preserve volatile memory\/logs/i }));
    fireEvent.click(screen.getByRole('button', { name: /Verify clean immutable snapshots/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }));
    expect(await screen.findByText(/Temporary 503 outage/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }));
    await waitFor(() => {
      expect(room8Solve).toHaveBeenCalledWith({ mistakes: 0, firstTryBonus: true });
    });
  });

  it('normalizes Room 6 fingerprint and Room 10 hash/domain consistently before submission', async () => {
    const onSolve6 = vi.fn();
    const { unmount } = render(<Room06DnsTls onSolve={onSolve6} onVerifySolution={createServerBackedPuzzleVerifier(6)} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Quarantine Poisoned DNS' })[1]);
    fireEvent.click(screen.getAllByRole('button', { name: /Pin & Trust Tunnel/ })[2]);
    fireEvent.change(screen.getByPlaceholderText('e.g. a1b2c3d4...'), {
      target: { value: 'SHA-256: 7C:4A:8D:09' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Establish Trusted Tunnel' }));
    await waitFor(() => {
      expect(onSolve6).toHaveBeenCalledWith({ mistakes: 0 });
    });
    unmount();

    const onSolve10 = vi.fn();
    render(<Room10SupplyChain onSolve={onSolve10} onVerifySolution={createServerBackedPuzzleVerifier(10)} />);
    fireEvent.click(screen.getByText('auth-helper-2.4.1.tgz'));
    fireEvent.change(screen.getByPlaceholderText('e.g. 3a7c9e'), {
      target: { value: 'sha256: 9F:8E:7D' },
    });
    fireEvent.change(screen.getByPlaceholderText('Decoded domain...'), {
      target: { value: 'https://EXFIL-VAULT.BADC2.NET./exfil' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
    const pendingButtons = screen.getAllByRole('button', { name: 'Pending' });
    fireEvent.click(pendingButtons[0]);
    fireEvent.click(pendingButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: /Seal Core Vault & Escape/ }));
    await waitFor(() => {
      expect(onSolve10).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('distinguishes missing vs incorrect inputs across all other Campaign rooms on backend', () => {
    expect(verifyCampaignRoomSolution(2, { duplicatePassword: '', algorithm: 'argon2id', perUserSalt: true }).reason).toBe('No shared password has been entered yet.');
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [], overrideKey: '' }).reason).toBe('No packet frames have been flagged yet.');
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [5, 6], overrideKey: '' }).reason).toBe('No override key has been entered yet.');
    expect(verifyCampaignRoomSolution(6, { actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' }, pinPrefix: '' }).reason).toBe('No SHA-256 certificate fingerprint prefix has been entered yet.');
    expect(verifyCampaignRoomSolution(6, { actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' }, pinPrefix: '7c4a' }).reason).toBe('The submitted SHA-256 certificate fingerprint prefix is too short.');
    expect(verifyCampaignRoomSolution(7, { revokedIds: [] }).reason).toBe('No active sessions have been revoked yet.');
    expect(verifyCampaignRoomSolution(8, { isolatedIds: [] }).reason).toBe('No hosts have been isolated yet.');
    expect(verifyCampaignRoomSolution(8, { isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'], shadowCmd: '' }).reason).toBe('No shadow-copy deletion utility has been selected yet.');
    expect(verifyCampaignRoomSolution(10, { selectedArtifact: '' }).reason).toBe('No build artifact has been selected yet.');
  });
});

describe('Training Academy Answer State, Normalization & Race Condition Regression Suite', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes trailing DNS dots and invisible Unicode characters across Academy challenges', () => {
    const allChallenges = getAllAcademyChallenges();
    const dnsChallenges = allChallenges.filter((c) => c.topicSlug === 'dns-tls-pki');
    expect(dnsChallenges.length).toBe(10);

    // Every single one of the 100 Academy challenges passes when canonical answers have invisible chars/whitespace
    for (const challenge of allChallenges) {
      const answers: Record<string, string | string[]> = {};
      for (const rule of challenge.gradingRules) {
        if (Array.isArray(rule.canonicalAnswer)) {
          answers[rule.fieldId] = [...rule.canonicalAnswer];
        } else {
          answers[rule.fieldId] = `\u200B  ${rule.canonicalAnswer}  \uFEFF`;
        }
      }
      const res = gradeAcademySubmission(challenge, answers);
      expect(res.correct, `${challenge.challengeId} failed with invisible/whitespace padding`).toBe(true);
    }
  });

  it('cancels pending draft flush on submit, clears stale field feedback on edit, and preserves answers without recording an attempt on server error', async () => {
    const mockSummary: AcademyChallengeSummary = {
      challengeId: 'dns-01',
      topicSlug: 'dns-tls-pki',
      topicTitle: 'DNS, TLS and PKI',
      topicOrder: 6,
      orderInTopic: 1,
      title: 'DNS Zone Transfer Exposure',
      difficulty: 'Easy',
      estimatedMinutes: 10,
      incidentId: 'INC-DNS-01',
      environment: 'Enterprise DNS',
      severity: 'High',
      artifactCount: 1,
      learningObjectives: ['Restrict AXFR transfers'],
      tags: ['dns'],
    };

    const mockChallenge: AcademyChallengePublic = {
      challengeId: 'dns-01',
      topicSlug: 'dns-tls-pki',
      topicTitle: 'DNS, TLS and PKI',
      topicOrder: 6,
      orderInTopic: 1,
      title: 'DNS Zone Transfer Exposure',
      difficulty: 'Easy',
      estimatedMinutes: 10,
      incidentId: 'INC-DNS-01',
      environment: 'Enterprise DNS',
      severity: 'High',
      briefing: 'Investigate unauthorized AXFR queries.',
      objective: 'Identify the exposed domain and remediation.',
      learningObjectives: ['Restrict AXFR transfers'],
      evidence: [
        { id: 'ev-1', label: 'named.conf', category: 'Config', formatHint: 'config', content: 'allow-transfer { any; };' },
      ],
      topology: null,
      investigationFields: [
        {
          id: 'domain',
          label: 'Exposed Zone Domain',
          prompt: 'Identify the zone exposed to AXFR.',
          type: 'single_select',
          weight: 50,
          expectedSelectionCount: 1,
          options: [
            { id: 'internal_corp', label: 'internal.corp.example' },
            { id: 'guest_wifi', label: 'guest.corp.example' },
            { id: 'dmz_mail', label: 'mail.corp.example' },
            { id: 'lab_sandbox', label: 'lab.corp.example' },
          ],
        },
        {
          id: 'fix',
          label: 'Remediation Directive',
          prompt: 'Select the restrictive BIND directive.',
          type: 'single_select',
          weight: 50,
          expectedSelectionCount: 1,
          options: [
            { id: 'allow_secondary', label: 'allow-transfer { 10.0.0.2; };' },
            { id: 'allow_any', label: 'allow-transfer { any; };' },
            { id: 'recursion_yes', label: 'recursion yes;' },
            { id: 'notify_no', label: 'notify no;' },
          ],
        },
      ],
      hintsTotal: 3,
      tags: ['dns'],
    };

    let submitAttemptCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/academy/challenges/dns-01')) {
          return { ok: true, json: async () => mockChallenge };
        }
        if (url.endsWith('/api/academy/challenges/dns-01/submit')) {
          submitAttemptCalls += 1;
          if (submitAttemptCalls === 1) {
            // 1st submit: simulate 500 server error -> MUST NOT record attempt
            return { ok: false, status: 500, json: async () => ({ error: 'Temporary grading outage.' }) };
          }
          if (submitAttemptCalls === 2) {
            // 2nd submit: field 1 correct, field 2 missing
            return {
              ok: true,
              json: async () => ({
                challengeId: 'dns-01',
                correct: false,
                scorePercent: 50,
                passingScorePercent: 80,
                feedbackSummary: 'Partial investigation (50%).',
                fieldResults: [
                  {
                    fieldId: 'domain',
                    label: 'Exposed Zone Domain',
                    earnedWeight: 50,
                    maxWeight: 50,
                    scorePercent: 100,
                    status: 'correct',
                    feedback: 'Verified domain.',
                  },
                  {
                    fieldId: 'fix',
                    label: 'Remediation Directive',
                    earnedWeight: 0,
                    maxWeight: 50,
                    scorePercent: 0,
                    status: 'missing',
                    feedback: 'No response submitted.',
                  },
                ],
                whatYouGotRight: ['Exposed Zone Domain: Verified domain.'],
                whatYouMissed: ['Remediation Directive: No response submitted.'],
                recommendedNextSteps: [],
                solutionBreakdown: null,
                evaluatedAt: new Date().toISOString(),
              }),
            };
          }
          // 3rd submit: passing
          return {
            ok: true,
            json: async () => ({
              challengeId: 'dns-01',
              correct: true,
              scorePercent: 100,
              passingScorePercent: 80,
              feedbackSummary: 'Complete investigation validated.',
              fieldResults: [
                {
                  fieldId: 'domain',
                  label: 'Exposed Zone Domain',
                  earnedWeight: 50,
                  maxWeight: 50,
                  scorePercent: 100,
                  status: 'correct',
                  feedback: 'Verified domain.',
                },
                {
                  fieldId: 'fix',
                  label: 'Remediation Directive',
                  earnedWeight: 50,
                  maxWeight: 50,
                  scorePercent: 100,
                  status: 'correct',
                  feedback: 'Verified directive.',
                },
              ],
              whatYouGotRight: ['Exposed Zone Domain: Verified domain.', 'Remediation Directive: Verified directive.'],
              whatYouMissed: [],
              recommendedNextSteps: [],
              solutionBreakdown: null,
              evaluatedAt: new Date().toISOString(),
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    const onUpdateProgress = vi.fn();
    render(
      <AcademyChallengeWorkspace
        challengeSummary={mockSummary}
        progress={undefined}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={onUpdateProgress}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const domainOption = await screen.findByLabelText('internal.corp.example');
    const fixOption = screen.getByLabelText('allow-transfer { 10.0.0.2; };');

    // Select domain & immediately submit -> 1st call returns HTTP 500
    fireEvent.click(domainOption);
    fireEvent.click(screen.getByRole('button', { name: /^Submit Answer$/i }));

    expect(
      await screen.findByText(/Temporary grading outage\. Your answers were preserved so you can retry anytime\./i)
    ).toBeInTheDocument();
    // No attempt recorded on server error
    expect(onUpdateProgress).not.toHaveBeenCalled();

    // 2nd submit -> returns incorrect feedback on missing Remediation Directive
    fireEvent.click(screen.getByRole('button', { name: /^Submit Answer$/i }));
    expect(await screen.findByText(/Incorrect:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/No response submitted\./i).length).toBeGreaterThanOrEqual(1);

    // Select Remediation Directive -> stale inline "Incorrect:" status disappears immediately!
    fireEvent.click(fixOption);
    expect(screen.queryByText(/Incorrect:/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Modified since last check/i)).toBeInTheDocument();

    // 3rd submit immediately after selecting -> sends latest answers and completes cleanly
    fireEvent.click(screen.getByRole('button', { name: /^Re-submit Answer$/i }));
    expect(await screen.findByText('Challenge Solved')).toBeInTheDocument();

    const latestProgressCall = onUpdateProgress.mock.calls[onUpdateProgress.mock.calls.length - 1][0];
    expect(latestProgressCall.completed).toBe(true);
    expect(latestProgressCall.bestScorePercent).toBe(100);
  });
});
