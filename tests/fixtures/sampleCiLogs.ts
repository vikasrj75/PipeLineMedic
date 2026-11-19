export const LOG_GH_CODE_DEFECT = `2026-11-18T09:14:01.100Z Job: test-backend-api
2026-11-18T09:14:01.120Z ##[group]Run actions/checkout@v4
2026-11-18T09:14:02.004Z Syncing repository: acme-corp/payments-api
2026-11-18T09:14:02.910Z ##[endgroup]
2026-11-18T09:14:03.000Z ##[group]Run Unit Tests
2026-11-18T09:14:03.112Z > payments-api@1.8.0 test
2026-11-18T09:14:03.113Z > vitest run src/services/refundCalculator.test.ts
2026-11-18T09:14:04.220Z npm warn deprecated sourcemap-codec@1.4.8: Please use @jridgewell/sourcemap-codec instead
2026-11-18T09:14:05.812Z FAIL src/services/refundCalculator.test.ts > calculateProratedRefund > handles null discount object
2026-11-18T09:14:05.813Z TypeError: Cannot read properties of null (reading 'percentage')
2026-11-18T09:14:05.814Z     at calculateProratedRefund (src/services/refundCalculator.ts:42:29)
2026-11-18T09:14:05.814Z     at Object.<anonymous> (src/services/refundCalculator.test.ts:19:14)
2026-11-18T09:14:05.815Z     at processTicksAndRejections (node:internal/process/task_queues:95:5)
2026-11-18T09:14:06.101Z ##[error]Process completed with exit code 1.
2026-11-18T09:14:06.105Z ##[endgroup]`;

export const LOG_GITLAB_FLAKY_TEST = `Running with gitlab-runner 17.4.0 (b921a8c4)
  on k8s-runner-pool-eu-west-1 x8K2p9s1
Job: e2e-checkout-integration
section_start:1763486401:prepare_executor
Preparing the "kubernetes" executor
Using image mcr.microsoft.com/playwright/python:v1.48.0-noble ...
section_end:1763486405:prepare_executor
section_start:1763486406:integration_tests
$ pytest tests/e2e/test_checkout_flow.py -v --reruns=0
============================= test session starts ==============================
tests/e2e/test_checkout_flow.py::test_cart_currency_switch PASSED [ 50%]
tests/e2e/test_checkout_flow.py::test_checkout_idempotency_lock FAILED [100%]
Traceback (most recent call last):
  File "tests/e2e/test_checkout_flow.py", line 119, in test_checkout_idempotency_lock
    await expect(page.get_by_test_id("order-receipt")).to_be_visible(timeout=5000)
playwright._impl._errors.TimeoutError: Locator.wait_for: Timeout 5000ms exceeded.
Call log:
  - waiting for get_by_test_id("order-receipt") to be visible
  - Warning: Redis distributed lock key "lock:cart:parallel-worker-2" held intermittently by concurrent worker for 4910ms
section_end:1763486425:integration_tests
ERROR: Job failed: command terminated with exit code 1`;

export const LOG_GH_DEPENDENCY = `2026-11-18T10:11:02.001Z ##[group]Run actions/checkout@v4
2026-11-18T10:11:02.500Z Syncing repository: acme-corp/web-portal
2026-11-18T10:11:03.010Z ##[endgroup]
2026-11-18T10:11:03.100Z ##[group]Install Dependencies
2026-11-18T10:11:03.150Z $ npm ci
2026-11-18T10:11:05.200Z npm warn deprecated inflight@1.0.6: This module is not supported
2026-11-18T10:11:05.450Z npm warn EBADENGINE Unsupported engine { package: '@acme/ui@3.1.0' }
2026-11-18T10:11:07.882Z npm error code ERESOLVE
2026-11-18T10:11:07.883Z npm error ERESOLVE could not resolve
2026-11-18T10:11:07.884Z npm error While resolving: @acme/design-system@5.0.0
2026-11-18T10:11:07.884Z npm error Found: react@18.3.1
2026-11-18T10:11:07.885Z npm error Could not resolve dependency:
2026-11-18T10:11:07.885Z npm error peer react@"^19.0.0" from @acme/design-system@5.0.0
2026-11-18T10:11:07.900Z ##[error]Process completed with exit code 1.
2026-11-18T10:11:07.905Z ##[endgroup]`;

export const LOG_JENKINS_INFRASTRUCTURE = `[18-Nov-2026 14:22:01] Started by user release-bot
[18-Nov-2026 14:22:01] [Pipeline] Start of Pipeline
[18-Nov-2026 14:22:02] [Pipeline] node
[18-Nov-2026 14:22:02] Running on jenkins-agent-mem-02 in /var/jenkins_home/workspace/ml-inference-worker
[18-Nov-2026 14:22:03] [Pipeline] stage
[18-Nov-2026 14:22:03] [Pipeline] { (Container Build)
[18-Nov-2026 14:22:04] [Pipeline] sh
[18-Nov-2026 14:22:04] + docker build -t acme/ml-inference:build-882 .
[18-Nov-2026 14:22:05] [WARNING] BuildKit cache mount threshold at 88% capacity
[18-Nov-2026 14:22:18] #12 [ 7/8] RUN pip install --no-cache-dir torch==2.4.1 transformers==4.45.0
[18-Nov-2026 14:22:49] ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device
[18-Nov-2026 14:22:49] OOMKilled: Container exceeded 4Gi runner memory cgroup limit during layer export
[18-Nov-2026 14:22:50] ERROR: script returned exit code 137
[18-Nov-2026 14:22:50] [Pipeline] }
[18-Nov-2026 14:22:51] [Pipeline] End of Pipeline
[18-Nov-2026 14:22:51] Finished: FAILURE`;

export const LOG_JENKINS_CONFIGURATION = `[2026/11/18 16:40:01] Started by user deploy-bot
[2026/11/18 16:40:01] [Pipeline] Start of Pipeline
[2026/11/18 16:40:02] [Pipeline] node
[2026/11/18 16:40:02] Running on jenkins-agent-prod-04 in /var/jenkins_home/workspace/orders-service-prod
[2026/11/18 16:40:03] [Pipeline] stage
[2026/11/18 16:40:03] [Pipeline] { (Helm Canary Deploy)
[2026/11/18 16:40:03] [Pipeline] withCredentials
[2026/11/18 16:40:04] + helm upgrade --install orders-canary ./charts/orders --namespace production-canary
[2026/11/18 16:40:05] [WARNING] Helm chart values.yaml omits optional podDisruptionBudget key
[2026/11/18 16:40:06] Error: Kubernetes cluster unreachable: Get "https://eks-prod.internal/version": token expired (OIDC token expired)
[2026/11/18 16:40:06] error: You must be logged in to the server (Unauthorized)
[2026/11/18 16:40:06] ERROR: script returned exit code 1
[2026/11/18 16:40:07] [Pipeline] }
[2026/11/18 16:40:07] [Pipeline] End of Pipeline
[2026/11/18 16:40:07] Finished: FAILURE`;

export const LOG_GITLAB_MULTI_FAILURE = `Running with gitlab-runner 17.5.1 (99a2bc1)
  on docker-builder-us-east runner01
Job: build-and-verify-monorepo
section_start:1763500001:install_deps
$ npm ci --workspace=packages/core
npm error code E404
npm error 404 Not Found - GET https://registry.npmjs.org/@acme%2Finternal-crypto/-/internal-crypto-9.9.9.tgz
ERROR: npm ERR! 404 '@acme/internal-crypto@9.9.9' is not in this registry.
section_end:1763500010:install_deps
section_start:1763500012:compile_and_test
$ npx tsc --noEmit && vitest run
src/auth/tokenValidator.ts(58,12): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
    at validateJwtPayload (src/auth/tokenValidator.ts:58:12)
    at verifySession (src/auth/session.ts:24:9)
section_end:1763500020:compile_and_test
ERROR: Job failed: command terminated with exit code 2`;

export const LOG_REPEATED_ERRORS = `2026-11-18T11:00:01Z Job: db-migration-runner
2026-11-18T11:00:01Z ##[group]Run database migrations
2026-11-18T11:00:02Z $ npx prisma migrate deploy
2026-11-18T11:00:03Z Attempt #1 failed: Error: P1001: ECONNREFUSED 10.0.4.12:5432 Can't reach database server
2026-11-18T11:00:08Z Waiting 5s before retry...
2026-11-18T11:00:09Z info: checking tcp readiness
2026-11-18T11:00:10Z info: retrying connection
2026-11-18T11:00:11Z info: pool stats empty
2026-11-18T11:00:12Z info: resolving host
2026-11-18T11:00:13Z info: connecting
2026-11-18T11:00:14Z info: socket open attempt
2026-11-18T11:00:15Z info: tls handshake
2026-11-18T11:00:16Z info: waiting
2026-11-18T11:00:17Z info: waiting
2026-11-18T11:00:18Z info: waiting
2026-11-18T11:00:19Z info: waiting
2026-11-18T11:00:20Z info: waiting
2026-11-18T11:00:21Z info: waiting
2026-11-18T11:00:22Z info: waiting
2026-11-18T11:00:23Z info: waiting
2026-11-18T11:00:24Z Attempt #2 failed: Error: P1001: ECONNREFUSED 10.0.4.12:5432 Can't reach database server
2026-11-18T11:00:25Z info: backoff 10s
2026-11-18T11:00:26Z info: line
2026-11-18T11:00:27Z info: line
2026-11-18T11:00:28Z info: line
2026-11-18T11:00:29Z info: line
2026-11-18T11:00:30Z info: line
2026-11-18T11:00:31Z info: line
2026-11-18T11:00:32Z info: line
2026-11-18T11:00:33Z info: line
2026-11-18T11:00:34Z info: line
2026-11-18T11:00:35Z info: line
2026-11-18T11:00:36Z info: line
2026-11-18T11:00:37Z info: line
2026-11-18T11:00:38Z info: line
2026-11-18T11:00:39Z info: line
2026-11-18T11:00:40Z info: line
2026-11-18T11:00:41Z Attempt #3 failed: Error: P1001: ECONNREFUSED 10.0.4.12:5432 Can't reach database server
2026-11-18T11:00:42Z ##[error]Process completed with exit code 1.
2026-11-18T11:00:42Z ##[endgroup]`;

export const LOG_WARNINGS_ONLY_HEALTHY = `[2026-11-18T12:00:01Z] [Pipeline] Start of Pipeline
[2026-11-18T12:00:02Z] Running on jenkins-agent-01 in /var/jenkins_home/workspace/lint-check
[2026-11-18T12:00:03Z] [Pipeline] { (Lint & Test)
[2026-11-18T12:00:04Z] + npm run lint
[2026-11-18T12:00:05Z] npm warn deprecated rimraf@3.0.2: Rimraf versions prior to v4 are no longer supported
[2026-11-18T12:00:06Z] [WARNING] ESLint found 0 errors, 12 warnings
[2026-11-18T12:00:07Z] DeprecationWarning: Buffer() is deprecated due to security and usability issues
[2026-11-18T12:00:08Z] ::warning file=src/utils/date.ts,line=10::Consider using Intl.DateTimeFormat
[2026-11-18T12:00:09Z] [INFO] Tests run: 84, Failures: 0, Errors: 0, Skipped: 0
[2026-11-18T12:00:10Z] [Pipeline] }
[2026-11-18T12:00:11Z] [Pipeline] End of Pipeline
[2026-11-18T12:00:11Z] Finished: SUCCESS`;

export const LOG_WARNINGS_MIXED_WITH_ERROR = `2026-11-18T13:05:00Z ##[group]Typecheck & Lint
2026-11-18T13:05:01Z Syncing repository: acme-corp/ui-kit
2026-11-18T13:05:02Z npm warn deprecated legacy-pkg@1.0.0: obsolete
2026-11-18T13:05:03Z ::warning file=src/Button.tsx,line=4::Unused prop className
2026-11-18T13:05:04Z ExperimentalWarning: Custom ESM Loaders is an experimental feature
2026-11-18T13:05:05Z warning TS6133: 'unusedHelper' is declared but its value is never read.
2026-11-18T13:05:06Z src/components/Modal.tsx(88,15): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.
2026-11-18T13:05:07Z ##[error]Process completed with exit code 2.
2026-11-18T13:05:08Z ##[endgroup]`;

export const LOG_INCOMPLETE_CUTOFF = `2026-11-18T15:10:01Z ##[group]Run actions/checkout@v4
2026-11-18T15:10:02Z Syncing repository: acme-corp/edge-worker
2026-11-18T15:10:03Z ##[endgroup]
2026-11-18T15:10:04Z ##[group]Run Integration Suite
2026-11-18T15:10:05Z $ node ./scripts/run-e2e.mjs
2026-11-18T15:10:09Z ReferenceError: globalConfig is not defined
2026-11-18T15:10:09Z     at bootstrapWorker (src/worker/init.ts:17:5)
2026-11-18T15:10:09Z     at async main (src/worker/init.ts:44:3)`;

export const LOG_NO_FAILURE_MARKERS = `Nov 18 17:02:11 ci-node-08 Starting pipeline runner v3.2.0
Nov 18 17:02:12 ci-node-08 Loading environment variables from vault
Nov 18 17:02:14 ci-node-08 Building artifact bundle-linux-amd64
Nov 18 17:02:19 ci-node-08 Worker heartbeat ok, memory usage 41%
Nov 18 17:02:24 ci-node-08 Stream closed unexpectedly by remote host`;

export const LOG_JSON_GITHUB_ACTIONS = JSON.stringify({
  job: 'deploy-preview',
  steps: [
    {
      timestamp: '2026-11-18T19:00:01Z',
      stage: 'Checkout',
      level: 'info',
      message: '##[group]Run actions/checkout@v4\nSyncing repository: acme-corp/docs-site\n##[endgroup]',
    },
    {
      timestamp: '2026-11-18T19:00:14Z',
      stage: 'Build Site',
      level: 'error',
      message:
        "##[group]Build Site\nError: Cannot find module '@acme/mdx-compiler'\n    at resolvePlugin (src/build/mdx.ts:12:18)\n##[error]Process completed with exit code 1.\n##[endgroup]",
    },
  ],
});

export function buildVeryLargeLog(lineCount: number): string {
  const lines: string[] = [
    '2026-11-18T18:00:00Z Job: monorepo-full-build',
    '2026-11-18T18:00:01Z ##[group]Run actions/checkout@v4',
    '2026-11-18T18:00:02Z Syncing repository: acme-corp/monorepo',
    '2026-11-18T18:00:03Z ##[endgroup]',
    '2026-11-18T18:00:04Z ##[group]Build All Workspaces',
  ];
  const errorLineIdx = Math.floor(lineCount * 0.55);
  for (let i = 0; i < lineCount; i++) {
    if (i === errorLineIdx) {
      lines.push(
        '2026-11-18T18:04:12Z [webpack-cli] FATAL: JavaScript heap out of memory during production bundle',
        '2026-11-18T18:04:12Z     at MemoryChunkAllocator (packages/bundler/chunk.ts:112:9)',
        '2026-11-18T18:04:13Z ##[error]Process completed with exit code 134.'
      );
    } else if (i % 500 === 0) {
      lines.push(`2026-11-18T18:02:00Z npm warn deprecated legacy-subdep-${i}@1.0.0: obsolete`);
    } else {
      lines.push(`2026-11-18T18:02:00Z [info] compiling module batch #${i} in packages/core/src/mod_${i}.ts`);
    }
  }
  lines.push('2026-11-18T18:06:00Z ##[endgroup]');
  return lines.join('\n');
}
