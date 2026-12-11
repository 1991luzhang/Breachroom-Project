// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('Campaign Mode Regression Suite (All 10 Original Rooms & Workspace)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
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
      })
    );
  });

  it('solves Room 01 (Phishing) cleanly via original UI interactions', () => {
    const onSolve = vi.fn();
    render(<Room01Phishing onSolve={onSolve} />);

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
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 02 (Password Hashing) cleanly', () => {
    const onSolve = vi.fn();
    const { container } = render(<Room02Hashing onSolve={onSolve} />);

    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'argon2id' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '12' } });

    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 03 (Firewall ACLs) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room03Firewall onSolve={onSolve} />);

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
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 04 (Packet Forensics) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room04PacketForensics onSolve={onSolve} />);

    const flagButtons = screen.getAllByRole('button', { name: 'Flag Anomaly' });
    // Frames #5 and #6 (0-based indices 4 and 5)
    fireEvent.click(flagButtons[4]);
    fireEvent.click(flagButtons[5]);

    fireEvent.change(screen.getByLabelText('Leaked Override Key'), {
      target: { value: 'GATE-7492' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 05 (SQL Injection) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room05SqlInjection onSolve={onSolve} />);

    fireEvent.click(screen.getByRole('button', { name: "' OR 1=1 --" }));
    fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));
    fireEvent.click(screen.getByText('Parameterized Prepared Statement'));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 06 (DNS & TLS Trust) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room06DnsTls onSolve={onSolve} />);

    // Capture A -> Reject Rogue Certificate
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })[0]);
    // Capture B -> Quarantine Poisoned DNS
    fireEvent.click(screen.getAllByRole('button', { name: 'Quarantine Poisoned DNS' })[1]);
    // Capture C -> Pin & Trust Tunnel
    fireEvent.click(screen.getAllByRole('button', { name: /Pin & Trust Tunnel/ })[2]);

    fireEvent.change(screen.getByPlaceholderText('e.g. 7c4a8d09...'), {
      target: { value: '7c4a8d09' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Establish Trusted Tunnel' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 07 (Identity & JWT) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room07JwtMfa onSolve={onSolve} />);

    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
    // Session 2 (d.kim) & Session 3 (r.alvarez) are indices 1 and 2
    fireEvent.click(revokeButtons[1]);
    fireEvent.click(revokeButtons[2]);

    fireEvent.click(screen.getByRole('button', { name: 'Strict HS256 Allowlist' }));
    fireEvent.click(screen.getByRole('button', { name: 'FIDO2 / Number Match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply Identity Lockdown' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 08 (Ransomware Containment) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room08Ransomware onSolve={onSolve} />);

    const isolateButtons = screen.getAllByRole('button', { name: 'Isolate Host' });
    // First 4 hosts are compromised
    fireEvent.click(isolateButtons[0]);
    fireEvent.click(isolateButtons[1]);
    fireEvent.click(isolateButtons[2]);
    fireEvent.click(isolateButtons[3]);

    fireEvent.click(screen.getByRole('button', { name: 'vssadmin.exe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0, firstTryBonus: true });
  });

  it('solves Room 09 (Cloud SSRF & IAM) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room09CloudSsrf onSolve={onSolve} />);

    fireEvent.click(screen.getByRole('button', { name: 'Permitted' }));
    fireEvent.click(screen.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }));
    fireEvent.click(screen.getByRole('button', { name: '"*" (Admin Wildcard)' }));
    fireEvent.click(screen.getByRole('button', { name: '"*" (All Buckets)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deploy Cloud Hardening & Unlock' }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('solves Room 10 (Supply Chain APT) cleanly', () => {
    const onSolve = vi.fn();
    render(<Room10SupplyChain onSolve={onSolve} />);

    fireEvent.click(screen.getByText('auth-helper-2.4.1.tgz'));
    fireEvent.change(screen.getByPlaceholderText('e.g. 9f8e7d'), {
      target: { value: '9f8e7d' },
    });
    fireEvent.change(screen.getByPlaceholderText('Decoded domain...'), {
      target: { value: 'exfil-vault.badc2.net' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
    fireEvent.click(screen.getByRole('button', { name: /Seal Core Vault & Escape/ }));
    expect(onSolve).toHaveBeenCalledWith({ mistakes: 0 });
  });

  it('preserves RoomWorkspace hints, scoring, and Threat Brief', () => {
    const onCompleteRoom = vi.fn().mockReturnValue(['First Breach']);
    const onReadIntel = vi.fn();

    render(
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

    fireEvent.click(screen.getByRole('button', { name: 'Threat Brief' }));
    expect(onReadIntel).toHaveBeenCalledWith(ROOMS[0].threatIntel.id);

    fireEvent.click(screen.getByRole('button', { name: 'Reveal Hint (0/3)' }));
    expect(screen.getByText(/Beginner Hints \(1 of 3 unlocked\)/)).toBeInTheDocument();
  });

  it('preserves sequential room unlocking, achievement unlocking, and mode switching in App', () => {
    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    expect(screen.getByText('Campaign Mode')).toBeInTheDocument();
    expect(screen.getAllByText('Dynamic Challenge Mode').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: 'Clear Previous' }).length).toBeGreaterThanOrEqual(8);

    // Solve Room 01 inside App and verify Room 02 unlocks & achievement awards
    fireEvent.click(screen.getByRole('button', { name: 'Enter Room 01' }));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));

    expect(screen.getByText(/Room 01 Escaped/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next Room/ })).toBeInTheDocument();

    // Switch cleanly to Dynamic Mode without affecting Campaign progress
    fireEvent.click(screen.getByRole('button', { name: 'All Escape Rooms' }));
    expect(screen.getByText('1 / 10')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Launch Dynamic Mode' }));
    expect(screen.getByText('AI-Generated Incident Lab')).toBeInTheDocument();
  });

  it('renders DynamicChallengeWorkspace safely even if optional numeric or array fields are missing from API responses', async () => {
    const { DynamicChallengeWorkspace } = await import('../src/components/DynamicChallengeWorkspace');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: false,
              tier: 'guest',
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

    fireEvent.click(screen.getByRole('button', { name: 'Generate Scenario' }));
    expect(await screen.findByText('Resilient Payload Test')).toBeInTheDocument();
    expect(screen.getByText(/Max 1,000 pts/)).toBeInTheDocument();
  });
});
