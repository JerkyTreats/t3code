// oxlint-disable effecttsgo/node-builtin-import -- The standalone release check reads workflow files directly.
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { parse } from "yaml";

import {
  CHECKOUT_ACTION as SERVER_IMAGE_CHECKOUT_ACTION,
  LOGIN_ACTION as SERVER_IMAGE_LOGIN_ACTION,
  SCANNER_DEPENDENCY_BOOTSTRAP,
  SETUP_BUILDX_ACTION as SERVER_IMAGE_SETUP_BUILDX_ACTION,
  SETUP_NODE_ACTION as SERVER_IMAGE_SETUP_NODE_ACTION,
} from "./server-image-workflow-safety.ts";

export const EXACT_ORIGIN_REPOSITORY = "JerkyTreats/t3code";
export const EXACT_ORIGIN_URL = "https://github.com/JerkyTreats/t3code.git";
export const EXACT_SERVER_IMAGE = "ghcr.io/jerkytreats/t3code-server";

const DESKTOP_VALIDATION_WORKFLOW = "desktop-artifact-validation.yml";
const SERVER_IMAGE_WORKFLOW = "build-t3code-server-image.yml";
const EXACT_SERVER_IMAGE_JOB_GUARD = [
  "github.repository == 'JerkyTreats/t3code'",
  "github.ref == 'refs/heads/main'",
  "(github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
].join(" && ");
const CHECKOUT_ACTION = "actions/checkout@v6";
const CHECKOUT_PINNED_ACTION = "actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803";
const CHECKOUT_ACTIONS = new Set([
  CHECKOUT_ACTION,
  CHECKOUT_PINNED_ACTION,
  SERVER_IMAGE_CHECKOUT_ACTION,
]);
// Local composite actions are accepted only by the exact reviewed action.yml digest.
// Each one is read-only: mirror selection, dependency install from cache, or a
// credential-free local Git diff that decides which CI jobs run.
const REVIEWED_LOCAL_ACTIONS: ReadonlyMap<string, string> = new Map([
  [
    "./.github/actions/setup-apt-mirrors",
    "fc35dfce09d9d525a4bbfc20cfe5322917f76743117937fb8c0c77f00990b248",
  ],
  [
    "./.github/actions/setup-ci-deps",
    "0c4262749ef477192eef714288f5fabc947b896ead89610c47e882796ed97423",
  ],
  [
    "./.github/actions/ci-changes",
    "a3b4a0a91bfeac878a4a7accaafcf0ae1d6efae0a49fa1c34c989fec3d92c223",
  ],
  [
    "./.github/actions/fork-test-results",
    "f97a177576e52fb4a1dec8460ab83a22959602061d4629c6b73844a309afc77f",
  ],
]);
const UPSTREAM_TARGET_PATTERN = /(?:github\.com\/|ghcr\.io\/)?pingdotgg\/t3code/iu;
const DYNAMIC_CONTAINER_NAMESPACE_PATTERN = /ghcr\.io\/[^\s"']*\$\{\{/iu;
const ANDROID_EMULATOR_RUNNER_ACTIONS = new Set([
  "reactivecircus/android-emulator-runner@v2",
  "reactivecircus/android-emulator-runner@a421e43855164a8197daf9d8d40fe71c6996bb0d",
]);
// Upstream pins read-only actions to immutable commits; each pin is the reviewed
// revision of the tag listed beside it.
const ALLOWED_NON_PUBLICATION_ACTIONS = new Set([
  CHECKOUT_ACTION,
  CHECKOUT_PINNED_ACTION,
  SERVER_IMAGE_CHECKOUT_ACTION,
  "actions/cache@v6",
  "actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  "actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  "actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  "actions/setup-java@v5",
  "actions/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961",
  "actions/upload-artifact@v7",
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
  "actions/download-artifact@v8",
  "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
  "docker/setup-buildx-action@v4",
  "dtolnay/rust-toolchain@stable",
  "gradle/actions/setup-gradle@v5",
  "gradle/actions/setup-gradle@0723195856401067f7a2779048b490ace7a47d7c",
  ...ANDROID_EMULATOR_RUNNER_ACTIONS,
  "voidzero-dev/setup-vp@v1",
  "voidzero-dev/setup-vp@250f29ce396baf5e8f24498e17c0dfdebabc26eb",
]);
const SERVER_IMAGE_ACTIONS = new Set([
  SERVER_IMAGE_CHECKOUT_ACTION,
  SERVER_IMAGE_SETUP_NODE_ACTION,
  SERVER_IMAGE_SETUP_BUILDX_ACTION,
  SERVER_IMAGE_LOGIN_ACTION,
]);
const SERVER_IMAGE_MUTATION_RUN_DIGESTS = new Set([
  "8f558399233b6fec115b4bfbc154fc61bf65ab6079fa504d0fda6a0040d07ec9",
]);
const READ_ONLY_RUN_SOURCES = new Set([
  "node --test .github/scripts/check-nightly-release.test.cjs .github/scripts/thread-transfer-report.test.cjs",
  "vp run test:cached -- --shard ${{ matrix.shard }}/${{ strategy.job-total }} --concurrency 4 --uncached apps/server/benchmarks/transferBudgetV2.integration.test.ts --uncached apps/server/benchmarks/wireTransferBenchmark.integration.test.ts --verify-hits 1 apps/server",
  "node apps/server/node_modules/playwright-core/cli.js install --with-deps --only-shell chromium",
  "brew bundle install --file apps/mobile/Brewfile",
  'echo "version=$(node -p "require(\'./apps/web/node_modules/playwright/package.json\').version")" >> "$GITHUB_OUTPUT"',
  'echo "version=$(node -p "require(\'./apps/server/node_modules/playwright-core/package.json\').version")" >> "$GITHUB_OUTPUT"',
  "node apps/web/node_modules/playwright/cli.js install --only-shell chromium",
  "node apps/server/node_modules/playwright-core/cli.js install --only-shell chromium",
  "npm install --global agent-device@0.22.0",
  "vp run --filter @t3tools/source-control-github generate --check",
  "vp run --filter t3 generate --check",
  "vp run --filter @t3tools/issue-tracker-linear generate --check",
  "vp run html-render:generate --check",
  "vp run i18n:check",
  "cargo fmt --manifest-path native/resource-monitor/Cargo.toml -- --check",
  "cargo test --locked --manifest-path native/resource-monitor/Cargo.toml",
  "node scripts/lib/release-workflow-safety.ts",
  "node scripts/lib/server-image-workflow-safety.ts",
  "node scripts/server-image-smoke.ts",
  "node apps/desktop/scripts/verify-preload-bundle.mjs",
  "node apps/web/scripts/verify-eager-chunks.ts",
  // Upstream production web boot check: local build, headless Chromium, no network.
  "node apps/web/scripts/verify-built-boot.ts",
  "pnpm test:quattro",
  'pnpm screenshots:mobile --platform android --appearance "${{ inputs.appearance }}" --theme "${{ inputs.theme }}" --validate-only',
  'pnpm screenshots:mobile --platform ios --appearance "${{ inputs.appearance }}" --theme "${{ inputs.theme }}"',
  'pnpm screenshots:mobile --platform ios --appearance "${{ inputs.appearance }}" --theme "${{ inputs.theme }}" --validate-only',
  "python3 -B .github/scripts/stage-preview-bundle.test.py",
  "node --test .github/scripts/check-nightly-release.test.cjs",
  "vp check",
  "vpr check",
  "vp run knip:check",
  "vp run --filter @t3tools/desktop ensure:electron",
  "vp run --filter t3 test --shard ${{ matrix.shard }}/${{ strategy.job-total }}",
  "vp run --parallel --concurrency-limit 4 --filter '!t3' --filter '!@t3tools/monorepo' test",
  "vp run --parallel --concurrency-limit 4 --filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web' test",
  "vp run --filter @t3tools/web test --shard ${{ matrix.shard }}/${{ strategy.job-total }}",
  "vp run build:desktop",
  "vp run dist:desktop:linux",
  "vp run lint:mobile",
  "vp run test",
  "vp test run benchmarks/wireEfficiency.test.ts",
]);
// Multiline shell is accepted only by an exact content digest. This keeps the
// authority review local to this file without normalizing away shell meaning.
const READ_ONLY_MULTILINE_RUN_DIGESTS = new Set([
  "150efe2a816057d51fe02740929542091dcd4e8c14a4d786ef7ec9fb1d4dd3ef",
  "7cd1c1fd27b546defacc372aacc401869510ae2213550a2b371eb325b5919c85",
  "933695f82fa753e39eea27477d0e1ca5ea944b0e6d027a07fa745eeaf17b6f67",
  "dd26b55893c7a4783c0728b7b72c5507c75b97371da6398a6663cd3a28a6a759",
  "ecd6a1dd5bd69afecdf01f84a21e8a7a3eefecb3e36adb792cec8621d3061d9d",
  "dc774b7ba5340fb6b9fda165c0b09ca1bd3caf34dd46183649b1ceead4ae0e5a",
  "21e2c7eb38e0958ca12a7aeb48a1391a322c6b0ca20fd39d65bb2c57d83e3ce3",
  "2620bce32ad637da57217092480e8ddca985812cf0dbf8ae8a891ca8fd658290",
  "085a0164f4dbe086b88f9dea1af1a201350d28446f9f925c5ab123c13b3bda99",
  "e6151ae3575267412eeda576be63bdbe8b8c71c20fbeb807b98bdf617921c29c",
  "7ae220f87b343e58353d03f1d28183530574ad9cf52d15168bb25e165420a5c4",
  "1471d4c8bf06b47e6c219fe500cc9325b7079eb9fb9f17cdfcbf109393e211c0",
  "ded2b9646d2e7a9c558b624278e5a7cbbf19b94bfb7d57c146f9d50998a63adb",
  "e69c9e976a23ee3e405111a460087aa7095fe1203cf036d43e25506fd87019f0",
  "c21bd18295ed6471015ac5afd3b5377edc2a957005be63c47ba82d2c5f9528d2",
  "23e155c1bdfb5dda3d99db1d69f8d8d844a0bc3f5de3cf1de388406a528e49c7",
  "f49051a371cf61458c754114be69308cd5a5f25b9a64ff62be406a734db1ca5e",
  "27908de417119324ff0990cd7aac3245803524aab0192bd9de66612b64decadf",
  "ebe771316f705cdb97863284ed8364722d6f5683472fd67a4c81a89547c01c7e",
  "f63ca73086445e1619f6224333d7215fbc76b138047ce7425d4f02853ba45c9e",
  "61c74164d6e160a58476fd65fd77914e251ad283a867569e84b6296f911a6d37",
  "12f50fd48fe1355d32721674cd800dd7912bf534e580c45b6d0a11bd0d41570d",
  "2a059c00011fff2b1effb058f4f92e9419396d0107fd4cbb2e3ed511fbb20e97",
  "4ad23a42ff8d14b1398124690c5189f96bd6b1929d5c4d15fe2801b9dfb58063",
  "561c8d57a245511ff11fa46021af2b82cc873b5766473aac2a38eaa06cd96631",
  "76bdb625389dce3b048dcae9939ff4665dd08cdb6298a8a4ae93725b29a0779e",
  "9e8ce5b6a87f21e71f416a33e2943750bfc7ff805b2688e3c1d876fd05a97fe4",
  "9a410ff05fb86ac2a617cbd3f90869391c4793aca5544d0ebb5e6aed6c3a76c4",
  "c840f9379680838474a53e132533f7a8181b20351d6f742d1f5d81ccb829e85e",
  "dced7f3ba925453ca9a6f7a4f288e3a31659661fc48457128e36f2ba4005be17",
  "dd8f468b7c48185308e9fe2854ba5146a2ce41d96105c338c2ab2a75bd1a6257",
  "afc5bf24b4f6c3ca8a44268d757d011e4e019405d4d16609af4b5bf3680ab41a",
  "e7f6223a07c059b512271135e03dc4a830ef815c375ce0e5dc70ba7084f52660",
  "f4b1bb27f25f1dd05c1561c913f12c1423ccd17a98f6b6b21b55db641877374d",
  "5df6ea6c5ca68310ac0d4eef701d7829fcdd6a474f3c990fb076ea957d4cd7eb",
  "f850b97ab23db02c82190771b2e15b1ab3d709ed324129e16c9a2774331d7100",
  "52b47b10742d48ed16acea0c567cddfd5c47787f5c22a3dcb0dcaee628e58ef2",
  "7193305756a77a35e9a98f1c974810d4aedfa3cb9b82ac2c4e6c465f7141950c",
  // Reviewed read-only CI test step (vp run test piped through ASCII surrogate-pair escaping).
  "c2b441b4681923df28b43a62c5c456886a3621e9bfa2b3ab5de1b6d29a50c013",
  // Reviewed read-only mobile screenshot workflow pnpm PATH setup.
  "52098c0eb08da8de6d071084b6797d70133d3f483b5558fca3c4993faf11de19",
]);
const FORBIDDEN_COMMAND_PATTERNS = [
  /\bgit\s+push\b/iu,
  /\bgh\s+(?:api|release|workflow)\b/iu,
  /\b(?:docker|podman|buildah|oras)\s+(?:buildx\s+\S+\s+--push|push)\b/iu,
  /\bskopeo\s+copy\b/iu,
  /\bcrane\s+(?:copy|push)\b/iu,
  /\bcurl\b[^\n]*(?:ghcr\.io|\/v2\/)/iu,
  /\b(?:npm|pnpm)\s+publish\b/iu,
  /\bvp\s+(?:pm\s+)?publish\b/iu,
  /\bvercel(?:@[^\s]+)?\s+(?:deploy|alias)\b/iu,
  /\beas\s+(?:build|submit|update)\b/iu,
  /\bdeploy\s+--stage\b/iu,
  /notify-discord-release/iu,
  /packaging\/aur\/scripts\/release/iu,
] as const;
const GITHUB_API_MUTATION_PATTERN =
  /github\.rest\.[A-Za-z0-9_]+\.(?:add|cancel|create|delete|dismiss|lock|merge|remove|request|set|submit|unlock|update)[A-Za-z0-9_]*/u;

type UnknownRecord = Record<string, unknown>;

function fail(message: string): never {
  throw new Error(message);
}

function requireRecord(value: unknown, label: string): UnknownRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(`${label} must be a mapping.`);
  }
  return value as UnknownRecord;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    return fail(`${label} must be a string.`);
  }
  return value;
}

function parseWorkflow(source: string, workflowFile: string): UnknownRecord {
  try {
    return requireRecord(parse(source), workflowFile);
  } catch (cause) {
    throw new Error(`${workflowFile} is not a valid workflow mapping.`, { cause });
  }
}

function referencesCredentialContext(expression: string): boolean {
  return (
    /\bsecrets\b/iu.test(expression) ||
    (/\bgithub\b/iu.test(expression) && /\btoken\b/iu.test(expression))
  );
}

function credentialExpressions(source: string): ReadonlyArray<string> {
  return [...source.matchAll(/\$\{\{([\s\S]*?)\}\}/gu)]
    .map((match) => match[1]?.trim() ?? "")
    .filter(referencesCredentialContext);
}

function credentialConditions(value: unknown): ReadonlyArray<string> {
  if (Array.isArray(value)) {
    return value.flatMap(credentialConditions);
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, nested]) => {
    if (key === "if" && typeof nested === "string" && referencesCredentialContext(nested)) {
      return [nested];
    }
    return credentialConditions(nested);
  });
}

function permissionsEntries(
  value: unknown,
  label: string,
): ReadonlyArray<readonly [string, string]> {
  if (value === undefined) return [];
  if (value === "read-all") return [["*", "read"]];
  if (value === "write-all") return [["*", "write"]];
  const permissions = requireRecord(value, label);
  return Object.entries(permissions).map(([name, permission]) => [
    name,
    requireString(permission, `${label}.${name}`),
  ]);
}

function hasWritePermission(value: unknown, label: string): boolean {
  return permissionsEntries(value, label).some(([, permission]) => permission === "write");
}

function requireExactPermissions(
  value: unknown,
  expected: Readonly<Record<string, string>>,
  label: string,
): void {
  const actual = [...permissionsEntries(value, label)].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const wanted = Object.entries(expected).sort(([left], [right]) => left.localeCompare(right));
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    fail(`${label} permissions must be exactly ${JSON.stringify(expected)}.`);
  }
}

function requireExplicitReadOnlyPermissions(value: unknown, label: string): void {
  if (value === undefined) {
    fail(`${label} must explicitly declare read-only or empty permissions.`);
  }
  const actual = [...permissionsEntries(value, label)].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const empty: ReadonlyArray<readonly [string, string]> = [];
  const contentsRead: ReadonlyArray<readonly [string, string]> = [["contents", "read"]];
  if (
    JSON.stringify(actual) !== JSON.stringify(empty) &&
    JSON.stringify(actual) !== JSON.stringify(contentsRead)
  ) {
    fail(`${label} must explicitly declare exactly contents read or empty permissions.`);
  }
}

function conditionHasExactOriginGuard(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const condition = value.trim().replace(/^\$\{\{\s*/u, "");
  return /^github\.repository\s*==\s*['"]JerkyTreats\/t3code['"]\s*(?:&&|$)/u.test(condition);
}

function conditionHasExactMainRefGuard(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return /\bgithub\.ref\s*==\s*['"]refs\/heads\/main['"]/u.test(value);
}

function conditionIsExactServerImageGuard(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.replaceAll(/\s+/gu, " ").trim() === EXACT_SERVER_IMAGE_JOB_GUARD
  );
}

function workflowTriggers(workflow: UnknownRecord, label: string): UnknownRecord {
  return requireRecord(workflow.on, `${label}.on`);
}

function requireMainPushTrigger(workflow: UnknownRecord, label: string): void {
  const triggers = workflowTriggers(workflow, label);
  const push = requireRecord(triggers.push, `${label}.on.push`);
  const branches = push.branches;
  if (!Array.isArray(branches) || branches.length !== 1 || branches[0] !== "main") {
    fail(`${label} must target only the main branch.`);
  }
}

function assertNoUnauthorizedProductionTrigger(workflow: UnknownRecord, label: string): void {
  const triggers = workflowTriggers(workflow, label);
  const safeTriggers = new Set(["pull_request", "push", "workflow_dispatch"]);
  for (const trigger of Object.keys(triggers)) {
    if (!safeTriggers.has(trigger)) {
      fail(`${label} uses unauthorized privileged trigger ${trigger}.`);
    }
  }
  const push = triggers.push;
  if (push !== undefined && typeof push === "object" && push !== null && !Array.isArray(push)) {
    if ("tags" in push || "tags-ignore" in push) {
      fail(`${label} may not use tag publication triggers.`);
    }
  }
}

function assertCheckoutDoesNotPersistCredentials(step: UnknownRecord, label: string): void {
  if (typeof step.uses !== "string" || !CHECKOUT_ACTIONS.has(step.uses)) return;
  const withOptions = requireRecord(step.with, `${label}.with`);
  if (withOptions["persist-credentials"] !== false) {
    fail(`${label} must set checkout persist-credentials to false.`);
  }
  if ("token" in withOptions) {
    fail(`${label} may not override the checkout token.`);
  }
}

function runSourceDigest(source: string): string {
  return NodeCrypto.createHash("sha256").update(source).digest("hex");
}

function assertReviewedLocalAction(repositoryRoot: string, action: string, label: string): boolean {
  const reviewedDigest = REVIEWED_LOCAL_ACTIONS.get(action);
  if (reviewedDigest === undefined) return false;
  const actionDirectory = NodePath.join(repositoryRoot, action);
  const actionFile = NodePath.join(actionDirectory, "action.yml");
  const directoryStat = NodeFS.lstatSync(actionDirectory);
  const actionStat = NodeFS.lstatSync(actionFile);
  const entries = NodeFS.readdirSync(actionDirectory).sort();
  if (
    !directoryStat.isDirectory() ||
    directoryStat.isSymbolicLink() ||
    !actionStat.isFile() ||
    actionStat.isSymbolicLink() ||
    JSON.stringify(entries) !== JSON.stringify(["action.yml"]) ||
    runSourceDigest(NodeFS.readFileSync(actionFile, "utf8")) !== reviewedDigest
  ) {
    fail(`${label} local action content does not match the reviewed source.`);
  }
  return true;
}

function assertAllowedStep(
  step: UnknownRecord,
  label: string,
  isServerImageWriter: boolean,
  repositoryRoot: string,
): void {
  const hasAction = typeof step.uses === "string";
  const hasCommand = typeof step.run === "string";
  if (hasAction === hasCommand) {
    fail(`${label} must contain exactly one allowlisted action or command.`);
  }

  if (hasAction) {
    const action = step.uses as string;
    if (assertReviewedLocalAction(repositoryRoot, action, label)) {
      if (isServerImageWriter) {
        fail(`${label} may not use a local action in the image publication job.`);
      }
      return;
    }
    const allowed = isServerImageWriter
      ? SERVER_IMAGE_ACTIONS.has(action)
      : ALLOWED_NON_PUBLICATION_ACTIONS.has(action);
    if (!allowed) {
      fail(`${label} uses a workflow action that is not allowlisted: ${action}.`);
    }
    if (ANDROID_EMULATOR_RUNNER_ACTIONS.has(action)) {
      const withOptions = requireRecord(step.with, `${label}.with`);
      if (
        withOptions.script !==
        'pnpm screenshots:mobile --platform android --appearance "${{ inputs.appearance }}" --theme "${{ inputs.theme }}"'
      ) {
        fail(`${label} uses a command-bearing action input that is not allowlisted.`);
      }
    }
    return;
  }

  const command = step.run as string;
  const digest = runSourceDigest(command);
  const isServerImageMutationRun =
    isServerImageWriter && SERVER_IMAGE_MUTATION_RUN_DIGESTS.has(digest);
  const forbiddenCommand = FORBIDDEN_COMMAND_PATTERNS.find((pattern) => pattern.test(command));
  if (forbiddenCommand && !isServerImageMutationRun) {
    fail(`${label} contains an unauthorized publication or deployment command.`);
  }
  if (GITHUB_API_MUTATION_PATTERN.test(command)) {
    fail(`${label} contains an unauthorized GitHub mutation command.`);
  }
  const allowed = command.includes("\n")
    ? READ_ONLY_MULTILINE_RUN_DIGESTS.has(digest) ||
      isServerImageMutationRun ||
      (isServerImageWriter && command === SCANNER_DEPENDENCY_BOOTSTRAP)
    : READ_ONLY_RUN_SOURCES.has(command);
  if (!allowed) {
    fail(`${label} uses a workflow command that is not allowlisted.`);
  }
}

function assertJobSafety(
  job: UnknownRecord,
  label: string,
  isServerImageWriter: boolean,
  repositoryRoot: string,
): void {
  if (isServerImageWriter) {
    requireExactPermissions(
      job.permissions,
      { contents: "read", packages: "write" },
      `${label}.permissions`,
    );
    if (!conditionIsExactServerImageGuard(job.if)) {
      fail(`${label} has F20 write permission without the exact publication guard.`);
    }
  } else {
    if (hasWritePermission(job.permissions, `${label}.permissions`)) {
      fail(`${label} has write permission outside the sole F20 image authority.`);
    }
    requireExplicitReadOnlyPermissions(job.permissions, `${label}.permissions`);
  }

  if ("uses" in job) {
    const secretDetail = job.secrets === "inherit" ? " with secrets inherit" : "";
    fail(`${label} uses an unauthorized reusable workflow job${secretDetail}.`);
  }

  if (!Array.isArray(job.steps)) return;
  for (const [index, rawStep] of job.steps.entries()) {
    const step = requireRecord(rawStep, `${label}.steps.${index}`);
    const stepLabel = `${label}.steps.${index}`;
    assertCheckoutDoesNotPersistCredentials(step, stepLabel);
    assertAllowedStep(step, stepLabel, isServerImageWriter, repositoryRoot);
  }
}

function assertDesktopValidationWorkflow(workflow: UnknownRecord, workflowFile: string): void {
  const label = workflowFile;
  const triggers = workflowTriggers(workflow, label);
  if (JSON.stringify(Object.keys(triggers).sort()) !== JSON.stringify(["push"])) {
    fail(`${label} must use only the push trigger.`);
  }
  requireMainPushTrigger(workflow, label);
  requireExactPermissions(workflow.permissions, { contents: "read" }, label);

  const jobs = requireRecord(workflow.jobs, `${label}.jobs`);
  const validate = requireRecord(jobs.validate, `${label}.jobs.validate`);
  if (!conditionHasExactOriginGuard(validate.if) || !conditionHasExactMainRefGuard(validate.if)) {
    fail(`${label}.jobs.validate must guard exact origin and exact main ref.`);
  }
  requireExactPermissions(validate.permissions, { contents: "read" }, `${label}.jobs.validate`);

  const source = JSON.stringify(workflow);
  if (/actions\/upload-artifact@/iu.test(source)) {
    fail(`${label} may not upload the validation artifact.`);
  }
  if (/\$\{\{\s*(?:secrets|github\.token)\b/iu.test(source)) {
    fail(`${label} may not consume credentials.`);
  }
}

function assertServerImageWorkflow(workflow: UnknownRecord, workflowFile: string): void {
  const label = workflowFile;
  const triggers = workflowTriggers(workflow, label);
  const triggerNames = Object.keys(triggers).sort();
  if (JSON.stringify(triggerNames) !== JSON.stringify(["push", "workflow_dispatch"])) {
    fail(`${label} triggers must be exactly push and workflow_dispatch.`);
  }
  requireMainPushTrigger(workflow, label);
  requireExactPermissions(workflow.permissions, { contents: "read" }, label);

  const workflowEnvironment = requireRecord(workflow.env, `${label}.env`);
  if (workflowEnvironment.IMAGE_NAME !== EXACT_SERVER_IMAGE) {
    fail(`${label} IMAGE_NAME must be the exact origin container namespace.`);
  }

  const jobs = requireRecord(workflow.jobs, `${label}.jobs`);
  const packageWriters = Object.entries(jobs).filter(([jobName, rawJob]) =>
    hasWritePermission(
      requireRecord(rawJob, `${label}.jobs.${jobName}`).permissions,
      `${label}.jobs.${jobName}.permissions`,
    ),
  );
  if (packageWriters.length !== 1) {
    fail(`${label} must have exactly one write-capable image job.`);
  }
  const [jobName, rawJob] = packageWriters[0] as [string, unknown];
  if (jobName !== "build") {
    fail(`${label} package publication authority must remain in the exact build job.`);
  }
  const imageJob = requireRecord(rawJob, `${label}.jobs.${jobName}`);
  if (!conditionIsExactServerImageGuard(imageJob.if)) {
    fail(`${label}.jobs.${jobName} must use the exact origin, main-ref, and event guard.`);
  }
  requireExactPermissions(
    imageJob.permissions,
    { contents: "read", packages: "write" },
    `${label}.jobs.${jobName}`,
  );

  const imageSteps = imageJob.steps;
  if (!Array.isArray(imageSteps)) {
    fail(`${label}.jobs.${jobName} must expose explicit image publication steps.`);
  }
  const mutationSteps = imageSteps.map((rawStep, index) =>
    requireRecord(rawStep, `${label}.jobs.${jobName}.steps.${index}`),
  );
  const loginSteps = mutationSteps.filter((step) => step.uses === SERVER_IMAGE_LOGIN_ACTION);
  const promotionSteps = mutationSteps.filter(
    (step) =>
      typeof step.run === "string" &&
      SERVER_IMAGE_MUTATION_RUN_DIGESTS.has(runSourceDigest(step.run)),
  );
  if (loginSteps.length !== 1 || promotionSteps.length !== 1) {
    fail(
      `${label} must contain one exact registry login and one exact artifact promotion command.`,
    );
  }
  const loginInputs = requireRecord(loginSteps[0]?.with, `${label} registry login inputs`);
  if (
    loginInputs.registry !== "ghcr.io" ||
    loginInputs.username !== "${{ github.actor }}" ||
    loginInputs.password !== "${{ secrets.GITHUB_TOKEN }}"
  ) {
    fail(`${label} registry login must use only the exact GHCR GitHub token authority.`);
  }
  const credentials = [
    ...credentialExpressions(JSON.stringify(workflow)),
    ...credentialConditions(workflow),
  ];
  if (credentials.length !== 1 || credentials[0] !== "secrets.GITHUB_TOKEN") {
    fail(`${label} must consume the approved GitHub token exactly once.`);
  }
}

export function assertReleaseWorkflowSafety(repositoryRoot: string): void {
  const workflowDirectory = NodePath.join(repositoryRoot, ".github", "workflows");
  const workflowFiles = NodeFS.readdirSync(workflowDirectory)
    .filter((entry) => entry.endsWith(".yml") || entry.endsWith(".yaml"))
    .sort();

  for (const workflowFile of workflowFiles) {
    const source = NodeFS.readFileSync(NodePath.join(workflowDirectory, workflowFile), "utf8");
    const workflow = parseWorkflow(source, workflowFile);
    const isServerImageWorkflow = workflowFile === SERVER_IMAGE_WORKFLOW;

    if (UPSTREAM_TARGET_PATTERN.test(source)) {
      fail(`${workflowFile} contains the forbidden upstream repository target.`);
    }
    if (DYNAMIC_CONTAINER_NAMESPACE_PATTERN.test(source)) {
      fail(`${workflowFile} contains a dynamic container namespace.`);
    }
    if (hasWritePermission(workflow.permissions, `${workflowFile}.permissions`)) {
      fail(`${workflowFile} may not grant write permission at workflow scope.`);
    }
    requireExplicitReadOnlyPermissions(workflow.permissions, `${workflowFile}.permissions`);
    if (!isServerImageWorkflow) {
      assertNoUnauthorizedProductionTrigger(workflow, workflowFile);
    }
    if (
      !isServerImageWorkflow &&
      (credentialExpressions(source).length > 0 || credentialConditions(workflow).length > 0)
    ) {
      fail(`${workflowFile} may not consume repository or implicit GitHub credentials.`);
    }

    const jobs = requireRecord(workflow.jobs, `${workflowFile}.jobs`);
    for (const [jobName, rawJob] of Object.entries(jobs)) {
      assertJobSafety(
        requireRecord(rawJob, `${workflowFile}.jobs.${jobName}`),
        `${workflowFile}.jobs.${jobName}`,
        isServerImageWorkflow && jobName === "build",
        repositoryRoot,
      );
    }

    if (workflowFile === DESKTOP_VALIDATION_WORKFLOW) {
      assertDesktopValidationWorkflow(workflow, workflowFile);
    }
    if (isServerImageWorkflow) {
      assertServerImageWorkflow(workflow, workflowFile);
    }
  }
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  NodeURL.pathToFileURL(NodePath.resolve(invokedPath)).href === import.meta.url
) {
  const repositoryRoot = NodePath.resolve(
    NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
    "..",
    "..",
  );
  assertReleaseWorkflowSafety(repositoryRoot);
}
