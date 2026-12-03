import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  qualityGates,
  runStagingRelease,
  smokeStaging,
  stagingBindings,
  withPublicCheckoutPermissions,
} from "../../scripts/staging-release.mjs";

const current = "a".repeat(40);
const next = "b".repeat(40);
const newer = "c".repeat(40);
const id = "staging-synthetic-ci";
const project = `keycore-${id}`;
const slug = "Sascha1991/keycore-platform";
const apps = ["keycore-storefront", "keycore-admin", "wordpress"];
const names = [
  "Node foundation checks",
  "PHP foundation checks",
  "Docker compose validation",
];
const run = {
  id: 21,
  run_attempt: 2,
  head_sha: next,
  head_repository: { full_name: slug },
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success",
};
const volumes = {
  postgres: ["postgres-data", "/var/lib/postgresql/data"],
  redis: ["redis-data", "/data"],
  "wordpress-db": ["wordpress-db-data", "/var/lib/mysql"],
  wordpress: ["wordpress-data", "/var/www/html"],
};

function config() {
  const shop = "https://staging.keyrano.de";
  return {
    name: project,
    services: {
      "keycore-admin": {
        environment: {
          KEYCORE_ENV: "STAGING",
          KEYCORE_DEPLOYMENT_ID: id,
          KEYRANO_STAGING_ADMIN_ORIGIN: "https://admin.staging.keyrano.de",
          KEYCORE_STAGING_PUBLIC_ORIGIN: shop,
          KEYCORE_POSTGRES_RESOURCE_ENV: "STAGING",
          KEYCORE_REDIS_RESOURCE_ENV: "STAGING",
          KEYCORE_ENCRYPTION_RESOURCE_ENV: "STAGING",
          KEYCORE_REDIS_NAMESPACE: `keycore:staging:${id}`,
          KEYCORE_SECURE_COOKIES: "true",
          KEYRANO_STAGING_ADMIN_SECURE_COOKIES: "true",
          KEYCORE_CSRF_ENABLED: "true",
          KEYCORE_DEBUG: "false",
          KEYCORE_STAGING_MAIL_MODE: "CAPTURE",
          KEYCORE_MAIL_ALLOW_EXTERNAL: "false",
          KEYCORE_STAGING_SUPPLIER_MODE: "MOCK",
          KEYCORE_ALLOW_KINGUIN_LIVE_READONLY: "false",
          KEYCORE_ALLOW_KINGUIN_LIVE_KEY_RETRIEVAL: "false",
          STRIPE_ENVIRONMENT: "TEST",
          STRIPE_SECRET_KEY: ["sk", "test", "synthetic_fixture_value"].join(
            "_",
          ),
          KEYCORE_OPERATIONS_AUTHORITY_MODE: "DISABLED",
          KEYCORE_STAGING_MAILPIT_URL: "http://mail:8025",
        },
        ports: [{ host_ip: "127.0.0.1", target: 3001, published: "18081" }],
      },
      "keycore-storefront": {
        environment: {
          KEYCORE_ENV: "STAGING",
          KEYCORE_DEPLOYMENT_ID: id,
          KEYRANO_STAGING_ORIGIN: shop,
          KEYCORE_STAGING_MAILPIT_URL: "http://mail:8025",
        },
      },
      wordpress: {
        environment: {
          KEYRANO_STAGING_ORIGIN: shop,
          KEYRANO_STAGING_FORCE_SSL_ADMIN: "true",
          WORDPRESS_DB_HOST: "wordpress-db:3306",
          KEYRANO_STAGING_BRIDGE_URL: "http://keycore-storefront:3000",
        },
        ports: [{ host_ip: "127.0.0.1", target: 80, published: "18080" }],
        volumes: [
          { source: "wordpress-data", target: "/var/www/html", type: "volume" },
        ],
      },
      ...Object.fromEntries(
        ["postgres", "redis", "wordpress-db"].map((service) => {
          const [source, target] = volumes[service];
          return [service, { volumes: [{ source, target, type: "volume" }] }];
        }),
      ),
    },
    volumes: Object.fromEntries(
      Object.values(volumes).map(([v]) => [v, { name: `${project}_${v}` }]),
    ),
  };
}

function fixture({
  pending = false,
  files = "apps/admin/assets/admin.css\0",
  heads = [next, next],
  failAfterStart = false,
  failRollback = false,
  wrongVolume = false,
  incomingState = null,
} = {}) {
  const settings = {
    deploymentId: id,
    previousRevision: current,
    envFile: "/old/.env.staging.server",
    stateDir: "/state",
    repositoryRoot: "/old",
  };
  const services = [...new Set([...apps, ...Object.keys(volumes)])];
  const events = [];
  let state = incomingState;
  const runtime = {
    approved: vi.fn(async () => !pending),
    readState: () => state,
    updateState: (value) => {
      events.push(["state", value]);
      state = value;
    },
    git: vi.fn((_root, args) => {
      if (args.includes("HEAD")) return current;
      if (args.includes("FETCH_HEAD")) return heads.shift();
      if (args.includes("get-url")) return `https://github.com/${slug}.git`;
      if (args.includes("diff")) return files;
      return "";
    }),
    makeRelease: (sha) => `/release/${sha}`,
    makeOverrides: (name) => `/state/${name}.json`,
    docker: (args, root) => {
      if (args.includes("config")) return JSON.stringify(config());
      if (args.includes("ps"))
        return String(services.indexOf(args.at(-1)) + 1).repeat(12);
      if (args[0] === "inspect") {
        const service = services[Number(args.at(-1)[0]) - 1];
        if (args.includes("{{json .Config.Labels}}")) {
          return JSON.stringify({
            "com.docker.compose.project": project,
            "com.docker.compose.service": service,
          });
        }
        if (args.includes("{{.Image}}")) return `sha256:${"f".repeat(64)}`;
        const mount = volumes[service];
        return JSON.stringify(
          mount
            ? [
                {
                  Name: wrongVolume
                    ? "unexpected-volume"
                    : `${project}_${mount[0]}`,
                  Destination: mount[1],
                  Type: "volume",
                },
              ]
            : [],
        );
      }
      events.push([args[0], args, root]);
      if (failRollback && args.includes("up") && root === "/old")
        throw new Error("test rollback failure");
      return "";
    },
    smoke: vi.fn(async () => {
      if (failAfterStart && runtime.smoke.mock.calls.length === 2)
        throw new Error("test smoke failure");
    }),
  };
  return { settings, runtime, events, state: () => state };
}

describe("staging release promotion", () => {
  it("uses a readable checkout mask without relaxing the service mask", () => {
    const mask = vi.spyOn(process, "umask").mockReturnValue(0o077);
    try {
      expect(withPublicCheckoutPermissions(() => "checked-out")).toBe(
        "checked-out",
      );
      expect(mask.mock.calls).toEqual([[0o022], [0o077]]);
      mask.mockClear();
      expect(() =>
        withPublicCheckoutPermissions(() => {
          throw new Error("checkout failure");
        }),
      ).toThrow("checkout failure");
      expect(mask.mock.calls).toEqual([[0o022], [0o077]]);
    } finally {
      mask.mockRestore();
    }
  });

  it("uses only the exact main push run and its successful job attempt", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        workflow_runs: [{ ...run, event: "pull_request" }, run],
      })
      .mockResolvedValueOnce({
        jobs: names.map((name) => ({
          name,
          status: "completed",
          conclusion: "success",
        })),
      });
    await expect(qualityGates(next, request)).resolves.toBe(true);
    expect(request.mock.calls[0][0]).toContain(
      `branch=main&event=push&head_sha=${next}`,
    );
    expect(request.mock.calls[1][0]).toContain("/runs/21/attempts/2/jobs");
  });

  it.each(["pull_request", "workflow_dispatch"])(
    "rejects a green %s run",
    async (event) => {
      await expect(
        qualityGates(next, async () => ({
          workflow_runs: [{ ...run, event }],
        })),
      ).resolves.toBe(false);
    },
  );

  it.each(["failure", "skipped", "cancelled"])(
    "rejects a %s required job",
    async (conclusion) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce({ workflow_runs: [run] })
        .mockResolvedValueOnce({
          jobs: names.map((name, i) => ({
            name,
            status: "completed",
            conclusion: i === 0 ? conclusion : "success",
          })),
        });
      await expect(qualityGates(next, request)).resolves.toBe(false);
    },
  );

  it("never builds or deploys a revision without green main checks", async () => {
    const f = fixture({ pending: true });
    await expect(runStagingRelease(f.settings, f.runtime)).resolves.toEqual({
      status: "WAITING_FOR_GREEN_MAIN",
      revision: next,
    });
    expect(f.events).toEqual([]);
  });

  it("builds first, replaces only the three app services, and records the successful revision", async () => {
    const f = fixture();
    await expect(runStagingRelease(f.settings, f.runtime)).resolves.toEqual({
      status: "DEPLOYED",
      revision: next,
    });
    const consequential = f.events.slice(3);
    expect(consequential[0][1].slice(-3)).toEqual([
      "build",
      ...apps.slice(0, 2),
    ]);
    expect(consequential[1]).toEqual([
      "state",
      { revision: current, blockedRevision: next },
    ]);
    expect(consequential[2][1]).toContain("--no-deps");
    expect(consequential[2][1].slice(-3)).toEqual(apps);
    expect(consequential[3]).toEqual(["state", { revision: next }]);
    expect(f.runtime.smoke).toHaveBeenCalledTimes(2);
  });

  it("does not promote a superseded revision even after building", async () => {
    const f = fixture({ heads: [next, newer] });
    await expect(
      runStagingRelease(f.settings, f.runtime),
    ).resolves.toMatchObject({ status: "MAIN_ADVANCED" });
    expect(
      f.events.some(([type, args]) => type === "state" || args.includes("up")),
    ).toBe(false);
  });

  it.each([
    "infra/postgres/migrations/038_test.up.sql",
    "infra/docker/compose.staging.yaml",
    "scripts/staging-checkout-bootstrap.ts",
  ])(
    "holds an update to %s for a separate migration or infrastructure review",
    async (file) => {
      const f = fixture({ files: `${file}\0` });
      await expect(runStagingRelease(f.settings, f.runtime)).rejects.toThrow(
        "SCHEMA_OR_INFRASTRUCTURE_REQUIRES_REVIEW",
      );
      expect(f.events).toEqual([]);
    },
  );

  it("rejects production origins, Stripe live mode and non-loopback ports", () => {
    const prod = config();
    prod.services.wordpress.environment.KEYRANO_STAGING_ORIGIN =
      "https://keyrano.de";
    expect(() => stagingBindings(prod, id)).toThrow(
      "UNSAFE_STAGING_CONFIGURATION",
    );
    const live = config();
    live.services["keycore-admin"].environment.STRIPE_ENVIRONMENT = "LIVE";
    expect(() => stagingBindings(live, id)).toThrow(
      "UNSAFE_STAGING_CONFIGURATION",
    );
    const exposed = config();
    exposed.services.wordpress.ports[0].host_ip = "0.0.0.0";
    expect(() => stagingBindings(exposed, id)).toThrow("UNSAFE_PORT_BINDING");
  });

  it("rejects an unexpected running database volume before building", async () => {
    const f = fixture({ wrongVolume: true });
    await expect(runStagingRelease(f.settings, f.runtime)).rejects.toThrow(
      "UNEXPECTED_ACTIVE_VOLUME",
    );
    expect(
      f.events.some(
        ([_type, args]) => args.includes("build") || args.includes("up"),
      ),
    ).toBe(false);
  });

  it.each([false, true])(
    "holds the failed release and reports rollback state (rollback fails: %s)",
    async (failRollback) => {
      const f = fixture({ failAfterStart: true, failRollback });
      await expect(runStagingRelease(f.settings, f.runtime)).rejects.toThrow(
        failRollback
          ? "STAGING_ROLLBACK_FAILED_HELD"
          : "STAGING_RELEASE_ROLLED_BACK_HELD",
      );
      expect(f.state()).toEqual({ revision: current, blockedRevision: next });
      const starts = f.events.filter(
        ([type, args]) => type === "compose" && args.includes("up"),
      );
      expect(starts.map((entry) => entry[2])).toEqual([
        `/release/${next}`,
        "/old",
      ]);
      expect(starts[1][1]).toContain(`/state/rollback-${current}.json`);
      await expect(runStagingRelease(f.settings, f.runtime)).rejects.toThrow(
        "DEPLOYMENT_HELD_FOR_REVIEW",
      );
    },
  );
});

it.skipIf(!process.env.KEYCORE_TEST_STAGING_RELEASE_DOCKER)(
  "performs the complete release and rollback against an isolated Docker project",
  async () => {
    const daemon = execFileSync(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8" },
    ).trim();
    expect(daemon).toMatch(
      /^(unix:\/\/\/var\/run\/docker\.sock|npipe:\/\/\/\/\.\/pipe\/docker(?:DesktopLinuxEngine|_engine))$/u,
    );
    expect(process.env.DOCKER_HOST).toBeUndefined();
    const root = mkdtempSync(
      join(realpathSync(tmpdir()), "keycore-release-test-"),
    );
    const active = join(root, "active");
    const stateDir = join(root, "state");
    const release = (sha) => join(stateDir, "releases", sha);
    const testId = `staging-ci-${randomUUID().slice(0, 8)}`;
    const testProject = `keycore-${testId}`;
    const envFile = join(root, "fixture.env");
    const docker = (args, cwd = root) =>
      execFileSync("docker", args, {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 90_000,
      }).trim();
    const composeFile = (cwd) =>
      join(cwd, "infra", "docker", "compose.staging.yaml");
    const compose = (cwd, args) =>
      docker(
        [
          "compose",
          "--project-name",
          testProject,
          "--env-file",
          envFile,
          "-f",
          composeFile(cwd),
          ...args,
        ],
        cwd,
      );
    const fixtureImage = "node:22.22.0-alpine";
    const [adminSocket, shopSocket] = await Promise.all([
      allocatePort(),
      allocatePort(),
    ]);
    const adminPort = adminSocket.address().port;
    const shopPort = shopSocket.address().port;
    const baselineContainers = {};
    let activeState;
    let sha = next;
    try {
      await Promise.all(
        [adminSocket, shopSocket].map(
          (server) => new Promise((done) => server.close(done)),
        ),
      );
      docker(["image", "inspect", fixtureImage]);
      writeFileSync(envFile, "");
      for (const [cwd, label, good] of [
        [active, current, true],
        [release(next), next, true],
        [release(newer), newer, false],
      ]) {
        const document = config();
        document.name = testProject;
        const services = document.services;
        for (const [name, service] of Object.entries(services)) {
          service.image = fixtureImage;
          const port =
            name === "wordpress" ? 80 : name === "keycore-admin" ? 3001 : 3000;
          const status = name === "wordpress" && !good ? 503 : 200;
          const host =
            name === "wordpress"
              ? "staging.keyrano.de"
              : "admin.staging.keyrano.de";
          const application = apps.includes(name);
          service.command = [
            "node",
            "-e",
            application
              ? `require('node:http').createServer((req, res) => { const forwarded=req.headers['x-forwarded-proto']; const routed=!forwarded || (forwarded==='https' && req.headers.host==='${host}'); res.writeHead(routed ? ${status} : 308); res.end('${label}'); }).listen(${port}, '0.0.0.0')`
              : "setInterval(() => {}, 60000)",
          ];
        }
        services["keycore-admin"].environment.KEYCORE_DEPLOYMENT_ID = testId;
        services["keycore-admin"].environment.KEYCORE_REDIS_NAMESPACE =
          `keycore:staging:${testId}`;
        services["keycore-storefront"].environment.KEYCORE_DEPLOYMENT_ID =
          testId;
        services["keycore-admin"].ports[0].published = String(adminPort);
        services.wordpress.ports[0].published = String(shopPort);
        for (const [v, item] of Object.entries(document.volumes))
          item.name = `${testProject}_${v}`;
        for (const name of apps.slice(0, 2)) {
          services[name].build = { context: "../..", dockerfile: "Dockerfile" };
        }
        mkdirSync(dirname(composeFile(cwd)), { recursive: true });
        writeFileSync(composeFile(cwd), JSON.stringify(document));
        writeFileSync(join(cwd, "Dockerfile"), `FROM ${fixtureImage}\n`);
      }
      compose(active, ["up", "-d", "--wait", "--pull", "never", "--no-build"]);
      for (const name of ["postgres", "redis", "wordpress-db"]) {
        baselineContainers[name] = compose(active, ["ps", "--quiet", name]);
      }
      const sentinel = "/var/lib/postgresql/data/retained-fixture";
      compose(active, [
        "exec",
        "-T",
        "postgres",
        "node",
        "-e",
        `require('node:fs').writeFileSync('${sentinel}','intact')`,
      ]);
      const settings = {
        deploymentId: testId,
        previousRevision: current,
        envFile,
        stateDir,
        repositoryRoot: active,
      };
      const runtime = {
        docker,
        git: (cwd, args) => {
          if (args.includes("get-url")) return `https://github.com/${slug}.git`;
          if (args.includes("FETCH_HEAD")) return sha;
          if (args.includes("HEAD"))
            return cwd === active ? current : basename(cwd);
          if (args.includes("diff")) return "apps/admin/assets/admin.css\0";
          return "";
        },
        approved: async () => true,
        readState: () => activeState,
        updateState: (state) => {
          activeState = state;
        },
        makeRelease: release,
        makeOverrides: (name, services) => {
          const file = join(stateDir, `${name}.json`);
          writeFileSync(file, JSON.stringify({ services }));
          return file;
        },
        smoke: (bindings) => smokeStaging(bindings, 250),
      };
      await expect(runStagingRelease(settings, runtime)).resolves.toMatchObject(
        { status: "DEPLOYED", revision: next },
      );
      expect(await (await fetch(`http://127.0.0.1:${shopPort}/`)).text()).toBe(
        next,
      );
      sha = newer;
      await expect(runStagingRelease(settings, runtime)).rejects.toThrow(
        "STAGING_RELEASE_ROLLED_BACK_HELD",
      );
      expect(await (await fetch(`http://127.0.0.1:${shopPort}/`)).text()).toBe(
        next,
      );
      for (const [name, originalId] of Object.entries(baselineContainers)) {
        expect(compose(active, ["ps", "--quiet", name])).toBe(originalId);
      }
      expect(
        compose(active, [
          "exec",
          "-T",
          "postgres",
          "node",
          "-e",
          `process.stdout.write(require('node:fs').readFileSync('${sentinel}','utf8'))`,
        ]),
      ).toBe("intact");
    } finally {
      if (/^keycore-staging-ci-[a-f0-9]{8}$/u.test(testProject)) {
        try {
          compose(active, ["down", "--volumes"]);
        } catch {
          /* No project may have been started. */
        }
      }
      if (
        dirname(root) === realpathSync(tmpdir()) &&
        basename(root).startsWith("keycore-release-test-")
      ) {
        rmSync(root, { force: true, recursive: true });
      }
    }
  },
  180_000,
);

function allocatePort() {
  return new Promise((done, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => done(server));
  });
}
