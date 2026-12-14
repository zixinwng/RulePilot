import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { appendAudit } from '../actions/audit.js';
import { isAppError } from '../errors.js';
import { notifyCaseLoop } from '../integrations/caseloop.js';
import { createTrafficLabExperiment } from '../integrations/trafficlab.js';
import {
  findRelease,
  transitionRelease,
} from '../releases/store.js';
import {
  finishStep,
  mapRun,
  safeJson,
  startStep,
  updateRun,
  type AutopilotRunRecord,
  type AutopilotRunRow,
  type AutopilotStep,
} from './store.js';

export interface AutopilotPipelineRuntime {
  db: Database;
  tenantId: string;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
  demo?: boolean;
}

function stepsOf(row: AutopilotRunRow): AutopilotStep[] {
  return safeJson<AutopilotStep[]>(row.steps_json, []);
}

function clusterIdsOf(row: AutopilotRunRow): string[] {
  const source = safeJson<Record<string, unknown>>(row.source_ref_json, {});
  const clusterId = source.cluster_id;
  return typeof clusterId === 'string' && clusterId ? [clusterId] : [];
}

/**
 * Creates the TrafficLab experiment and only then moves the local release to
 * `published_experiment`. Upstream success followed by a local failure is
 * recorded explicitly so a retry never creates a second experiment.
 */
export async function createExperimentAndPublish(
  runtime: AutopilotPipelineRuntime,
  row: AutopilotRunRow,
  actorId: string,
): Promise<AutopilotRunRecord> {
  if (!row.ruleset_version) {
    return mapRun(
      await updateRun(runtime.db, runtime.tenantId, row.id, {
        status: 'experiment_failed',
        currentStep: 'experiment',
        steps: finishStep(stepsOf(row), 'experiment', 'failed', runtime.now, {
          errorCode: 'invalid_transition',
          errorMessage: 'The run has no immutable ruleset version',
        }),
        error: { code: 'invalid_transition', message: 'The run has no immutable ruleset version' },
      }, runtime.now),
    );
  }
  const runningSteps = startStep(stepsOf(row), 'experiment', runtime.now);
  let result;
  try {
    result = await createTrafficLabExperiment(
      {
        db: runtime.db,
        tenantId: runtime.tenantId,
        now: runtime.now,
        encryption: runtime.encryption,
        fetchImpl: runtime.fetchImpl,
        demo: runtime.demo,
      },
      {
        rulesetId: row.ruleset_id,
        rulesetVersion: row.ruleset_version,
        runId: row.id,
        clusterIds: clusterIdsOf(row),
      },
    );
  } catch (error) {
    const code = isAppError(error) ? error.code : 'upstream_error';
    const message = isAppError(error)
      ? error.message
      : error instanceof Error
        ? error.message
        : 'TrafficLab experiment creation failed';
    return mapRun(
      await updateRun(runtime.db, runtime.tenantId, row.id, {
        status: 'experiment_failed',
        currentStep: 'experiment',
        steps: finishStep(runningSteps, 'experiment', 'failed', runtime.now, {
          errorCode: code,
          errorMessage: message,
        }),
        error: { code, message, ...(isAppError(error) && error.details ? { details: error.details } : {}) },
      }, runtime.now),
    );
  }

  const release = await findRelease(runtime.db, runtime.tenantId, row.ruleset_version);
  try {
    if (release.status !== 'published_experiment') {
      await transitionRelease(runtime.db, release, 'published_experiment', {
        published_by: actorId,
        published_at: runtime.now.toISOString(),
      });
    }
    await runtime.db.run(
      `update ruleset_releases set linked_experiment_id = ?, target = 'trafficlab'
        where tenant_id = ? and ruleset_version = ?`,
      [result.experiment_id, runtime.tenantId, row.ruleset_version],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Local release transition failed';
    return mapRun(
      await updateRun(runtime.db, runtime.tenantId, row.id, {
        status: 'experiment_failed',
        currentStep: 'experiment',
        experimentId: result.experiment_id,
        steps: finishStep(runningSteps, 'experiment', 'failed', runtime.now, {
          errorCode: 'local_transition_failed',
          errorMessage: message,
          outputRef: result.experiment_id,
        }),
        error: {
          code: 'local_transition_failed',
          message,
          experiment_id: result.experiment_id,
        },
      }, runtime.now),
    );
  }

  await appendAudit(runtime.db, {
    tenantId: runtime.tenantId,
    actorType: 'system',
    actorId,
    action: 'autopilot.experiment_created',
    targetType: 'autopilot_run',
    targetId: row.id,
    detail: {
      experiment_id: result.experiment_id,
      ruleset_version: row.ruleset_version,
      simulated: result.simulated,
    },
    now: runtime.now,
  });
  const reloaded = await findRelease(runtime.db, runtime.tenantId, row.ruleset_version);
  await notifyCaseLoop(
    {
      db: runtime.db,
      tenantId: runtime.tenantId,
      now: runtime.now,
      encryption: runtime.encryption,
      fetchImpl: runtime.fetchImpl,
      demo: runtime.demo,
    },
    reloaded,
    'ruleset.published',
  );
  return mapRun(
    await updateRun(runtime.db, runtime.tenantId, row.id, {
      status: 'completed',
      currentStep: 'completed',
      experimentId: result.experiment_id,
      steps: finishStep(runningSteps, 'experiment', 'succeeded', runtime.now, {
        outputRef: result.experiment_id,
      }),
      error: null,
    }, runtime.now),
  );
}
