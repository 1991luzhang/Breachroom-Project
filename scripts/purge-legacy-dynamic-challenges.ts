import 'dotenv/config';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { loadServerConfig } from '../server/config';
import {
  runLegacyDynamicPurge,
  type LegacyPurgeMode,
  type PurgeFirestoreDb,
} from '../server/migration/purgeLegacyDynamic';

function parseArgs(argv: string[]): {
  mode: LegacyPurgeMode;
  backupDir?: string;
  dataDir?: string;
  batchSize?: number;
  verbose: boolean;
} {
  let mode: LegacyPurgeMode = 'dry-run';
  let backupDir: string | undefined;
  let dataDir: string | undefined;
  let batchSize: number | undefined;
  let verbose = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') mode = 'apply';
    else if (arg === '--verify') mode = 'verify';
    else if (arg === '--dry-run') mode = 'dry-run';
    else if (arg === '--verbose') verbose = true;
    else if (arg === '--backup-dir' && argv[i + 1]) {
      backupDir = argv[i + 1];
      i += 1;
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    } else if (arg === '--batch-size' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        batchSize = Math.floor(parsed);
      }
      i += 1;
    }
  }

  return { mode, backupDir, dataDir, batchSize, verbose };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadServerConfig();
  const dataDir = args.dataDir?.trim() || config.dataDir;

  let db: PurgeFirestoreDb | null = null;
  if (config.firebaseProjectId) {
    const app = getApps().length
      ? getApp()
      : initializeApp({ projectId: config.firebaseProjectId });
    db = (
      config.firebaseDatabaseId && config.firebaseDatabaseId !== '(default)'
        ? getFirestore(app, config.firebaseDatabaseId)
        : getFirestore(app)
    ) as unknown as PurgeFirestoreDb;
  }

  const report = await runLegacyDynamicPurge({
    db,
    dataDir,
    mode: args.mode,
    dryRun: args.mode !== 'apply',
    backupDir: args.backupDir ?? null,
    batchSize: args.batchSize,
  });

  const event =
    args.mode === 'apply'
      ? 'legacy_dynamic_purge_applied'
      : args.mode === 'verify'
        ? 'legacy_dynamic_purge_verified'
        : 'legacy_dynamic_purge_dry_run';

  const summary = {
    event,
    projectId: config.firebaseProjectId || '(none)',
    databaseId: config.firebaseDatabaseId || '(default)',
    mode: report.mode,
    dryRun: report.dryRun,
    verifiedClean: report.verifiedClean,
    backupDir: report.backupDir,
    totals: report.totals,
    batchErrors: report.batchErrors,
    counts: report.counts,
    warnings: report.warnings,
    flaggedSummary: report.flaggedItems.map((item) => ({
      collection: item.collection,
      id: item.id,
      challengeId: item.challengeId,
      uid: item.uid,
      difficulty: item.difficulty,
      title: item.title,
      reason: item.reason,
      strictValidationValid: item.strictValidationValid,
      strictIssues: item.strictIssues,
    })),
    preservedSummary: report.preservedItems.map((item) => ({
      collection: item.collection,
      id: item.id,
      challengeId: item.challengeId,
      uid: item.uid,
      difficulty: item.difficulty,
      title: item.title,
      strictValidationValid: item.strictValidationValid,
      strictIssues: item.strictIssues,
    })),
    statsChanges: args.verbose
      ? report.statsChanges
      : report.statsChanges.filter((s) => s.changed || s.remainingValidChallenges > 0),
  };

  console.log(JSON.stringify(summary, null, 2));

  if (args.mode === 'verify' && !report.verifiedClean) {
    process.exit(1);
  }
  if (args.mode === 'apply' && report.totals.failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      event: 'legacy_dynamic_purge_failed',
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exit(1);
});
