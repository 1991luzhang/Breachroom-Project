// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCampaignRoomHints } from '../server/campaignSolutions';
import App from '../src/App';
import { Room01Phishing } from '../src/components/puzzles/Room01Phishing';
import { Room02Hashing } from '../src/components/puzzles/Room02Hashing';
import { Room03Firewall } from '../src/components/puzzles/Room03Firewall';
import { Room04PacketForensics } from '../src/components/puzzles/Room04PacketForensics';
import { Room05SqlInjection } from '../src/components/puzzles/Room05SqlInjection';
import { Room06DnsTls } from '../src/components/puzzles/Room06DnsTls';
import { Room07JwtMfa } from '../src/components/puzzles/Room07JwtMfa';
import { Room08Ransomware } from '../src/components/puzzles/Room08Ransomware';
import { Room09CloudSsrf } from '../src/components/puzzles/Room09CloudSsrf';
import { Room10SupplyChain } from '../src/components/puzzles/Room10SupplyChain';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import { createCampaignFetchHandler, createServerBackedPuzzleVerifier } from './helpers/campaignApiMock';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const dynAuthOverride = vi.hoisted(() => ({
  enabled: false,
  user: {
    uid: 'dyn-reg-uid',
    email: 'dyn-reg@example.com',
    displayName: 'RegTester',
    emailVerified: true,
  },
}));

vi.mock('../src/contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../src/contexts/AuthContext')>(
    '../src/contexts/AuthContext'
  );
  return {
    ...actual,
    useAuth: () => {
      const real = actual.useAuth();
      if (!dynAuthOverride.enabled) return real;
      return {
        ...real,
        authReady: true,
        user: dynAuthOverride.user,
        getFreshToken: async () => 'mock-dyn-token',
      };
    },
  };
});


vi.mock('../src/utils/eligibility', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/eligibility')>('../src/utils/eligibility');
  return {
    ...actual,
    fetchEligibilityStatusFromServer: vi.fn(async () => ({
      eligible: true,
      confirmedAt: '2026-12-20T00:00:00.000Z',
      policyVersion: '2026-12-20-v1',
      requiredPolicyVersion: '2026-12-20-v1',
      scope: 'guest' as const,
    })),
  };
});

describe('Campaign Mode Regression Suite (All 10 Original Rooms & Workspace)', () => {
  beforeEach(() => {
    dynAuthOverride.enabled = false;
    window.localStorage.clear();
    const campaignMock = createCampaignFetchHandler();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await campaignMock.handle(input, init);
        if (res) return res;
        return new Response(
          JSON.stringify({
            authenticated: false,
            tier: 'guest',
            status: 'none',
            dailyUsed: 0,
            dailyLimit: 2,
            monthlyUsed: 0,
            monthlyLimit: 2,
            allowedDifficulties: ['Easy', 'Medium'],
            currentPeriodEnd: null,
            entries: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );
  });

  it('solves Room 01 (Phishing) cleanly via original UI interactions', async () => {
    const onSolve = vi.fn();
    render(<Room01Phishing onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(1)} />);

    // Message 01 is selected by default -> Flag Phishing + Extract Domain IOC
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));

    // Message 02 -> Mark Safe
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));

    // Message 03 -> Flag Phishing
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    // Message 04 -> Flag Phishing
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 02 (Password Hashing) cleanly with Argon2id independent parameters', async () => {
    const onSolve = vi.fn();
    render(<Room02Hashing onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(2)} />);

    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'argon2id' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    fireEvent.change(screen.getByLabelText('Memory Cost (m)'), { target: { value: '64' } });
    fireEvent.change(screen.getByLabelText('Iterations (t)'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Parallelism (p)'), { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 03 (Firewall ACLs) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room03Firewall onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(3)} />);

    // Move Admin VPN SSH (index 2 initially) up above Legacy Troubleshoot Rule (index 0)
    const moveUpButtons = screen.getAllByRole('button', { name: 'Move rule up' });
    fireEvent.click(moveUpButtons[2]);
    const moveUpAfterFirst = screen.getAllByRole('button', { name: 'Move rule up' });
    fireEvent.click(moveUpAfterFirst[1]);

    // Now order is: [0] Admin VPN SSH (ALLOW), [1] Legacy Troubleshoot (ALLOW), [2] Public Web HTTPS (ALLOW), [3] Block Lateral SMB (ALLOW)
    const allowButtons = screen.getAllByRole('button', { name: 'ALLOW' });
    fireEvent.click(allowButtons[1]); // Legacy Troubleshoot -> DENY
    fireEvent.click(allowButtons[3]); // Block Lateral SMB -> DENY

    fireEvent.click(screen.getByRole('button', { name: 'Test Traffic Flow' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 04 (Packet Forensics) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room04PacketForensics onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(4)} />);

    const flagButtons = screen.getAllByRole('button', { name: 'Flag Anomaly' });
    // Frames #5 and #6 (0-based indices 4 and 5)
    fireEvent.click(flagButtons[4]);
    fireEvent.click(flagButtons[5]);

    fireEvent.change(screen.getByLabelText('Leaked Override Key'), {
      target: { value: 'GATE-7492' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 05 (SQL Injection) cleanly with Implementation C and Implementation D without spoiler presets, solution leaks, or correctness tags', async () => {
    const onSolve = vi.fn();
    const onMistake = vi.fn();
    const { rerender } = render(<Room05SqlInjection onSolve={onSolve} onMistake={onMistake} onVerifySolution={createServerBackedPuzzleVerifier(5, onMistake)} />);

    // Spoiler presets must be removed; only ordinary baseline usernames remain
    expect(screen.queryByRole('button', { name: "' OR 1=1 --" })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "' OR '1'='1" })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "admin' --" })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'j.miller' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'admin' })).toBeInTheDocument();

    // Default starter input (' AND '1'='1) must not bypass and must not leak valid payloads in error feedback
    fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));
    expect(screen.queryByText('Implementation A')).not.toBeInTheDocument();
    expect(screen.queryByText(/Try a tautology|' OR '1'='1|' OR TRUE --|admin' --/i)).not.toBeInTheDocument();

    // Enter a valid bypass payload manually into the username input
    const usernameInput = screen.getByLabelText(/Login Form Input:/i);
    fireEvent.change(usernameInput, { target: { value: "' OR 1=1 --" } });
    fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));

    expect(screen.getByText('Implementation A')).toBeInTheDocument();
    expect(screen.getByText('Implementation B')).toBeInTheDocument();
    expect(screen.getByText('Implementation C')).toBeInTheDocument();
    expect(screen.getByText('Implementation D')).toBeInTheDocument();
    expect(screen.getByText('Implementation E')).toBeInTheDocument();
    expect(screen.queryByText(/Vulnerable|Bypassable|Parameterized Prepared Statement|Named Bound Parameters/i)).not.toBeInTheDocument();

    // Rejects naive escaping (Implementation B)
    fireEvent.click(screen.getByText('Implementation B'));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' }));
    await waitFor(() => {
      expect(onMistake).toHaveBeenCalledTimes(1);
    });
    expect(onSolve).not.toHaveBeenCalled();

    // Rejects parameterized query missing status = 'active' filter (Implementation E)
    fireEvent.click(screen.getByText('Implementation E'));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' }));
    await waitFor(() => {
      expect(onMistake).toHaveBeenCalledTimes(2);
    });
    expect(onSolve).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Implementation C'));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 2 });
    });

    // Also verify Implementation D (named_params) solves cleanly with 0 mistakes
    const onSolveD = vi.fn();
    rerender(<Room05SqlInjection key="room5-d" onSolve={onSolveD} onVerifySolution={createServerBackedPuzzleVerifier(5)} />);
    fireEvent.change(screen.getByLabelText(/Login Form Input:/i), { target: { value: "admin' --" } });
    fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));
    fireEvent.click(screen.getByText('Implementation D'));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' }));
    await waitFor(() => {
      expect(onSolveD).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 06 (DNS & TLS Trust) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room06DnsTls onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(6)} />);

    // Capture A -> Reject Rogue Certificate
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })[0]);
    // Capture B -> Quarantine Poisoned DNS
    fireEvent.click(screen.getAllByRole('button', { name: 'Quarantine Poisoned DNS' })[1]);
    // Capture C -> Pin & Trust Tunnel
    fireEvent.click(screen.getAllByRole('button', { name: /Pin & Trust Tunnel/ })[2]);

    fireEvent.change(screen.getByPlaceholderText('e.g. a1b2c3d4...'), {
      target: { value: '7c4a8d09' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Establish Trusted Tunnel' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 07 (Identity & JWT) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room07JwtMfa onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(7)} />);

    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
    // Session 2 (d.kim) & Session 3 (r.alvarez) are indices 1 and 2
    fireEvent.click(revokeButtons[1]);
    fireEvent.click(revokeButtons[2]);

    fireEvent.click(screen.getByRole('button', { name: /Strict RS256 JWKS Allowlist/ }));
    fireEvent.click(screen.getByRole('button', { name: /FIDO2 \/ WebAuthn Hardware Keys/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply Identity Lockdown' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 08 (Ransomware Containment) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room08Ransomware onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(8)} />);

    const isolateButtons = screen.getAllByRole('button', { name: 'Isolate Host' });
    // First 4 hosts are compromised
    fireEvent.click(isolateButtons[0]);
    fireEvent.click(isolateButtons[1]);
    fireEvent.click(isolateButtons[2]);
    fireEvent.click(isolateButtons[3]);

    fireEvent.click(screen.getByRole('button', { name: 'vssadmin.exe' }));
    fireEvent.click(screen.getByRole('button', { name: /preserve volatile memory\/logs/i }));
    fireEvent.click(screen.getByRole('button', { name: /Verify clean immutable snapshots/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0, firstTryBonus: true });
    });
  });

  it('solves Room 09 (Cloud SSRF & IAM) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room09CloudSsrf onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(9)} />);

    fireEvent.click(screen.getByRole('button', { name: 'Permitted' }));
    fireEvent.click(screen.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Active' }));
    fireEvent.click(screen.getByRole('button', { name: '"*" (Admin Wildcard)' }));
    fireEvent.click(screen.getByRole('button', { name: '"*" (All Buckets)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Cloud Hardening & Unlock' }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('solves Room 10 (Supply Chain APT) cleanly', async () => {
    const onSolve = vi.fn();
    render(<Room10SupplyChain onSolve={onSolve} onVerifySolution={createServerBackedPuzzleVerifier(10)} />);

    fireEvent.click(screen.getByText('auth-helper-2.4.1.tgz'));
    fireEvent.click(screen.getByRole('button', { name: '3. Runtime & DNS' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load into Decoder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decode Base64' }));
    expect(screen.getByText(/exfil-vault\.badc2\.net/)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('e.g. 3a7c9e'), {
      target: { value: '9f8e7d' },
    });
    fireEvent.change(screen.getByPlaceholderText('Decoded domain...'), {
      target: { value: 'exfil-vault.badc2.net' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
    const pendingButtons = screen.getAllByRole('button', { name: 'Pending' });
    fireEvent.click(pendingButtons[0]);
    fireEvent.click(pendingButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: /Seal Core Vault & Escape/ }));
    await waitFor(() => {
      expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
    });
  });

  it('removes standalone Threat Brief button, protects solution until solved, and unlocks unified 7-section Solution & Analysis on completion', async () => {
    const onCompleteRoom = vi.fn().mockReturnValue(['First Breach']);
    const onReadIntel = vi.fn();

    const { container } = render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[0]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={onReadIntel}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    // Standalone Threat Brief and Ask Gemini buttons are removed; room starts with Incident Briefing then Investigation Objective; Solution & Analysis is locked
    expect(screen.queryByRole('button', { name: /Threat Brief/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask Gemini/i })).not.toBeInTheDocument();
    expect(
      Array.from(container.querySelectorAll('[data-workspace-section]')).map((el) =>
        el.getAttribute('data-workspace-section')
      )
    ).toEqual(['header', 'briefing', 'objective', 'notes']);
    expect(screen.getByRole('heading', { name: 'Incident Briefing' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Investigation Objective' })).toBeInTheDocument();
    expect(screen.getByText(ROOMS[0].briefing)).toBeInTheDocument();
    expect(screen.getByText(ROOMS[0].objective)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(onReadIntel).not.toHaveBeenCalled();

    const headerEl = container.querySelector('[data-workspace-section="header"]') as HTMLElement;
    expect(headerEl.querySelector('button')?.textContent).toBeTruthy();
    const floatingHintButtons = document.body.querySelectorAll('button[data-hint-floating="true"]');
    expect(floatingHintButtons).toHaveLength(1);
    const floatingHintBtn = floatingHintButtons[0] as HTMLButtonElement;
    expect(floatingHintBtn).toHaveTextContent('Hint (0/3)');
    expect(headerEl).not.toContainElement(floatingHintBtn);
    const verifyUnlockBtn = screen.getByRole('button', { name: 'Verify & Unlock Door' });
    const viewSolutionBtn = screen.getByTestId('campaign-view-solution-btn');
    expect(viewSolutionBtn).toHaveTextContent(/^View Solution$/i);
    expect(headerEl).not.toContainElement(viewSolutionBtn);
    expect(verifyUnlockBtn.parentElement).toContainElement(viewSolutionBtn);

    // Opening Hint Panel does NOT consume a hint and displays -75 pts penalty notice beforehand
    fireEvent.click(floatingHintBtn);
    const hintPanel = document.body.querySelector('[data-hint-panel="true"]') as HTMLElement;
    expect(hintPanel).toBeInTheDocument();
    expect(hintPanel).toHaveTextContent(/3 remaining/i);
    expect(hintPanel).toHaveTextContent(/-?\s*75 pts/i);
    expect(floatingHintBtn).toHaveTextContent('Hint (0/3)');

    // Clicking Reveal Next Hint unlocks Hint 1 and updates counter to Hint (1/3)
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    await waitFor(() => {
      expect(floatingHintBtn).toHaveTextContent('Hint (1/3)');
    });
    expect(hintPanel).toHaveTextContent(getCampaignRoomHints(1, 3)[0]);

    // Solve Room 01 -> unlocks unified Solution & Analysis in canonical 7-section order
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));

    const analysisRegion = await screen.findByRole('region', { name: 'Solution & Analysis' });
    expect(onReadIntel).toHaveBeenCalledWith(ROOMS[0].threatIntel.id);
    const headings = Array.from(analysisRegion.querySelectorAll('h4')).map((el) =>
      el.textContent?.trim()
    );
    expect(headings).toEqual([
      'Incident summary',
      'Root cause',
      'Supporting evidence',
      'Step-by-step solution',
      'Containment',
      'Remediation',
      'Verification',
      'Key takeaways',
    ]);
  });

  it('preserves sequential room unlocking, achievement unlocking, and mode switching in App', async () => {
    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    expect(await screen.findByText('Think Like a Defender.')).toBeInTheDocument();
    expect(screen.getByText('Campaign Mode')).toBeInTheDocument();
    expect(screen.getAllByText('Dynamic Challenge Mode').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Enter Campaign' })).toBeInTheDocument();

    // Enter Campaign Mode, solve Room 01 inside App and verify Room 02 unlocks
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Enter Room' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));

    expect(await screen.findByText(/Room 01 Solved/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next Room/ })).toBeInTheDocument();

    // Navigate back from Campaign room -> Campaign hub -> Home -> Dynamic Challenge Mode
    fireEvent.click(screen.getByRole('button', { name: 'Back to Campaign' }));
    expect(screen.getByText('1 / 10')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Train in Dynamic Challenge Mode/i })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to Home/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Explore Dynamic Mode' }));
    expect(await screen.findByText('Dynamic Challenge Mode · Train Your Skills')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Home/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Switch to Campaign Mode/i })
    ).not.toBeInTheDocument();
  });

  it('renders DynamicChallengeWorkspace safely even if optional numeric or array fields are missing from API responses', async () => {
    dynAuthOverride.enabled = true;
    const { DynamicChallengeWorkspace } = await import('../src/components/DynamicChallengeWorkspace');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'free',
              status: 'none',
              dailyUsed: 0,
              dailyLimit: 2,
              monthlyUsed: 0,
              monthlyLimit: 2,
              allowedDifficulties: ['Easy', 'Medium'],
              currentPeriodEnd: null,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library')) {
          return {
            ok: true,
            json: async () => ({ items: [] }),
          };
        }
        if (url.includes('/api/dynamic-challenges/generate')) {
          return {
            ok: true,
            json: async () => ({
              sessionId: '11111111-1111-4111-8111-111111111111',
              title: 'Resilient Payload Test',
              domain: 'Packet Forensics',
              difficulty: 'Easy',
              briefing: 'Briefing summary',
              objective: 'Objective summary',
              evidence: [{ id: 'ev-1', label: 'Log', category: 'Syslog', content: 'GET /admin 200' }],
              // Intentionally omit maxScore, hintsTotal, hintsRevealed, revealedHints
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AuthProvider>
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Generate New Challenge' }));
    expect(await screen.findByText('Resilient Payload Test')).toBeInTheDocument();
    expect(screen.getByText(/Max 1,000 pts/)).toBeInTheDocument();
  });

  it('renders the redesigned Landing Page with Campaign, Training Academy, and Dynamic Challenge Mode options', async () => {
    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    expect(await screen.findByText('Think Like a Defender.')).toBeInTheDocument();
    expect(screen.getByText('Campaign Mode')).toBeInTheDocument();
    expect(screen.getByText('Training Academy')).toBeInTheDocument();
    expect(screen.getByText('Dynamic Challenge Mode')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter Campaign' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore Academy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore Dynamic Mode' })).toBeInTheDocument();
  });

  it('updates Campaign Mode scorecard rooms completed dynamically after solving Room 01', async () => {
    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Enter Campaign' }));
    expect(await screen.findByText('0 / 10')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Room' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));

    expect(await screen.findByText(/Room 01 Solved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Campaign' }));
    expect(await screen.findByText('1 / 10')).toBeInTheDocument();
  });

  it('reconcilePlayerAchievements normalizes legacy titles and unlocks milestone, stealth, intel, and grand_escape badges', async () => {
    const { reconcilePlayerAchievements } = await import('../src/utils/achievements');
    const completedRooms = Object.fromEntries(
      Array.from({ length: 10 }, (_, idx) => {
        const roomId = idx + 1;
        return [
          roomId,
          {
            roomId,
            bestScore: 1000 + idx * 100,
            bestTimeSeconds: 60,
            hintsUsed: 0,
            attempts: 1,
            completedAt: '2026-12-10T00:00:00.000Z',
            verified: true,
          },
        ];
      })
    );

    const { updated } = reconcilePlayerAchievements({
      playerId: 'op_unit',
      callsign: 'UnitTester',
      completedRooms,
      unlockedAchievements: ['First Breach', 'first_breach'],
      readIntelIds: ['intel-01', 'intel-02', 'intel-03', 'intel-04', 'intel-05'],
      muted: true,
    });

    expect(updated.unlockedAchievements).toContain('first_breach');
    expect(updated.unlockedAchievements).toContain('hash_whisperer');
    expect(updated.unlockedAchievements).toContain('perimeter_architect');
    expect(updated.unlockedAchievements).toContain('ghost_protocol');
    expect(updated.unlockedAchievements).toContain('threat_analyst');
    expect(updated.unlockedAchievements).toContain('grand_escape');
    expect(new Set(updated.unlockedAchievements).size).toBe(updated.unlockedAchievements.length);
  });

  it('displays grading loading state, actionable errors with preserved answer, partial review without spoiling solution, and full debrief upon give-up or completion', async () => {
    dynAuthOverride.enabled = true;
    const { DynamicChallengeWorkspace } = await import('../src/components/DynamicChallengeWorkspace');

    let submitCount = 0;
    let resolveDelayedSubmit!: (val: unknown) => void;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'free',
              status: 'active',
              dailyUsed: 0,
              dailyLimit: 2,
              monthlyUsed: 0,
              monthlyLimit: 2,
              allowedDifficulties: ['Easy', 'Medium'],
              currentPeriodEnd: null,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library')) {
          return {
            ok: true,
            json: async () => ({ items: [] }),
          };
        }
        if (url.includes('/api/dynamic-challenges/generate')) {
          return {
            ok: true,
            json: async () => ({
              sessionId: '22222222-2222-4222-8222-222222222222',
              title: 'IAM Metadata Leak',
              domain: 'Cloud SSRF & IAM',
              difficulty: 'Easy',
              briefing: 'Web proxy fetched cloud metadata.',
              objective: 'Identify the SSRF vector and enforce IMDSv2.',
              evidence: [
                {
                  id: 'ev-1',
                  label: 'Proxy Access Log',
                  category: 'HTTP',
                  content: 'GET /fetch?url=http://169.254.169.254/latest/meta-data/ 200',
                },
              ],
              hintsTotal: 3,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 75,
              maxScore: 1000,
              attemptsUsed: 0,
              maxAttempts: 3,
              attemptsRemaining: 3,
              investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
            }),
          };
        }
        if (url.includes('/submit')) {
          submitCount += 1;
          if (submitCount === 1) {
            // First submit fails upstream to verify actionable error & preserved answer
            return {
              ok: false,
              status: 504,
              json: async () => ({ error: 'Gemini request timed out. Please try again.' }),
            };
          }
          // Second submit resolves via controlled promise to test loading indicator, then returns partially_correct
          return await new Promise((resolve) => {
            resolveDelayedSubmit = resolve;
          });
        }
        if (url.includes('/give-up')) {
          return {
            ok: true,
            json: async () => ({
              sessionId: '22222222-2222-4222-8222-222222222222',
              resultStatus: 'partially_correct',
              correct: false,
              scorePercent: 55,
              score: 550,
              pointsAwarded: 0,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Partial credit from earlier attempt; session ended by user.',
              whatYouGotRight: ['Identified SSRF to 169.254.169.254'],
              whatYouMissed: ['Did not specify IMDSv2 token enforcement'],
              recommendedNextSteps: ['Review IMDSv2 hardening guidance below.'],
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 0,
              canRetry: false,
              completed: true,
              gaveUp: true,
              solutionBreakdown: {
                correctSolution: 'Block metadata IP in proxy allowlist and require IMDSv2 session tokens.',
                incidentSummary:
                  'An unvalidated URL parameter on the /fetch endpoint enabled SSRF requests to 169.254.169.254, exposing temporary IAM credentials via IMDSv1.',
                rootCause:
                  'The /fetch service did not validate destination IP ranges against link-local addresses and the EC2 instance still permitted headerless IMDSv1 requests.',
                supportingEvidence: [
                  {
                    evidenceId: 'ev-1',
                    artifactLabel: 'Proxy Access Log',
                    finding: 'Recorded HTTP 200 responses from /fetch targeting http://169.254.169.254/latest/meta-data/iam/security-credentials/.',
                    supportsConclusion: 'Confirms server-side traversal to the link-local metadata service without an IMDSv2 session token.',
                  },
                ],
                stepByStepExplanation: [
                  'Trace /fetch SSRF requests in the Proxy Access Log to 169.254.169.254.',
                  'Correlate the HTTP 200 metadata responses with the absence of IMDSv2 session token headers.',
                ],
                containmentSteps: [
                  'Revoke and rotate the exposed IAM role temporary credentials immediately.',
                ],
                remediationSteps: [
                  'Enforce IMDSv2 (HttpTokens=required) on the affected compute instances.',
                  'Restrict outbound proxy destinations to an explicit allowlist that blocks 169.254.0.0/16.',
                ],
                verificationSteps: [
                  'Re-issue a test request against /fetch targeting 169.254.169.254 and confirm HTTP 403 rejection.',
                ],
                keyTakeaways: [
                  'Enforcing IMDSv2 session tokens prevents headerless SSRF exploits from retrieving cloud instance credentials.',
                ],
                keyEvidence: ['Proxy Access Log shows HTTP 200 to 169.254.169.254'],
                cybersecurityConcepts: ['Server-Side Request Forgery', 'IMDSv2'],
                defensiveRecommendations: ['Enforce IMDSv2', 'Restrict outbound proxy destinations'],
              },
              alreadySubmitted: false,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AuthProvider>
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Generate New Challenge' }));
    expect(await screen.findByText('IAM Metadata Leak')).toBeInTheDocument();

    const rootCauseOptA = document.querySelector(
      '#dynamic-field-root_cause input[value="opt_a"]'
    ) as HTMLInputElement;
    const remediationOptA = document.querySelector(
      '#dynamic-field-remediation input[value="opt_a"]'
    ) as HTMLInputElement;
    fireEvent.click(rootCauseOptA);
    fireEvent.click(remediationOptA);
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    // 1. Actionable error banner preserves user answer & offers Retry Evaluation button
    expect(
      await screen.findByText(/Gemini request timed out\. Please try again\. Your answer has been preserved/)
    ).toBeInTheDocument();
    expect(
      (document.querySelector('#dynamic-field-root_cause input[value="opt_a"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    expect(
      (document.querySelector('#dynamic-field-remediation input[value="opt_a"]') as HTMLInputElement)
        .checked
    ).toBe(true);

    // 2. Click Retry Evaluation -> verifies grading loading indicator appears
    fireEvent.click(screen.getByRole('button', { name: 'Retry Evaluation' }));
    expect(
      await screen.findByText(/Grading your selections against deterministic scenario criteria/)
    ).toBeInTheDocument();

    // Resolve with partial credit (canRetry: true -> NO official solution breakdown yet)
    resolveDelayedSubmit({
      ok: true,
      json: async () => ({
        sessionId: '22222222-2222-4222-8222-222222222222',
        resultStatus: 'partially_correct',
        correct: false,
        scorePercent: 55,
        score: 550,
        pointsAwarded: 550,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'You identified the SSRF target IP but missed how to harden instance metadata access.',
        whatYouGotRight: ['Identified SSRF to 169.254.169.254'],
        whatYouMissed: ['Did not specify IMDSv2 token enforcement'],
        recommendedNextSteps: ['Specify the metadata version control that prevents headerless SSRF.'],
        attemptsUsed: 1,
        maxAttempts: 3,
        attemptsRemaining: 2,
        canRetry: true,
        completed: false,
        gaveUp: false,
        solutionBreakdown: null,
        alreadySubmitted: false,
      }),
    });

    expect(await screen.findByText('Result: Partially Correct')).toBeInTheDocument();
    expect(screen.getAllByText('55%')[0]).toBeInTheDocument();
    expect(screen.getByText('+550 pts earned')).toBeInTheDocument();
    expect(screen.getByText('What You Got Right')).toBeInTheDocument();
    expect(screen.getByText('Identified SSRF to 169.254.169.254')).toBeInTheDocument();
    expect(screen.getByText('What You Missed')).toBeInTheDocument();
    expect(screen.getByText('Did not specify IMDSv2 token enforcement')).toBeInTheDocument();
    expect(screen.getByText('Explanation')).toBeInTheDocument();
    expect(screen.getByText('Recommended Next Steps')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Re-submit Answer' })).toBeEnabled();

    // 3. Click View Solution -> verify confirmation box appears, then click Confirm & View Solution
    fireEvent.click(screen.getByRole('button', { name: /^View Solution$/ }));
    expect(
      screen.getByText(/Viewing the solution will end this challenge\. You can review the full technical explanation/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & View Solution' }));
    const analysisRegion = await screen.findByRole('region', { name: 'Solution & Analysis' });
    expect(analysisRegion).toBeInTheDocument();
    const headings = Array.from(analysisRegion.querySelectorAll('h4')).map((el) =>
      el.textContent?.trim()
    );
    expect(headings).toEqual([
      'Incident summary',
      'Root cause',
      'Supporting evidence',
      'Step-by-step solution',
      'Containment',
      'Remediation',
      'Verification',
      'Key takeaways',
    ]);
    expect(
      screen.getByText(/The \/fetch service did not validate destination IP ranges/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Enforcing IMDSv2 session tokens prevents headerless SSRF exploits/)
    ).toBeInTheDocument();
  });
});
