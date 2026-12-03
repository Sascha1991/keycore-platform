# Automatic Hosted Staging Releases

This optional staging-host service polls the public GitHub API every five
minutes. It accepts only the current `main` commit of
`Sascha1991/keycore-platform`, after the `Quality Gates` **push** run and
its Node, PHP and Docker Compose jobs all succeed in the same attempt.
Pull requests, skipped jobs and superseded revisions do not deploy.
GitHub needs no server credential and does not connect to the host.

## One-time Setup

Use a dedicated staging host with Git, Node 22, systemd and local Docker
Compose. Docker access is privileged. Never run this service on a daemon
that also hosts production deployments. Keep the staging reverse proxy and
its existing access controls unchanged.

1. Verify the commit currently serving hosted staging, its clean checkout
   and the four existing data volumes. Make sure the deployment account
   can read the staging-only env file, manage that checkout's Git
   worktrees and use the dedicated staging Docker daemon.
2. Install `scripts/staging-release.mjs` as
   `/usr/local/lib/keycore/staging-release.mjs` and the two files from
   `infra/staging/` into `/etc/systemd/system/`. Set the unit's user and
   Node path for that account. The installed script is under operator
   control; a deployed revision does not replace it.
3. Configure `/etc/keycore/staging-release.json` using server paths:

   ```json
   {
     "repositoryRoot": "/srv/keycore-staging/repository",
     "envFile": "/srv/keycore-staging/config/staging.env",
     "stateDir": "/var/lib/keycore-staging-release",
     "deploymentId": "staging-hosted",
     "previousRevision": "<full SHA of the installed working release>"
   }
   ```

   Use the **existing** staging deployment ID and its Compose project.
   Do not rename or recreate the project. Origin must be
   `https://github.com/Sascha1991/keycore-platform.git`. The secret env
   file stays on the server and, when inside the checkout, must be
   Git-ignored. No secrets go in the JSON file.

4. Run `systemctl daemon-reload` and start `keycore-staging-release.service`
   once. Check `journalctl -u keycore-staging-release -n 25` and verify the
   Shop and Admin under their existing staging access controls. Validate
   a real `DEPLOYED <sha>` result before enabling recurring deployment
   with `systemctl enable --now keycore-staging-release.timer`.

## Runtime And Recovery

The isolated Docker integration test runs the real Compose replacement and
rollback with synthetic HTTP containers and named test volumes. With the
pinned Node image already available on a local Docker daemon, run:

```sh
KEYCORE_TEST_STAGING_RELEASE_DOCKER=1 npm test -- infra/development/staging-release.test.mjs
```

The test does not use a hosted staging checkout or its databases.

The release builds the two Node images in a separate checkout and replaces
only the Storefront, Admin and WordPress containers. It keeps existing
volumes, skips all bootstrap and seed jobs, and verifies loopback Shop,
account and Admin HTTP responses. The service tags the previous app images
and restores them and the earlier checkout if a replacement fails. It
holds subsequent attempts for operator review even after a successful
rollback. Keep the active and previous release checkouts and image tags;
retire older releases manually after confirming that nothing mounts them.

The service keeps deployment state and credentials private. Only the Git
operation that creates a checkout of the public repository uses a readable
file mask, so the non-root Node and WordPress containers can read the code.

Changes to staging Compose, migration, seed or bootstrap code require
separate review and do not deploy unattended. For a held or interrupted
release, stop the timer, inspect the reported status, and verify the running
revision, containers and volumes before clearing a hold in `active.json`
or removing a stale `release.lock`. Do not delete the active-revision record
to bypass the check. For a schema or infrastructure change, use the reviewed
staging procedure with a fresh backup and verified recovery and establish the
new actual baseline before re-enabling the timer.

This path cannot deploy production. A green run or hosted smoke check does
not modify any Human, Security or production approval.
