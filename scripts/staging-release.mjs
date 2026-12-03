import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { get as httpGet } from "node:http";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repository = "Sascha1991/keycore-platform";
const upstream = `https://github.com/${repository}.git`;
const actions = `https://api.github.com/repos/${repository}/actions`;
const storefrontOrigin = "https://staging.keyrano.de";
const adminOrigin = "https://admin.staging.keyrano.de";
const applications = ["keycore-storefront", "keycore-admin", "wordpress"];
const builtApplications = applications.slice(0, 2);
const volumeMounts = {
  "postgres-data": ["postgres", "/var/lib/postgresql/data"],
  "redis-data": ["redis", "/data"],
  "wordpress-db-data": ["wordpress-db", "/var/lib/mysql"],
  "wordpress-data": ["wordpress", "/var/www/html"],
};
const requiredJobs = [
  "Node foundation checks",
  "PHP foundation checks",
  "Docker compose validation",
];
const revisionPattern = /^[a-f0-9]{40}$/u;
const developmentPaths =
  /^(?:infra\/docker\/|infra\/postgres\/(?:migrations\/|migrate(?:\.|\/))|scripts\/(?:staging-(?:admin-bootstrap|checkout-bootstrap|checkout-seed|seed|migrate)|php-lint\.php))/u;

class ReleaseError extends Error {}

function requireSafety(condition, code) {
  if (!condition) throw new ReleaseError(code);
}

function revision(value) {
  requireSafety(
    typeof value === "string" && revisionPattern.test(value),
    "INVALID_REVISION",
  );
  return value;
}

export async function qualityGates(sha, get = getGitHub) {
  revision(sha);
  const query = new URLSearchParams({
    branch: "main",
    event: "push",
    head_sha: sha,
    per_page: "5",
  });
  const { workflow_runs: runs } = await get(
    `${actions}/workflows/quality-gates.yml/runs?${query}`,
  );
  const run = runs?.find(
    (item) =>
      item.head_sha === sha &&
      item.head_branch === "main" &&
      item.event === "push" &&
      item.head_repository?.full_name === repository,
  );
  if (run?.status !== "completed" || run.conclusion !== "success") return false;
  requireSafety(
    Number.isSafeInteger(run.id) && Number.isSafeInteger(run.run_attempt),
    "INVALID_WORKFLOW_RUN",
  );
  const { jobs } = await get(
    `${actions}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
  );
  return requiredJobs.every((name) => {
    const matches = jobs?.filter((job) => job.name === name);
    return (
      matches?.length === 1 &&
      matches[0].status === "completed" &&
      matches[0].conclusion === "success"
    );
  });
}

async function getGitHub(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  requireSafety(response.ok, "GITHUB_CHECKS_UNAVAILABLE");
  return response.json();
}

const hostEnvironment = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  LANG: "C.UTF-8",
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_NOSYSTEM: "1",
});

function command(bin, args, cwd, code) {
  try {
    return execFileSync(bin, args, {
      cwd,
      encoding: "utf8",
      env: hostEnvironment(),
      maxBuffer: 8 * 1024 * 1024,
      timeout:
        bin === "docker" && args.includes("build") ? 20 * 60_000 : 3 * 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    // Docker and Git can include environment values or URLs in their diagnostics.
    throw new ReleaseError(code);
  }
}

function localPort(service, target) {
  const binding = service?.ports?.find((port) => port.target === target);
  const port = Number(binding?.published);
  requireSafety(
    binding?.host_ip === "127.0.0.1" &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535,
    "UNSAFE_PORT_BINDING",
  );
  return port;
}

export function stagingBindings(config, deploymentId) {
  const project = `keycore-${deploymentId}`;
  const services = config.services;
  const admin = services?.["keycore-admin"]?.environment;
  const storefront = services?.["keycore-storefront"]?.environment;
  const wordpress = services?.wordpress?.environment;
  const expected = {
    KEYCORE_ENV: "STAGING",
    KEYCORE_DEPLOYMENT_ID: deploymentId,
    KEYRANO_STAGING_ADMIN_ORIGIN: adminOrigin,
    KEYCORE_STAGING_PUBLIC_ORIGIN: storefrontOrigin,
    KEYCORE_POSTGRES_RESOURCE_ENV: "STAGING",
    KEYCORE_REDIS_RESOURCE_ENV: "STAGING",
    KEYCORE_ENCRYPTION_RESOURCE_ENV: "STAGING",
    KEYCORE_REDIS_NAMESPACE: `keycore:staging:${deploymentId}`,
    KEYCORE_SECURE_COOKIES: "true",
    KEYRANO_STAGING_ADMIN_SECURE_COOKIES: "true",
    KEYCORE_CSRF_ENABLED: "true",
    KEYCORE_DEBUG: "false",
    KEYCORE_STAGING_MAIL_MODE: "CAPTURE",
    KEYCORE_MAIL_ALLOW_EXTERNAL: "false",
    KEYCORE_STAGING_SUPPLIER_MODE: "MOCK",
    KEYCORE_ALLOW_KINGUIN_LIVE_READONLY: "false",
    KEYCORE_ALLOW_KINGUIN_LIVE_KEY_RETRIEVAL: "false",
    KEYCORE_KINGUIN_CONTROLLED_MUTATION_MODE: "",
    KEYCORE_KINGUIN_CONTROLLED_KEY_RETRIEVAL_MODE: "",
    STRIPE_ENVIRONMENT: "TEST",
    KEYCORE_OPERATIONS_AUTHORITY_MODE: "DISABLED",
    KEYCORE_STAGING_MAILPIT_URL: "http://mail:8025",
  };
  requireSafety(
    config.name === project &&
      Object.entries(expected).every(
        ([key, value]) => (admin?.[key] ?? "") === value,
      ) &&
      /^sk_test_/u.test(admin?.STRIPE_SECRET_KEY ?? "") &&
      storefront?.KEYCORE_ENV === "STAGING" &&
      storefront.KEYCORE_DEPLOYMENT_ID === deploymentId &&
      storefront.KEYRANO_STAGING_ORIGIN === storefrontOrigin &&
      storefront.KEYCORE_STAGING_MAILPIT_URL === "http://mail:8025" &&
      wordpress?.KEYRANO_STAGING_ORIGIN === storefrontOrigin &&
      wordpress.KEYRANO_STAGING_FORCE_SSL_ADMIN === "true" &&
      wordpress.WORDPRESS_DB_HOST === "wordpress-db:3306" &&
      wordpress.KEYRANO_STAGING_BRIDGE_URL === "http://keycore-storefront:3000",
    "UNSAFE_STAGING_CONFIGURATION",
  );

  for (const [volume, [service, destination]] of Object.entries(volumeMounts)) {
    const mount = services[service]?.volumes?.find(
      (item) => item.target === destination,
    );
    requireSafety(
      config.volumes?.[volume]?.name === `${project}_${volume}` &&
        !config.volumes[volume].external &&
        mount?.source === volume &&
        mount.type === "volume",
      "UNSAFE_VOLUME_MAPPING",
    );
  }
  requireSafety(
    Object.values(services).every((service) =>
      (service.ports ?? []).every((port) => port.host_ip === "127.0.0.1"),
    ),
    "UNSAFE_PORT_BINDING",
  );
  return {
    admin: localPort(services["keycore-admin"], 3001),
    shop: localPort(services.wordpress, 80),
  };
}

const composeFile = (root) =>
  join(root, "infra", "docker", "compose.staging.yaml");

export async function runStagingRelease(settings, runtime = {}) {
  const { deploymentId, previousRevision } = settings;
  requireSafety(
    /^staging-[a-z0-9][a-z0-9-]{0,40}$/u.test(deploymentId ?? ""),
    "INVALID_STAGING_ID",
  );
  revision(previousRevision);
  const {
    git,
    docker,
    readState,
    updateState,
    makeRelease,
    makeOverrides,
    smoke,
  } = runtime;
  const approved = runtime.approved ?? qualityGates;
  const project = `keycore-${deploymentId}`;
  const compose = (root, args, code, override) =>
    docker(
      [
        "compose",
        "--project-name",
        project,
        "--env-file",
        settings.envFile,
        "-f",
        composeFile(root),
        ...(override ? ["-f", override] : []),
        ...args,
      ],
      root,
      code,
    );

  const state = readState();
  requireSafety(!state?.blockedRevision, "DEPLOYMENT_HELD_FOR_REVIEW");
  const previous = state ? revision(state.revision) : previousRevision;
  const oldRoot = state
    ? join(settings.stateDir, "releases", previous)
    : settings.repositoryRoot;
  requireSafety(
    git(oldRoot, ["rev-parse", "HEAD"]) === previous &&
      !git(oldRoot, ["status", "--porcelain"]),
    "STAGING_CHECKOUT_CHANGED",
  );
  requireSafety(
    git(settings.repositoryRoot, ["remote", "get-url", "origin"]) === upstream,
    "UNEXPECTED_GIT_REMOTE",
  );
  const latest = () => {
    git(settings.repositoryRoot, [
      "fetch",
      "--no-tags",
      "--no-recurse-submodules",
      upstream,
      "refs/heads/main",
    ]);
    return revision(git(settings.repositoryRoot, ["rev-parse", "FETCH_HEAD"]));
  };
  const candidate = latest();
  if (candidate === previous)
    return { status: "UP_TO_DATE", revision: previous };
  if (!(await approved(candidate)))
    return { status: "WAITING_FOR_GREEN_MAIN", revision: candidate };
  git(settings.repositoryRoot, [
    "merge-base",
    "--is-ancestor",
    previous,
    candidate,
  ]);
  const paths = git(settings.repositoryRoot, [
    "diff",
    "--name-only",
    "-z",
    `${previous}..${candidate}`,
  ]).split("\0");
  requireSafety(
    !paths.some((name) => developmentPaths.test(name)),
    "SCHEMA_OR_INFRASTRUCTURE_REQUIRES_REVIEW",
  );

  const bindings = stagingBindings(
    JSON.parse(
      compose(
        oldRoot,
        ["config", "--format", "json"],
        "STAGING_COMPOSE_INVALID",
      ),
    ),
    deploymentId,
  );
  const previousImages = {};
  for (const name of new Set([
    ...applications,
    ...Object.values(volumeMounts).map(([name]) => name),
  ])) {
    const container = compose(
      oldRoot,
      ["ps", "--status", "running", "--quiet", name],
      "STAGING_SERVICE_NOT_RUNNING",
    );
    requireSafety(
      /^[a-f0-9]{12,64}$/u.test(container),
      "STAGING_SERVICE_NOT_RUNNING",
    );
    const labels = JSON.parse(
      docker(
        ["inspect", "--format", "{{json .Config.Labels}}", container],
        oldRoot,
        "STAGING_INSPECT_FAILED",
      ),
    );
    requireSafety(
      labels?.["com.docker.compose.project"] === project &&
        labels?.["com.docker.compose.service"] === name,
      "UNEXPECTED_STAGING_SERVICE",
    );
    if (state && applications.includes(name)) {
      requireSafety(
        labels["com.keycore.staging.revision"] === previous,
        "ACTIVE_STAGING_REVISION_MISMATCH",
      );
    }
    const mounts = JSON.parse(
      docker(
        ["inspect", "--format", "{{json .Mounts}}", container],
        oldRoot,
        "STAGING_INSPECT_FAILED",
      ),
    );
    for (const [volume, [service, destination]] of Object.entries(
      volumeMounts,
    )) {
      if (service !== name) continue;
      requireSafety(
        mounts?.some(
          (mount) =>
            mount.Destination === destination &&
            mount.Type === "volume" &&
            mount.Name === `${project}_${volume}`,
        ),
        "UNEXPECTED_ACTIVE_VOLUME",
      );
    }
    if (applications.includes(name)) {
      const image = docker(
        ["inspect", "--format", "{{.Image}}", container],
        oldRoot,
        "STAGING_INSPECT_FAILED",
      );
      requireSafety(
        /^sha256:[a-f0-9]{64}$/u.test(image),
        "UNEXPECTED_STAGING_IMAGE",
      );
      const tag = `keycore-local/${deploymentId}-${name}:rollback-${previous}`;
      docker(
        ["image", "tag", image, tag],
        oldRoot,
        "STAGING_ROLLBACK_IMAGE_FAILED",
      );
      previousImages[name] = {
        image: tag,
        labels: { "com.keycore.staging.revision": previous },
      };
    }
  }
  await smoke(bindings);

  const nextRoot = makeRelease(candidate);
  stagingBindings(
    JSON.parse(
      compose(
        nextRoot,
        ["config", "--format", "json"],
        "STAGING_COMPOSE_INVALID",
      ),
    ),
    deploymentId,
  );
  const replacements = Object.fromEntries(
    builtApplications.map((name) => [
      name,
      {
        image: `keycore-local/${deploymentId}-${name}:${candidate}`,
        labels: { "com.keycore.staging.revision": candidate },
      },
    ]),
  );
  replacements.wordpress = {
    labels: { "com.keycore.staging.revision": candidate },
  };
  const override = makeOverrides(candidate, replacements);
  const rollback = makeOverrides(`rollback-${previous}`, previousImages);
  compose(
    nextRoot,
    ["build", ...builtApplications],
    "STAGING_BUILD_FAILED",
    override,
  );
  if (latest() !== candidate)
    return { status: "MAIN_ADVANCED", revision: candidate };

  // Persist the hold before the first runtime mutation; a terminated process must not retry blindly.
  updateState({ revision: previous, blockedRevision: candidate });
  const replace = [
    "up",
    "-d",
    "--wait",
    "--wait-timeout",
    "90",
    "--no-deps",
    "--no-build",
    "--pull",
    "never",
    "--force-recreate",
    ...applications,
  ];
  try {
    compose(nextRoot, replace, "STAGING_START_FAILED", override);
    await smoke(bindings);
    updateState({ revision: candidate });
    return { status: "DEPLOYED", revision: candidate };
  } catch {
    try {
      compose(oldRoot, replace, "STAGING_ROLLBACK_FAILED", rollback);
      await smoke(bindings);
    } catch {
      throw new ReleaseError("STAGING_ROLLBACK_FAILED_HELD");
    }
    throw new ReleaseError("STAGING_RELEASE_ROLLED_BACK_HELD");
  }
}

function configure(path) {
  requireSafety(
    process.platform === "linux" && isAbsolute(path ?? ""),
    "LINUX_STAGING_CONFIG_REQUIRED",
  );
  const config = JSON.parse(readFileSync(path, "utf8"));
  for (const key of ["repositoryRoot", "envFile", "stateDir"]) {
    requireSafety(
      typeof config[key] === "string" && isAbsolute(config[key]),
      "ABSOLUTE_STAGING_PATH_REQUIRED",
    );
    config[key] = realpathSync(config[key]);
  }
  const nested = (base, child) => {
    const rel = relative(base, child);
    return !rel || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  requireSafety(
    !nested(config.repositoryRoot, config.stateDir) &&
      !nested(config.stateDir, config.repositoryRoot),
    "STATE_DIRECTORY_MUST_BE_SEPARATE",
  );
  if (nested(config.repositoryRoot, config.envFile)) {
    command(
      "git",
      ["check-ignore", "--quiet", "--", config.envFile],
      config.repositoryRoot,
      "STAGING_ENV_MUST_BE_IGNORED",
    );
  }
  return config;
}

export async function smokeStaging({ admin, shop }, retryDelay = 1_000) {
  const checks = [
    ["ADMIN_HEALTH", admin, "/health", adminOrigin],
    ["ADMIN_LOGIN", admin, "/admin/login", adminOrigin],
    ["SHOP", shop, "/", storefrontOrigin],
    ["ACCOUNT", shop, "/my-account/", storefrontOrigin],
  ];
  for (const [name, port, path, origin] of checks) {
    let status = 0;
    for (let attempt = 0; attempt < 4 && status !== 200; attempt++) {
      if (attempt)
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      status = await new Promise((resolve) => {
        // Node fetch replaces Host with the loopback address, which can redirect WordPress.
        httpGet(
          {
            hostname: "127.0.0.1",
            port,
            path,
            headers: {
              Host: new URL(origin).host,
              "X-Forwarded-Proto": "https",
            },
            agent: false,
            signal: AbortSignal.timeout(10_000),
          },
          (response) => {
            resolve(response.statusCode ?? 0);
            response.destroy();
          },
        ).once("error", () => resolve(0));
      });
    }
    requireSafety(
      status === 200,
      `STAGING_HTTP_${name}_${status || "UNREACHABLE"}`,
    );
  }
}

export function withPublicCheckoutPermissions(checkout) {
  const previous = process.umask(0o022);
  try {
    return checkout();
  } finally {
    process.umask(previous);
  }
}

function assertReadableCheckout(root) {
  // The host state stays private, but Docker's node and WordPress users read the checked-out code.
  for (const directory of [
    ".",
    "apps",
    "apps/wordpress",
    "apps/wordpress/keycore-platform",
    "infra",
    "infra/postgres",
    "scripts",
  ]) {
    requireSafety(
      (statSync(join(root, directory)).mode & 0o005) === 0o005,
      "STAGING_CODE_CHECKOUT_NOT_READABLE",
    );
  }
  for (const path of [
    "apps/wordpress/keycore-platform/keycore-platform.php",
    "infra/postgres/migrate.ts",
    "scripts/staging-admin-server.ts",
  ]) {
    requireSafety(
      (statSync(join(root, path)).mode & 0o004) === 0o004,
      "STAGING_CODE_CHECKOUT_NOT_READABLE",
    );
  }
}

function localRuntime(settings) {
  const stateFile = join(settings.stateDir, "active.json");
  const releases = join(settings.stateDir, "releases");
  const git = (root, args) =>
    command("git", args, root, "STAGING_GIT_CHECK_FAILED");
  const docker = (args, root, code) => command("docker", args, root, code);
  return {
    git,
    docker,
    readState: () =>
      existsSync(stateFile)
        ? JSON.parse(readFileSync(stateFile, "utf8"))
        : null,
    updateState: (state) => {
      const next = join(settings.stateDir, "active.next.json");
      writeFileSync(next, JSON.stringify(state), { mode: 0o600 });
      renameSync(next, stateFile);
    },
    makeRelease: (sha) => {
      mkdirSync(releases, { recursive: true, mode: 0o700 });
      const root = join(releases, sha);
      if (!existsSync(root)) {
        withPublicCheckoutPermissions(() =>
          git(settings.repositoryRoot, [
            "worktree",
            "add",
            "--detach",
            root,
            sha,
          ]),
        );
      }
      requireSafety(
        git(root, ["rev-parse", "HEAD"]) === sha &&
          !git(root, ["status", "--porcelain"]),
        "RELEASE_CHECKOUT_CHANGED",
      );
      assertReadableCheckout(root);
      return root;
    },
    makeOverrides: (name, services) => {
      const file = join(settings.stateDir, `${name}.compose.json`);
      writeFileSync(file, JSON.stringify({ services }), { mode: 0o600 });
      return file;
    },
    smoke: smokeStaging,
  };
}

async function main() {
  const settings = configure(process.argv[2]);
  const lock = join(settings.stateDir, "release.lock");
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new ReleaseError("STAGING_RELEASE_LOCKED");
  }
  try {
    const endpoint = command(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      settings.repositoryRoot,
      "STAGING_DOCKER_CONTEXT_FAILED",
    );
    requireSafety(
      endpoint === "unix:///var/run/docker.sock" ||
        endpoint.startsWith("unix:///run/user/"),
      "REMOTE_DOCKER_FORBIDDEN",
    );
    const result = await runStagingRelease(settings, localRuntime(settings));
    process.stdout.write(`${result.status} ${result.revision}\n`);
  } finally {
    rmdirSync(lock);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof ReleaseError ? error.message : "STAGING_RELEASE_FAILED"}\n`,
    );
    process.exitCode = 1;
  });
}
