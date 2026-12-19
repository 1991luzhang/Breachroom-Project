import 'dotenv/config';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { loadServerConfig } from '../server/config';
import {
  type FirestoreLikeDb,
  migrateLocalStoreToFirestore,
  verifyFirestoreAdminPermissions,
} from '../server/migration/localToFirestore';

function parseArgs(argv: string[]): {
  apply: boolean;
  verifyOnly: boolean;
  dataDir?: string;
} {
  let apply = false;
  let verifyOnly = false;
  let dataDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') apply = false;
    else if (arg === '--verify-permissions' || arg === '--verify-only') verifyOnly = true;
    else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    }
  }

  return { apply, verifyOnly, dataDir };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadServerConfig();
  const dataDir = args.dataDir?.trim() || config.dataDir;

  if (!config.firebaseProjectId) {
    throw new Error('FIREBASE_PROJECT_ID (or firebase-applet-config.json) is required.');
  }

  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.firebaseProjectId });
  const db = (
    config.firebaseDatabaseId && config.firebaseDatabaseId !== '(default)'
      ? getFirestore(app, config.firebaseDatabaseId)
      : getFirestore(app)
  ) as unknown as FirestoreLikeDb;

  const permCheck = await verifyFirestoreAdminPermissions(db);
  if (!permCheck.ok) {
    console.error(
      JSON.stringify(
        {
          event: 'firestore_permission_check_failed',
          projectId: config.firebaseProjectId,
          databaseId: config.firebaseDatabaseId || '(default)',
          ...permCheck,
        },
        null,
        2
      )
    );
    process.exitCode = 1;
    return;
  }

  if (args.verifyOnly) {
    console.log(
      JSON.stringify(
        {
          event: 'firestore_permission_check_ok',
          projectId: config.firebaseProjectId,
          databaseId: config.firebaseDatabaseId || '(default)',
          ...permCheck,
        },
        null,
        2
      )
    );
    return;
  }

  const report = await migrateLocalStoreToFirestore({
    dataDir,
    db,
    dryRun: !args.apply,
    skipPermissionCheck: true,
  });

  console.log(
    JSON.stringify(
      {
        event: args.apply ? 'firestore_migration_applied' : 'firestore_migration_dry_run',
        projectId: config.firebaseProjectId,
        databaseId: config.firebaseDatabaseId || '(default)',
        ...report,
        permissionsVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      event: 'firestore_migration_failed',
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exit(1);
});
