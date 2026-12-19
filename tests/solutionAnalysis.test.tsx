// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ROOMS } from '../src/data/levels';
import { getCampaignRoomSolutionAnalysis } from '../server/campaignSolutions';
import {
  buildCampaignSolutionAnalysis,
  buildDynamicSolutionAnalysis,
  SolutionAndAnalysisSection,
} from '../src/components/SolutionAndAnalysisSection';
import {
  isRemediationDisguisedAsRootCause,
  runDeterministicQualityChecks,
  validateSolutionAnalysisSemantics,
} from '../server/scenarioPipeline';
import {
  poolScenarioToGeneratedData,
  SEED_FALLBACK_POOL_SCENARIOS,
} from '../server/fallbackPool';
import { buildSessionSolutionBreakdown } from '../server/store';
import type { DynamicChallengePublic, DynamicSolutionBreakdown } from '../src/types/game';

describe('Solution & Analysis semantic validation & rendering', () => {
  it('detects remediation instructions disguised as root cause', () => {
    expect(
      isRemediationDisguisedAsRootCause(
        'Block 169.254.169.254 in the proxy allowlist and enforce IMDSv2.'
      )
    ).toBe(true);
    expect(
      isRemediationDisguisedAsRootCause(
        'Disable legacy TLS 1.0 and rotate all active session cookies.'
      )
    ).toBe(true);
    expect(
      isRemediationDisguisedAsRootCause(
        'The web proxy accepted arbitrary URLs without blocking link-local destinations, allowing SSRF to reach IMDSv1.'
      )
    ).toBe(false);
  });

  it('rejects semantically invalid Solution & Analysis payloads during deterministic QA', () => {
    const issues = validateSolutionAnalysisSemantics({
      briefing: 'Investigate outbound traffic spikes from web-01 to 169.254.169.254.',
      objective: 'Identify the root cause of the metadata exposure and how to remediate it.',
      expectedAnswer: 'Block 169.254.169.254 in proxy egress rules and enforce IMDSv2.',
      incidentSummary: 'Investigate outbound traffic spikes from web-01 to 169.254.169.254.',
      rootCause: 'Block 10.99.88.77 on the edge firewall and enforce IMDSv2 immediately.',
      supportingEvidence: [
        {
          evidenceId: 'ev-99',
          artifactLabel: 'ev-1: Proxy Log',
          finding: 'ev-1: Observed reaching metadata endpoint.',
          supportsConclusion: 'Shows SSRF.',
        },
      ],
      stepByStepExplanation: [
        '1. Enforce IMDSv2 on all instances.',
        '2. Inspect Proxy Access Log for metadata requests.',
      ],
      containmentSteps: ['Revoke the leaked IAM role session tokens immediately.'],
      remediationSteps: ['Enforce IMDSv2 on all instances.'],
      verificationSteps: ['Verify metadata requests return HTTP 403.'],
      keyTakeaways: ['SSRF', 'IMDSv2'],
      evidence: [
        {
          id: 'ev-1',
          label: 'Proxy Access Log',
          category: 'Logs',
          content: '2026-04-01T10:00:00Z web-01 GET http://169.254.169.254/latest/meta-data/ 200',
        },
      ],
    });

    const descriptions = issues.map((issue) => issue.description);
    expect(
      descriptions.some((d) => /rootCause contains imperative remediation/i.test(d))
    ).toBe(true);
    expect(descriptions.some((d) => /rootCause cites IP\/subnet "10\.99\.88\.77"/i.test(d))).toBe(
      true
    );
    expect(
      descriptions.some((d) => /incidentSummary duplicates the unresolved initial briefing/i.test(d))
    ).toBe(true);
    expect(descriptions.some((d) => /references unknown artifact ID "ev-99"/i.test(d))).toBe(true);
    expect(descriptions.some((d) => /raw internal identifier/i.test(d))).toBe(true);
    expect(descriptions.some((d) => /exposes raw internal evidence IDs/i.test(d))).toBe(true);
    expect(
      descriptions.some((d) =>
        /stepByStepExplanation largely duplicates containment\/remediation/i.test(d)
      )
    ).toBe(true);
    expect(descriptions.some((d) => /terse topic tags/i.test(d))).toBe(true);
  });

  it('validates all 8 curated/seed dynamic scenarios with zero blocking issues and zero raw ev-N leaks', () => {
    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBeGreaterThanOrEqual(8);

    for (const poolScenario of SEED_FALLBACK_POOL_SCENARIOS) {
      const generated = poolScenarioToGeneratedData(poolScenario);
      const { issues } = runDeterministicQualityChecks({
        ...generated,
        difficulty: poolScenario.difficulty,
      });
      const blocking = issues.filter(
        (issue) => issue.severity === 'critical' || issue.severity === 'major'
      );
      expect(
        blocking,
        `Pool scenario ${poolScenario.incidentId} should have zero critical/major QA issues`
      ).toEqual([]);

      const session: Parameters<typeof buildSessionSolutionBreakdown>[0] = {
        title: poolScenario.title,
        domain: poolScenario.domain,
        difficulty: poolScenario.difficulty,
        evidence: poolScenario.evidence,
        expectedAnswer: poolScenario.expectedAnswer,
        incidentSummary: poolScenario.incidentSummary,
        rootCause: poolScenario.rootCause,
        supportingEvidence: poolScenario.supportingEvidence,
        stepByStepExplanation: poolScenario.stepByStepExplanation,
        containmentSteps: poolScenario.containmentSteps,
        remediationSteps: poolScenario.remediationSteps,
        recoverySteps: poolScenario.recoverySteps,
        verificationSteps: poolScenario.verificationSteps,
        keyTakeaways: poolScenario.keyTakeaways,
        keyEvidenceSupportingSolution: poolScenario.keyEvidenceSupportingSolution,
        cybersecurityConcepts: poolScenario.cybersecurityConcepts,
        defensiveRecommendations: poolScenario.defensiveRecommendations,
        evaluationCriteria: poolScenario.evaluationCriteria,
        explanation: poolScenario.explanation,
      };

      const breakdown = buildSessionSolutionBreakdown(session);
      expect(breakdown.rootCause, `${poolScenario.incidentId} rootCause`).toBeTruthy();
      expect(
        isRemediationDisguisedAsRootCause(breakdown.rootCause ?? ''),
        `${poolScenario.incidentId} rootCause must be causal`
      ).toBe(false);
      expect(breakdown.supportingEvidence?.length).toBeGreaterThan(0);

      // Ensure zero raw internal evidence IDs (ev-1, ev-2, etc.) leak to users
      const serializedUserText = JSON.stringify({
        incidentSummary: breakdown.incidentSummary,
        rootCause: breakdown.rootCause,
        supportingEvidence: breakdown.supportingEvidence?.map((s) => ({
          artifactLabel: s.artifactLabel,
          finding: s.finding,
          supportsConclusion: s.supportsConclusion,
        })),
        stepByStepExplanation: breakdown.stepByStepExplanation,
        containmentSteps: breakdown.containmentSteps,
        remediationSteps: breakdown.remediationSteps,
        recoverySteps: breakdown.recoverySteps,
        verificationSteps: breakdown.verificationSteps,
        keyTakeaways: breakdown.keyTakeaways,
      });
      expect(
        serializedUserText,
        `${poolScenario.incidentId} must not expose raw ev-N IDs`
      ).not.toMatch(/\bev-\d+\b/i);
    }
  });

  it('audits all 10 Campaign rooms for distinct semantic Solution & Analysis sections', () => {
    expect(ROOMS).toHaveLength(10);

    for (const room of ROOMS) {
      expect('solutionAnalysis' in room).toBe(false);
      expect('hints' in room).toBe(false);
      const analysis = buildCampaignSolutionAnalysis(
        getCampaignRoomSolutionAnalysis(room.id)!
      );
      expect(analysis.incidentSummary.length).toBeGreaterThan(40);
      expect(analysis.incidentSummary.trim()).not.toBe(room.briefing.trim());
      expect(analysis.rootCause, `Room ${room.id} rootCause`).toBeTruthy();
      expect(
        isRemediationDisguisedAsRootCause(analysis.rootCause ?? ''),
        `Room ${room.id} rootCause must explain why, not command remediation`
      ).toBe(false);
      expect(analysis.supportingEvidence.length).toBeGreaterThanOrEqual(2);
      for (const ev of analysis.supportingEvidence) {
        expect(ev.artifactLabel.length).toBeGreaterThan(2);
        expect(ev.artifactLabel).not.toMatch(/\bev-\d+\b/i);
        expect(ev.finding.length).toBeGreaterThan(15);
      }
      expect(analysis.stepByStepSolution.length).toBeGreaterThanOrEqual(2);
      expect(analysis.containment.length).toBeGreaterThanOrEqual(1);
      expect(analysis.remediation.length).toBeGreaterThanOrEqual(2);
      expect(analysis.verification.length).toBeGreaterThanOrEqual(2);
      expect(analysis.keyTakeaways.length).toBeGreaterThanOrEqual(2);
      for (const takeaway of analysis.keyTakeaways) {
        expect(takeaway.split(/\s+/).length).toBeGreaterThanOrEqual(5);
      }
    }

    // Recovery should be present on rooms with restoration steps (e.g. Room 08 Ransomware) and omitted where N/A (Room 01)
    expect(buildCampaignSolutionAnalysis(getCampaignRoomSolutionAnalysis(1)!).recovery).toBeUndefined();
    expect(buildCampaignSolutionAnalysis(getCampaignRoomSolutionAnalysis(8)!).recovery?.length).toBeGreaterThanOrEqual(1);
  });

  it('handles legacy saved challenges gracefully without inventing root cause or boilerplate verification', () => {
    const legacyBriefing = 'Investigate why external scanners reached the internal admin port.';
    const legacyObjective = 'Identify the misconfigured rule and explain how to fix it.';
    const legacySession: Parameters<typeof buildSessionSolutionBreakdown>[0] = {
      title: 'Legacy ACL Misconfiguration',
      domain: 'Firewall ACLs',
      difficulty: 'Medium',
      evidence: [
        {
          id: 'ev-1',
          label: 'Edge Firewall Policy',
          category: 'Config',
          content: 'rule 10 permit tcp any any eq 8443',
        },
        {
          id: 'ev-2',
          label: 'Perimeter Flow Log',
          category: 'Logs',
          content: 'src=198.51.100.44 dst=10.10.2.5 dport=8443 action=ALLOW',
        },
      ],
      expectedAnswer: 'Remove permit any on TCP 8443 and restrict management access to the bastion subnet.',
      explanation: 'Rule 10 permitted external scanners to reach internal admin port 8443.',
      evaluationCriteria: ['Identifies rule 10', 'Restricts TCP 8443'],
      stepByStepExplanation: [
        '1. Review ev-1 to inspect rule 10 permitting TCP 8443 from any source.',
        'Step 2: Correlate with ev-2 showing external flows from 198.51.100.44.',
      ],
      keyEvidenceSupportingSolution: [
        'ev-1: rule 10 allows tcp/8443 from any external IP',
        'ev-2: external scanner 198.51.100.44 connected to 10.10.2.5:8443',
      ],
      cybersecurityConcepts: ['Least Privilege', 'Management Plane Isolation'],
      defensiveRecommendations: ['Restrict TCP 8443 to the management bastion subnet only.'],
    };

    const serverBreakdown = buildSessionSolutionBreakdown(legacySession);
    expect(serverBreakdown.rootCause).toBeNull();
    expect('legacyReferenceSolution' in serverBreakdown).toBe(false);
    expect('legacyDataNotice' in serverBreakdown).toBe(false);
    expect(serverBreakdown.verificationSteps ?? []).toEqual([]);
    expect(serverBreakdown.supportingEvidence?.[0]).toMatchObject({
      evidenceId: 'ev-1',
      artifactLabel: 'Edge Firewall Policy',
    });
    expect(serverBreakdown.supportingEvidence?.[0].finding).not.toMatch(/\bev-1\b/i);
    expect(serverBreakdown.stepByStepExplanation[0]).not.toMatch(/^1\./);
    expect(serverBreakdown.stepByStepExplanation[0]).toContain('Edge Firewall Policy');
    expect(serverBreakdown.stepByStepExplanation[1]).not.toMatch(/^Step 2:/i);

    const challenge: Pick<
      DynamicChallengePublic,
      'title' | 'domain' | 'difficulty' | 'briefing' | 'objective' | 'environment' | 'severity' | 'evidence'
    > = {
      title: legacySession.title,
      domain: legacySession.domain,
      difficulty: legacySession.difficulty,
      briefing: legacyBriefing,
      objective: legacyObjective,
      evidence: legacySession.evidence,
    };

    const uiAnalysis = buildDynamicSolutionAnalysis(
      challenge,
      serverBreakdown as DynamicSolutionBreakdown
    );
    expect(uiAnalysis.rootCause).toBeNull();
    expect(uiAnalysis.verification).toEqual([]);
    expect(uiAnalysis.recovery).toBeUndefined();

    const onSelectEvidence = vi.fn();
    render(
      <SolutionAndAnalysisSection
        analysis={uiAnalysis}
        variant="embedded"
        onSelectEvidence={onSelectEvidence}
      />
    );

    expect(
      screen.getByText('Root cause analysis was not separately recorded for this saved challenge.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Original reference solution')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Verification' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Recovery' })).not.toBeInTheDocument();

    // Clicking supporting evidence artifact jumps directly to ev-1
    fireEvent.click(screen.getByRole('button', { name: /Edge Firewall Policy/i }));
    expect(onSelectEvidence).toHaveBeenCalledWith('ev-1');
  });

  it('renders all 9 canonical sections including Recovery when applicable', () => {
    const analysis = buildCampaignSolutionAnalysis(getCampaignRoomSolutionAnalysis(8)!); // Room 08 Ransomware Defense has Recovery
    render(<SolutionAndAnalysisSection analysis={analysis} variant="standalone" />);

    const region = screen.getByRole('region', { name: 'Solution & Analysis' });
    const headings = Array.from(region.querySelectorAll('h4')).map((el) =>
      el.textContent?.trim()
    );
    expect(headings).toEqual([
      'Incident summary',
      'Root cause',
      'Supporting evidence',
      'Step-by-step solution',
      'Containment',
      'Remediation',
      'Recovery',
      'Verification',
      'Key takeaways',
    ]);
  });
});
