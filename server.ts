import 'dotenv/config';
import { createApp } from './server/app';
import {
  getEligibilitySigningDiagnostics,
  loadServerConfig,
  validateStartupConfig,
} from './server/config';
import { MetricsRegistry, StructuredLogger } from './server/logger';
import { createPersistenceStore } from './server/store';

async function main() {
  const config = loadServerConfig();
  const logger = new StructuredLogger(false);
  const metrics = new MetricsRegistry();

  const eligibilityDiag = getEligibilitySigningDiagnostics(config);
  const eligibilityLogMeta = {
    configured: eligibilityDiag.configured,
    mode: eligibilityDiag.mode,
    previousSecretsCount: eligibilityDiag.previousSecretsCount,
    message: eligibilityDiag.message,
  };
  if (eligibilityDiag.mode === 'unconfigured_fail_closed') {
    logger.error('eligibility_signing_diagnostics', eligibilityLogMeta);
  } else if (eligibilityDiag.mode === 'ephemeral_nonprod') {
    logger.warn('eligibility_signing_diagnostics', eligibilityLogMeta);
  } else {
    logger.info('eligibility_signing_diagnostics', eligibilityLogMeta);
  }

  const { warnings } = validateStartupConfig(config);
  for (const warning of warnings) {
    logger.warn('startup_config_warning', { message: warning });
  }

  const store = await createPersistenceStore(config);

  const runCleanup = async () => {
    try {
      const cleaned = await store.cleanupExpiredRecords({
        quotaRetentionDays: config.quotaRetentionDays,
      });
      metrics.cleanupRuns += 1;
      metrics.cleanupDeletedRecords +=
        cleaned.deletedDynamicSessions +
        cleaned.deletedCampaignSessions +
        cleaned.deletedRateLimits +
        cleaned.deletedUsageQuotas;
    } catch (err) {
      logger.warn('scheduled_cleanup_failed', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  const { app, poolManager, closeFrontendMiddleware } = await createApp({
    config,
    store,
    logger,
    metrics,
    enableFrontendMiddleware: true,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info('server_started', {
      host: config.host,
      port: config.port,
      nodeEnv: config.nodeEnv,
      databaseMode: store.mode,
      geminiModel: config.geminiModel,
    });
  });

  server.on('error', (err) => {
    logger.error('server_listen_error', {
      host: config.host,
      port: config.port,
      error: err instanceof Error ? err.message : String(err),
    });
  });

  void runCleanup();
  const cleanupTimer = setInterval(() => {
    void runCleanup();
  }, config.cleanupIntervalMs);
  cleanupTimer.unref();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(cleanupTimer);
    poolManager.stop();
    logger.info('server_shutdown_initiated', { signal });

    const forceExitTimer = setTimeout(() => {
      logger.error('server_shutdown_forced');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    server.closeIdleConnections?.();
    server.close(async () => {
      try {
        await closeFrontendMiddleware?.();
        await store.flush();
        clearTimeout(forceExitTimer);
        logger.info('server_shutdown_complete');
        process.exit(0);
      } catch (err) {
        clearTimeout(forceExitTimer);
        logger.error('server_shutdown_flush_failed', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        process.exit(1);
      }
    });
  };

  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled_promise_rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      severity: 'CRITICAL',
      event: 'server_startup_failed',
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exit(1);
});
