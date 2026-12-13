import fs from 'fs';
import path from 'path';
import {
  ACADEMY_TOPIC_BY_SLUG,
  ACADEMY_TOPICS,
} from '../shared/academy';
import { getAllAcademyChallenges } from '../server/academy';
import { validateAcademyChallenges } from '../server/academy/validator';

const enforceFull = process.argv.includes('--full');
const challenges = getAllAcademyChallenges();
const report = validateAcademyChallenges(challenges, { enforceFullCatalogCount: enforceFull });

const reportsDir = path.resolve(process.cwd(), 'reports');
fs.mkdirSync(reportsDir, { recursive: true });

const inventoryRows = challenges.map((ch) => ({
  challengeId: ch.challengeId,
  incidentId: ch.incidentId,
  topicSlug: ch.topicSlug,
  topicTitle: ACADEMY_TOPIC_BY_SLUG[ch.topicSlug].title,
  orderInTopic: ch.orderInTopic,
  title: ch.title,
  difficulty: ch.difficulty,
  severity: ch.severity,
  artifactCount: ch.evidence.length,
  fieldCount: ch.investigationFields.length,
  estimatedMinutes: ch.estimatedMinutes,
  mitreTechniques: ch.solution.mitreTechniques,
  references: ch.solution.references,
}));

const jsonOutput = {
  generatedAt: new Date().toISOString(),
  valid: report.valid,
  totalChallenges: report.totalChallenges,
  topicCounts: report.topicCounts,
  difficultyCounts: report.difficultyCounts,
  errors: report.errors,
  warnings: report.warnings,
  challenges: inventoryRows,
};

fs.writeFileSync(
  path.join(reportsDir, 'academy-inventory.json'),
  JSON.stringify(jsonOutput, null, 2),
  'utf-8'
);

const mdLines: string[] = [
  '# Breachroom Training Academy — Challenge Inventory & QA Validation Report',
  '',
  `- Generated: ${jsonOutput.generatedAt}`,
  `- Validation Status: ${report.valid ? 'PASSED' : 'FAILED'}`,
  `- Total Challenges: ${report.totalChallenges}`,
  `- Difficulty Breakdown: Easy=${report.difficultyCounts.Easy}, Medium=${report.difficultyCounts.Medium}, Hard=${report.difficultyCounts.Hard}, Expert=${report.difficultyCounts.Expert}`,
  `- Errors: ${report.errors.length} | Warnings: ${report.warnings.length}`,
  '',
  '## Topic Coverage',
  '',
  '| # | Topic | Challenges | Easy | Medium | Hard | Expert |',
  '|---:|---|---:|---:|---:|---:|---:|',
];

for (const topic of ACADEMY_TOPICS) {
  const items = challenges.filter((c) => c.topicSlug === topic.slug);
  const easy = items.filter((c) => c.difficulty === 'Easy').length;
  const med = items.filter((c) => c.difficulty === 'Medium').length;
  const hard = items.filter((c) => c.difficulty === 'Hard').length;
  const exp = items.filter((c) => c.difficulty === 'Expert').length;
  mdLines.push(
    `| ${topic.order} | ${topic.title} | ${items.length} | ${easy} | ${med} | ${hard} | ${exp} |`
  );
}

mdLines.push('', '## Challenge Catalog', '', '| ID | Topic | # | Difficulty | Artifacts | Title |', '|---|---|---|---|---:|---|');
for (const item of inventoryRows) {
  mdLines.push(
    `| \`${item.challengeId}\` | ${item.topicTitle} | ${item.orderInTopic} | ${item.difficulty} | ${item.artifactCount} | ${item.title} |`
  );
}

if (report.errors.length > 0) {
  mdLines.push('', '## Validation Errors', '');
  for (const err of report.errors) {
    mdLines.push(`- **${err.challengeId}**: ${err.message}`);
  }
}

if (report.warnings.length > 0) {
  mdLines.push('', '## Validation Warnings', '');
  for (const warn of report.warnings) {
    mdLines.push(`- **${warn.challengeId}**: ${warn.message}`);
  }
}

fs.writeFileSync(path.join(reportsDir, 'academy-inventory.md'), mdLines.join('\n') + '\n', 'utf-8');

console.log(
  `Academy validation complete: total=${report.totalChallenges}, valid=${report.valid}, errors=${report.errors.length}, warnings=${report.warnings.length}`
);
if (report.errors.length > 0) {
  for (const err of report.errors) {
    console.error(`[ERROR] ${err.challengeId}: ${err.message}`);
  }
  process.exit(1);
}
