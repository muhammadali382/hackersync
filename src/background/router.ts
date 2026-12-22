/**
 * src/background/router.ts
 *
 * Request router for extension IPC messages.
 * Validates request schemas, dispatches to handlers, logs securely, and returns typed responses.
 */

import { defaultSettings, parseSettings, type Job, type Settings } from '../shared/domain.ts';
import { ErrorCode } from '../shared/errors.ts';
import type { Logger } from '../shared/logger.ts';
import type { DiagnosticsRingBuffer } from '../shared/diagnostics.ts';
import {
  KNOWN_REQUEST_TYPES,
  RawEnvelopeSchema,
  parseRequest,
  responseErr,
  responseOk,
  type AuthStatusResponseData,
  type CreateRepoResponseData,
  type DiagnosticsResponseData,
  type GitHubLoginStartResponseData,
  type GitHubLoginStatusResponseData,
  type GitHubVerifyResponseData,
  type KnownRequestType,
  type ListReposResponseData,
  type PingResponseData,
  type ResponseMessage,
  type SelectRepoResponseData,
  type SettingsResponseData,
  type SimpleOkResponseData,
  type StatusResponseData,
} from '../shared/messages.ts';
import type { AlarmsPort, ClockPort, StoragePort } from '../shared/ports.ts';
import {
  cancelAuthFlow,
  getAuthFlowState,
  getAuthState,
  logout,
  startAuthFlow,
  type AuthState,
} from './auth-flow.ts';
import { createGitHubClient, type GitHubClient } from '../adapters/github/api.ts';
import { UserResponseSchema } from '../adapters/github/schemas.ts';
import { createRepo, listRepos, verifyRepo } from '../adapters/github/repos.ts';
import { createGitDataCommitter } from '../adapters/github/committer.ts';
import { OWNERSHIP_MARKER, normalizeSlug } from '../core/pathing.ts';
import {
  IMPORT_STORAGE_KEY,
  type BulkImportExecutor,
  type BulkImportState,
} from './bulk-import.ts';
import { isTerminalJobState } from '../core/jobs.ts';

export interface RouterDependencies {
  storage: StoragePort;
  alarms: AlarmsPort;
  clock: ClockPort;
  logger: Logger;
  diagnostics: DiagnosticsRingBuffer;
  version: string;
  fetch?: typeof globalThis.fetch | undefined;
  bulkImport?: BulkImportExecutor | undefined;
  listJobs?: (() => Promise<Job[]>) | undefined;
  resumeSync?: (() => Promise<void>) | undefined;
}

export async function getSettingsFromStorage(storage: StoragePort): Promise<Settings> {
  const result = await storage.get(['settings']);
  if (result.settings !== undefined) {
    const parsed = parseSettings(result.settings);
    if (parsed.ok) {
      return parsed.value;
    }
  }
  return defaultSettings();
}

export function createRouter(
  deps: RouterDependencies
): (message: unknown) => Promise<ResponseMessage> {
  const { storage, alarms, clock, logger, diagnostics, version } = deps;

  async function getGitHubClient(): Promise<GitHubClient | null> {
    const auth = await getAuthState(storage);
    if (!auth || !auth.token) {
      return null;
    }
    return createGitHubClient({
      fetch: deps.fetch,
      clock,
      tokenProvider: () => {
        if (auth.expiresAt !== undefined && clock.now() >= auth.expiresAt) {
          return null;
        }
        return auth.token;
      },
    });
  }

  let importInFlight = false;
  const wake = 'hackersync:import-next';
  async function resumeImport() {
    if (!deps.bulkImport || importInFlight) return;
    const state = await deps.bulkImport.getState();
    if (importInFlight) return;
    if (state.state === 'scanning' && state.retryAt) {
      if (state.retryAt > clock.now()) await alarms.create(wake, { when: state.retryAt });
      else await runImport((e) => e.scan());
      return;
    }
    if (state.state !== 'running' || state.started === undefined) return;
    if (state.retryAt && state.retryAt > clock.now()) {
      await alarms.create(wake, { when: state.retryAt });
      return;
    }
    await runImport(async (executor) => {
      const latest = await executor.getState();
      return latest.state === 'running' && latest.started === state.started
        ? executor.run({ automatic: true, maxBatches: 1 })
        : latest;
    });
  }
  if (deps.bulkImport) {
    alarms.onAlarm((a) => {
      if (a.name === wake) void resumeImport();
    });
    void deps.bulkImport.getState().then(async (state) => {
      if (
        ((state.state === 'running' && state.started !== undefined) ||
          (state.state === 'scanning' && state.retryAt)) &&
        !(await alarms.get(wake))
      )
        await alarms.create(wake, { when: Math.max(clock.now() + 1500, state.retryAt ?? 0) });
      if (state.state === 'scanning' && !state.retryAt && !importInFlight)
        await runImport((e) => e.scan());
    });
  }

  async function runImport(
    action: (executor: BulkImportExecutor) => Promise<BulkImportState>
  ): Promise<ResponseMessage> {
    if (!deps.bulkImport) return responseErr(ErrorCode.INTERNAL_ERROR, 'Bulk import unavailable');
    if (importInFlight)
      return responseErr(
        ErrorCode.VALIDATION_FAILED,
        'Wait for the current import operation to finish.'
      );
    importInFlight = true;
    try {
      const state = await action(deps.bulkImport);
      if (state.state === 'running' || (state.state === 'scanning' && state.retryAt)) {
        await alarms.create(wake, { when: Math.max(clock.now() + 1800, state.retryAt ?? 0) });
      }
      return responseOk(state);
    } finally {
      importInFlight = false;
    }
  }

  return async (message: unknown): Promise<ResponseMessage> => {
    // 1. Validate envelope shape (v, id, type)
    const envelopeResult = RawEnvelopeSchema.safeParse(message);
    if (!envelopeResult.success) {
      logger.warn('IPC request failed envelope validation', {
        error: envelopeResult.error.message,
      });
      return responseErr(
        ErrorCode.BAD_REQUEST,
        envelopeResult.error.issues.map((e) => e.message).join('; ')
      );
    }

    // 2. Validate known type
    if (typeof __HACKERSYNC_DEV__ !== 'undefined' && __HACKERSYNC_DEV__) {
      if (envelopeResult.data.type === 'DEV_PUSH_SMOKE') {
        const client = await getGitHubClient();
        if (!client) {
          return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication required');
        }
        const settings = await getSettingsFromStorage(storage);
        const payload =
          (message as { payload?: { owner?: string; repo?: string; branch?: string } })?.payload ||
          {};
        const targetOwner = payload.owner || settings.repo?.owner;
        const targetRepo = payload.repo || settings.repo?.name;
        const targetBranch = payload.branch || settings.repo?.branch || 'main';

        if (!targetOwner || !targetRepo) {
          return responseErr(ErrorCode.BAD_REQUEST, 'No repository selected for smoke push');
        }

        if (!targetRepo.toLowerCase().includes('sandbox')) {
          return responseErr(
            ErrorCode.BAD_REQUEST,
            'Smoke push aborted: target repo must contain "sandbox"'
          );
        }

        // Validate and normalize problem slug (defaulting to 'p2-smoke') (Item 10)
        const rawSlug = (payload as { slug?: string }).slug || 'p2-smoke';
        const normSlug = normalizeSlug(rawSlug);
        if (!normSlug.ok) {
          return responseErr(normSlug.error, `Invalid smoke push slug: ${rawSlug}`);
        }
        const smokeSlug = normSlug.value;

        const committer = createGitDataCommitter(client);

        const smokeFiles = [
          {
            path: `${smokeSlug}/Solution.py`,
            content: `# HackerSync Dev Smoke\nprint("Hello from smoke test for ${smokeSlug}")\n`,
          },
          {
            path: `${smokeSlug}/README.md`,
            content: `${OWNERSHIP_MARKER}\n# Smoke Test (${smokeSlug})\n\nVerified push from HackerSync dev harness.\n`,
          },
        ];

        const pushRes = await committer.commit({
          owner: targetOwner,
          repo: targetRepo,
          branch: targetBranch,
          files: smokeFiles,
          message: `test(smoke): dev verification for ${smokeSlug}`,
        });

        if (!pushRes.ok) {
          return responseErr(pushRes.error, 'Smoke push failed');
        }

        return responseOk({ ok: true, result: pushRes.value });
      }
    }

    if (!KNOWN_REQUEST_TYPES.includes(envelopeResult.data.type as KnownRequestType)) {
      logger.warn('IPC request unknown type', {
        type: envelopeResult.data.type,
      });
      return responseErr(
        ErrorCode.BAD_REQUEST,
        `Unknown request type: ${envelopeResult.data.type}`
      );
    }

    // 3. Validate specific request and payload schema
    const parseResult = parseRequest(message);
    if (!parseResult.ok) {
      logger.warn('IPC request failed payload validation', {
        error: parseResult.error.message,
      });
      return responseErr(ErrorCode.INVALID_PAYLOAD, parseResult.error.message);
    }

    const req = parseResult.value;
    logger.debug('Handled IPC request', {
      type: req.type,
      id: req.id,
    });

    switch (req.type) {
      case 'PING': {
        const data: PingResponseData = {
          pong: true,
          time: clock.now(),
          version,
        };
        return responseOk(data);
      }

      case 'GET_STATUS': {
        const settings = await getSettingsFromStorage(storage);
        const jobs = await deps.listJobs?.();
        const activeJobCount = jobs?.filter((job) => !isTerminalJobState(job.state)).length ?? 0;
        const data: StatusResponseData = {
          state: settings.paused ? 'paused' : activeJobCount > 0 ? 'syncing' : 'idle',
          activeJobCount,
          paused: settings.paused,
          version,
        };
        return responseOk(data);
      }

      case 'GET_SETTINGS': {
        const settings = await getSettingsFromStorage(storage);
        const data: SettingsResponseData = settings;
        return responseOk(data);
      }

      case 'UPDATE_SETTINGS': {
        const current = await getSettingsFromStorage(storage);
        const merged = { ...current, ...req.payload };
        const validation = parseSettings(merged);
        if (!validation.ok) {
          logger.warn('Invalid settings update payload', {
            error: validation.error.message,
          });
          return responseErr(ErrorCode.INVALID_PAYLOAD, validation.error.message);
        }

        const importPlanChanged =
          current.nameDir !== validation.value.nameDir ||
          current.assessmentGuard !== validation.value.assessmentGuard ||
          current.skipLanguages.join(',') !== validation.value.skipLanguages.join(',');
        if (importPlanChanged && importInFlight) {
          return responseErr(
            ErrorCode.VALIDATION_FAILED,
            'Pause the import and wait for its current batch before changing import settings.'
          );
        }
        await storage.set({ settings: validation.value });
        if (importPlanChanged && deps.bulkImport) await storage.remove([IMPORT_STORAGE_KEY]);
        if (current.paused && !validation.value.paused) await deps.resumeSync?.();
        logger.info('Updated settings successfully');
        const data: SettingsResponseData = validation.value;
        return responseOk(data);
      }

      case 'GET_DIAGNOSTICS': {
        const data: DiagnosticsResponseData = {
          entries: diagnostics.snapshot(),
        };
        return responseOk(data);
      }

      case 'GET_AUTH_STATUS': {
        const auth = await getAuthState(storage);
        const data: AuthStatusResponseData = {
          authenticated: Boolean(auth?.token),
          verified: Boolean(auth?.verified),
          username: auth?.username ?? null,
          ...(auth && auth.token
            ? {
                user: {
                  username: auth.username,
                  name: auth.name,
                  avatarUrl: auth.avatarUrl,
                  scope: auth.scope,
                  expiresAt: auth.expiresAt,
                },
              }
            : {}),
        };
        return responseOk(data);
      }

      case 'GITHUB_LOGIN_START': {
        const res = await startAuthFlow(
          { storage, alarms, clock, fetch: deps.fetch },
          req.payload.scope || 'repo'
        );
        if (!res.ok) {
          logger.warn('Failed to start GitHub device flow', { error: res.error.message });
          return responseErr(res.error.code, res.error.message);
        }
        const data: GitHubLoginStartResponseData = {
          status: res.value.status,
          displayCode: res.value.displayCode,
          verificationUri: res.value.verificationUri,
          expiresIn: Math.max(0, Math.round((res.value.expiresAt - clock.now()) / 1000)),
          interval: res.value.intervalSeconds,
        };
        return responseOk(data);
      }

      case 'GITHUB_LOGIN_STATUS': {
        const flow = await getAuthFlowState(storage);
        const data: GitHubLoginStatusResponseData = {
          status: flow.status,
          displayCode: flow.displayCode,
          verificationUri: flow.verificationUri,
          error: flow.error,
        };
        return responseOk(data);
      }

      case 'GITHUB_LOGIN_CANCEL': {
        await cancelAuthFlow({ storage, alarms, clock, fetch: deps.fetch });
        const data: SimpleOkResponseData = { ok: true };
        return responseOk(data);
      }

      case 'GITHUB_LOGOUT': {
        if (importInFlight)
          return responseErr(
            ErrorCode.VALIDATION_FAILED,
            'Wait for the current import operation to finish before disconnecting.'
          );
        await storage.remove([IMPORT_STORAGE_KEY, 'importHistory', 'importSelection']);
        await logout({ storage, alarms, clock, fetch: deps.fetch });
        const data: SimpleOkResponseData = { ok: true };
        return responseOk(data);
      }

      case 'GITHUB_VERIFY': {
        const auth = await getAuthState(storage);
        if (!auth?.token) {
          return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication required');
        }
        const client = createGitHubClient({
          fetch: deps.fetch,
          clock,
          tokenProvider: () => auth.token,
        });

        let userRes;
        try {
          userRes = await client.get('/user', {}, UserResponseSchema);
        } catch {
          return responseErr(ErrorCode.NETWORK, 'Network error verifying identity');
        }

        if (!userRes.ok) {
          if (userRes.error.status === 401 || userRes.error.code === ErrorCode.NEEDS_AUTH) {
            await storage.remove(['auth']);
            const flow = await getAuthFlowState(storage);
            await storage.set({
              authFlow: {
                ...flow,
                status: 'error',
                error: ErrorCode.NEEDS_AUTH,
              },
            });
            return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication expired or revoked');
          }
          if (userRes.error.code === ErrorCode.NETWORK) {
            return responseErr(ErrorCode.NETWORK, userRes.error.message);
          }
          return responseErr(userRes.error.code, userRes.error.message);
        }

        const updatedAuth: AuthState = {
          ...auth,
          username: userRes.value.login,
          name: userRes.value.name ?? undefined,
          avatarUrl: userRes.value.avatar_url ?? undefined,
          verified: true,
        };
        await storage.set({ auth: updatedAuth });

        const data: GitHubVerifyResponseData = {
          verified: true,
          username: userRes.value.login,
        };
        return responseOk(data);
      }

      case 'LIST_REPOS': {
        const client = await getGitHubClient();
        if (!client) {
          return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication required');
        }
        const reposRes = await listRepos(client, req.payload);
        if (!reposRes.ok) {
          logger.warn('Failed to list GitHub repositories', { error: reposRes.error.message });
          return responseErr(reposRes.error.code, reposRes.error.message);
        }
        const data: ListReposResponseData = { repos: reposRes.value };
        return responseOk(data);
      }

      case 'SELECT_REPO': {
        const client = await getGitHubClient();
        if (!client) {
          return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication required');
        }
        const { owner, name, branch, expectedPrivate } = req.payload;
        const verifyRes = await verifyRepo(client, owner, name);
        if (!verifyRes.ok) {
          logger.warn('Failed to verify GitHub repository', { error: verifyRes.error.message });
          return responseErr(verifyRes.error.code, verifyRes.error.message);
        }
        if (!verifyRes.value.exists) {
          return responseErr(ErrorCode.REPO_MISSING, 'Repository does not exist');
        }
        if (!verifyRes.value.canPush) {
          return responseErr(ErrorCode.REPO_MISSING, 'User lacks push access to repository');
        }
        if ((expectedPrivate ?? true) !== verifyRes.value.private) {
          return responseErr(
            ErrorCode.VALIDATION_FAILED,
            'Refresh the list and confirm the repository visibility before selecting it.'
          );
        }
        const repoSetting = {
          owner,
          name,
          branch: branch || verifyRes.value.defaultBranch,
          private: verifyRes.value.private,
        };
        const currentSettings = await getSettingsFromStorage(storage);
        const previous = currentSettings.repo;
        const changedTarget =
          previous?.owner.toLowerCase() !== owner.toLowerCase() ||
          previous?.name.toLowerCase() !== name.toLowerCase() ||
          previous?.branch !== repoSetting.branch;
        if (changedTarget && importInFlight) {
          return responseErr(
            ErrorCode.VALIDATION_FAILED,
            'Pause the import and wait for its current batch before changing repositories.'
          );
        }
        await storage.set({
          settings: {
            ...currentSettings,
            ...(changedTarget ? { nameDir: '' } : {}),
            repo: repoSetting,
          },
          ...(changedTarget ? { synced: { solves: {}, slugFolders: {} } } : {}),
        });
        if (changedTarget && deps.bulkImport) await storage.remove([IMPORT_STORAGE_KEY]);
        const data: SelectRepoResponseData = { ok: true, repo: verifyRes.value };
        return responseOk(data);
      }

      case 'UNLINK_REPO': {
        const settings = await getSettingsFromStorage(storage);
        if (importInFlight) {
          return responseErr(
            ErrorCode.VALIDATION_FAILED,
            'Pause the import and wait for its current batch before unlinking.'
          );
        }
        delete settings.repo;
        await storage.set({
          settings,
          onboardingComplete: false,
          synced: { solves: {}, slugFolders: {} },
        });
        if (deps.bulkImport) await storage.remove([IMPORT_STORAGE_KEY]);
        return responseOk({ ok: true } satisfies SimpleOkResponseData);
      }

      case 'CREATE_REPO': {
        const client = await getGitHubClient();
        if (!client) {
          return responseErr(ErrorCode.NEEDS_AUTH, 'GitHub authentication required');
        }
        const createRes = await createRepo(client, req.payload);
        if (!createRes.ok) {
          logger.warn('Failed to create GitHub repository', { error: createRes.error.message });
          return responseErr(createRes.error.code, createRes.error.message);
        }
        const data: CreateRepoResponseData = { ok: true, repo: createRes.value };
        return responseOk(data);
      }

      case 'GET_IMPORT_STATUS': {
        if (!deps.bulkImport) {
          return responseErr(ErrorCode.INTERNAL_ERROR, 'Bulk import unavailable');
        }
        return responseOk(await deps.bulkImport.getState());
      }

      case 'IMPORT_SCAN':
        return runImport((executor) => executor.scan());

      case 'IMPORT_START':
        return runImport(async (executor) => {
          const state = await executor.getState();
          if (state.state === 'ready' && (!req.payload.ids || req.payload.scanId !== state.scanId))
            return state;
          if (!['ready', 'paused', 'error'].includes(state.state)) return state;
          return executor.run({ ...req.payload, automatic: true, maxBatches: 1 });
        });

      case 'IMPORT_PAUSE': {
        if (!deps.bulkImport) {
          return responseErr(ErrorCode.INTERNAL_ERROR, 'Bulk import unavailable');
        }
        return responseOk(await deps.bulkImport.pause());
      }

      case 'IMPORT_CANCEL': {
        if (!deps.bulkImport) {
          return responseErr(ErrorCode.INTERNAL_ERROR, 'Bulk import unavailable');
        }
        return responseOk(await deps.bulkImport.cancel());
      }

      case 'IMPORT_RETRY_FAILED':
        return runImport((executor) => executor.retryFailedItem(req.payload.submissionId));

      default: {
        return responseErr(ErrorCode.BAD_REQUEST, 'Unsupported request type');
      }
    }
  };
}
