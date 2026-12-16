# Module 06 — GitHub Actions: continuous integration for pull requests

## Objective
Add a CI pipeline to `luisonion-muuk/bookmarks` that runs on every pull request. It must check the
same things a developer checks locally before saying a task is done (CLAUDE.md, "Rules"):
type checks, the frontend build, the unit and integration tests, and the end-to-end tests. Each run
must give a clear pass or fail result and keep the Playwright reports for later review.

The whole pipeline is one file: `.github/workflows/ci.yml`.

## What continuous integration means here
Continuous integration (CI) means every change is built and tested automatically on a clean machine
before it is merged. In this repository:
- **Trigger**: a pull request is opened, updated with new commits, or reopened.
- **Environment**: a fresh GitHub-hosted Ubuntu machine with no local state (no `data.db`, no
  `node_modules`, no installed browsers).
- **Signal**: the PR shows the result of each job (`checks`, `e2e`). A failing job marks the run as failed.
- **Scope**: CI only reports. It does not deploy, publish, comment on, or change the repository.

## Architecture

```mermaid
flowchart TD
  PR[Pull request event<br/>opened / synchronize / reopened] --> C{Concurrency group<br/>ci-pr-&lt;PR number&gt;}
  C -->|older run for same PR| X[Cancelled]
  C --> J1

  subgraph J1[Job: checks — ubuntu-latest, 15 min]
    direction TB
    A1[Checkout] --> A2[Set up Node 20 + npm cache]
    A2 --> A3[npm ci]
    A3 --> A4[Backend typecheck]
    A3 --> A5[Frontend build]
    A3 --> A6[Server tests]
    A3 --> A7[Web tests]
  end

  J1 -->|needs: checks<br/>only if it succeeds| J2

  subgraph J2[Job: e2e — ubuntu-latest, 20 min]
    direction TB
    B1[Checkout] --> B2[Set up Node 20 + npm cache]
    B2 --> B3[npm ci]
    B3 --> B4[Install Chromium + system deps]
    B4 --> B5[npm run test:e2e]
    B5 --> B6[Upload Playwright artifacts<br/>unless cancelled]
  end

  J2 --> R[Result shown on the PR]
```

Note: in `checks`, steps A4 to A7 run one after another, not in parallel. The diagram shows that
each one depends only on `npm ci` succeeding, not on the step before it (see
[Steps](#steps-and-conditional-execution)).

## Workflow YAML basics
A workflow is a YAML file under `.github/workflows/`. Its main keys:

| Key | Meaning | In `ci.yml` |
|---|---|---|
| `name` | Name shown in the Actions tab | `Continuous Integration` |
| `on` | Events that start the workflow | `pull_request` |
| `permissions` | Scopes of the automatic `GITHUB_TOKEN` | `contents: read` |
| `concurrency` | Limits how many runs of a group exist at once | one per PR |
| `jobs` | Units of work, each on its own runner | `checks`, `e2e` |
| `steps` | Ordered commands or actions inside a job | see below |

YAML is indentation-sensitive. A key at the wrong level (for example `if:` indented under `run:`)
changes the meaning or makes the file invalid.

## Triggers

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

- `opened`: a PR is created.
- `synchronize`: new commits are pushed to the PR's head branch.
- `reopened`: a closed PR is reopened.

These three are also GitHub's default `pull_request` types. Listing them makes the intent explicit.
There is no `push` trigger, so pushing to a branch without a PR does not start CI, and merging into
`main` does not run it again. There are no `branches` or `paths` filters, so a PR against any base
branch (including stacked PRs such as `bootcamp/module-05-mcp`) runs CI, even for docs-only changes.

For a `pull_request` event GitHub checks out a merge commit of the PR head into the base branch,
not the head commit alone. CI therefore tests the result of the merge.

## Jobs and runners

```yaml
jobs:
  checks:
    name: checks
    runs-on: ubuntu-latest
    timeout-minutes: 15
  # ...
  e2e:
    name: e2e
    needs: checks
    runs-on: ubuntu-latest
    timeout-minutes: 20
```

- A **job** is a group of steps that runs on one **runner**, a virtual machine provided by GitHub.
- `runs-on: ubuntu-latest` picks GitHub's current Ubuntu image. Its exact version can change when
  GitHub moves the `latest` label.
- Each job starts on a new, empty machine. Nothing is shared between `checks` and `e2e` except the
  repository and the npm cache. This is why `e2e` repeats checkout, Node setup and `npm ci`.
- `timeout-minutes` stops a job that hangs (for example a dev server that never becomes ready).
  GitHub's default would be 360 minutes.

## `needs`: job dependencies

```yaml
  e2e:
    name: e2e
    needs: checks
```

Without `needs`, the jobs would start in parallel. With `needs: checks`, `e2e` waits for `checks`
and runs only if it succeeds. If `checks` fails, `e2e` is shown as skipped. The reasoning: E2E is the
slowest and most expensive job (browser install, three servers), so it only runs once types, build
and unit tests pass.

## Steps: `uses`, `with` and `run`
A step does one of two things:
- `uses:` runs a published **action**, pinned to a version. `with:` passes inputs to it.
- `run:` runs a shell command on the runner (bash on Ubuntu).

```yaml
      - name: Checkout
        uses: actions/checkout@v4

      - name: Set up Node 20
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install
        run: npm ci
```

Actions used:

| Action | Purpose |
|---|---|
| `actions/checkout@v4` | Clones the repository at the PR merge commit |
| `actions/setup-node@v4` | Installs Node 20 and restores/saves the npm cache |
| `actions/upload-artifact@v4` | Uploads report files from the runner to the workflow run |

The `@v4` tags are major-version tags. They can move to newer v4 releases. Pinning to a full commit
SHA would be stricter (see [Security](#security)).

## Steps and conditional execution

```yaml
      - name: Backend typecheck
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json

      - name: Frontend build (tsc + vite)
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run build -w web

      - name: Server tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:server

      - name: Web tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:web
```

By default a step runs only if every earlier step succeeded, so the first failure hides the rest.
Here each check step has its own condition:
- `steps.install.outcome == 'success'`: run only if `npm ci` (the step with `id: install`) worked.
  Without dependencies the checks cannot run, and their errors would only add noise.
- `!cancelled()`: do not run if the run was cancelled (for example by the concurrency rule).

The result: if the backend typecheck fails, the frontend build and both test suites still run, and
one CI run reports every failing check. The job is still marked failed if any step failed.

## Variables, secrets and `GITHUB_TOKEN`

### Variables
The workflow defines no `env:` block and reads no repository variables (`vars.*`). It uses:
- **Expression contexts**: `${{ github.event.pull_request.number }}` (concurrency group, artifact
  name), `${{ github.run_attempt }}` (artifact name), `steps.install.outcome` (conditions).
- **Default environment variables set by GitHub**: among them `CI=true`. The Playwright config uses it:

  ```ts
  forbidOnly: !!process.env.CI,
  ```

  In CI, a stray `test.only` left in a spec fails the run instead of silently skipping every other test.

The E2E servers get their `PORT` and `DB_PATH` from `tests/e2e/playwright.config.ts`, not from the
workflow. Their SQLite files live in a fresh temporary folder per run.

### Secrets
The workflow uses no secrets (`secrets.*`). Nothing in the pipeline needs credentials: there is no
deployment, no private registry and no external API. The `GITHUB_PERSONAL_ACCESS_TOKEN` used by
`.mcp.json` in module 05 is a local developer setting and is not used by CI.

### `GITHUB_TOKEN`
GitHub creates an automatic `GITHUB_TOKEN` for every run, valid only for that run.
`actions/checkout` uses it to clone the repository and `actions/upload-artifact` uses the run's
own credentials to upload. No step uses it directly. For PRs from forks, GitHub gives a read-only
token and no secrets, whatever the workflow requests.

## Permissions

```yaml
permissions:
  contents: read
```

A top-level `permissions` block sets the token's scopes for all jobs. Every scope not listed is set
to `none`. `contents: read` is the minimum needed to check out the code. The token cannot push
commits, comment on PRs, create releases or change issues. This follows least privilege: even if a
dependency ran malicious code during `npm ci`, the token it could reach has no write access.

## `npm ci`

```yaml
      - name: Install dependencies
        id: install
        run: npm ci
```

`npm ci` is the install command for automated environments:
- It installs exactly the versions in `package-lock.json` and never changes the lock file.
- It fails if `package.json` and `package-lock.json` disagree, instead of resolving new versions.
- It deletes any existing `node_modules` first, so the install is clean.
- It installs both workspaces (`server`, `web`) from the root lock file.

This makes the lock file part of what CI checks. A PR that changes dependencies without updating
`package-lock.json` fails at this step.

## Cache

```yaml
        with:
          node-version: 20
          cache: npm
```

`cache: npm` makes `actions/setup-node` save npm's download cache (`~/.npm`), keyed on the hash of
`package-lock.json`, and restore it on later runs. Notes:
- It caches downloaded packages, not `node_modules`. `npm ci` still runs fully but downloads less.
- When `package-lock.json` changes, the key changes and a new cache is created.
- Caches created for a PR are scoped to that PR's merge ref. A PR can read caches from its base
  branch, but because this workflow does not run on `push`, `main` never builds a cache of its own.
- The Playwright browser is **not** cached. `e2e` downloads Chromium on every run.

## Concurrency

```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

All runs for the same PR share one group. When a new commit is pushed while a run is still going,
the older run is cancelled and only the newest commit is tested. Different PRs have different groups
and do not affect each other. A cancelled run shows as cancelled, not failed.

## Static analysis
There is no lint script in the project (CLAUDE.md, "Commands"). Static analysis in CI is the
TypeScript compiler:

| Step | Command | What it checks |
|---|---|---|
| Backend typecheck | `npx --no -- tsc -p server/tsconfig.json` | Types in `server/src` (`strict: true`, `noEmit: true`) |
| Frontend build | `npm run build -w web` | `tsc` for `web`, then `vite build` |

- `npx --no` refuses to download a package that is not installed, so the step uses the `tsc` from
  the lock file and fails instead of fetching an unpinned version.
- `server/tsconfig.json` has `noEmit: true`, so the backend step only checks types and writes nothing.
- The frontend build also proves that the production bundle can be built, which unit tests do not.

The local PostToolUse hook from module 04 (`.claude/hooks/validate-code.mjs`) runs a similar check
for `web` while Claude edits files. CI repeats it on a clean machine and adds the backend.

## Tests

| Step | Command | Tool | Scope |
|---|---|---|---|
| Server tests | `npm run test:server` | Vitest + supertest | API and backend logic in `server/src` |
| Web tests | `npm run test:web` | Vitest + jsdom | React components and helpers in `web/src` |
| End-to-end tests | `npm run test:e2e` | Playwright (Chromium) | Full app: browser, Vite, two API servers |

E2E specifics, from `tests/e2e/playwright.config.ts`:
- `workers: 1` and `fullyParallel: false`: tests run one at a time on a shared bookmark list.
- Three web servers are started by Playwright: API on 3001, legacy pre-tags API on 3002 (from a
  fixture database), and Vite on 5173. On a fresh runner these ports are free.
- `retries: 0`: a flaky test fails the run, it is not hidden by a retry.
- Before the tests, the browser is installed with:

  ```yaml
      - name: Install Chromium and system dependencies
        run: npm run e2e:install -- --with-deps
  ```

  This runs `playwright install chromium --with-deps`, which also installs the Linux libraries
  Chromium needs. Locally, `npm run e2e:install` is enough.

## Artifacts

```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

- `if: ${{ !cancelled() }}`: upload even when the E2E step failed. Reports matter most then.
- `path`: the three outputs configured in `playwright.config.ts`: the HTML report, the JSON results
  (read by the `failure-reporter` agent), and traces and screenshots of failed tests. All three are
  gitignored locally.
- `name`: includes the PR number and `run_attempt`, so a re-run does not collide with the earlier
  upload's name.
- `if-no-files-found: ignore`: if E2E never started (for example the browser install failed), the
  step does not add a second, misleading error.
- `retention-days: 14`: artifacts are deleted after 14 days.

`test-results/` only holds files for failed tests (`trace: "retain-on-failure"`,
`screenshot: "only-on-failure"`). On a fully green run it may be empty or missing.

There is no artifact for the `checks` job. Its output is the step logs.

## Exit codes
GitHub Actions decides pass or fail from exit codes:
- A `run:` step fails when its command exits with a non-zero code. On Ubuntu, `run:` uses
  `bash -e`, so the first failing command in a multi-line script stops it.
- A failed step makes its job fail. A failed job makes the workflow run fail.
- `tsc` exits non-zero on type errors, `vite build` on build errors, Vitest and Playwright when any
  test fails (or, for Playwright, when a `test.only` is found with `CI` set). npm passes the script's
  exit code through.
- A job that passes `timeout-minutes` is stopped and marked failed.
- `if:` conditions decide whether a step runs. A skipped step does not fail the job.

## Results

> The results below come only from runs actually observed. Sections marked **Pending** still need
> evidence and must not be read as passing.

### Local results
Commands run locally, on the same branch, before relying on CI:

| Command | Result | Notes |
|---|---|---|
| `npx --no -- tsc -p server/tsconfig.json` | **Pending** | |
| `npm run build -w web` | **Pending** | |
| `npm run test:server` | **Pending** | |
| `npm run test:web` | **Pending** | |
| `npm run test:e2e` | **Pending** | |

### GitHub Actions results
| Item | Observed |
|---|---|
| Pull request | **Pending** |
| Run URL / ID | **Pending** |
| Commit tested | **Pending** |
| `checks` job | **Pending** |
| `e2e` job | **Pending** |
| Duration | **Pending** |
| Artifact uploaded | **Not confirmed**: no evidence yet that `playwright-pr-<n>-attempt-<n>` exists on the run |

### Actions runtime warning
**Pending.** Record here whether the run showed an annotation about the Node.js runtime used by
`actions/checkout@v4`, `actions/setup-node@v4` or `actions/upload-artifact@v4`, with its exact text.
If no such warning appeared, say so.

## Security
- **Least privilege**: `permissions: contents: read`. The token cannot write anything.
- **No secrets**: the workflow reads none, so there is nothing to leak in logs.
- **`pull_request`, not `pull_request_target`**: PR code runs with a read-only token and, for forks,
  without secrets. `pull_request_target` would run with base-branch privileges and is unsafe for
  testing untrusted code.
- **Locked dependencies**: `npm ci` installs exactly the lock file. `npx --no` never fetches a
  package on the fly.
- **Action pinning**: actions are pinned to major tags (`@v4`), not commit SHAs. A compromised or
  retagged release would be picked up automatically. Pinning to SHAs (and updating them with
  Dependabot) is the stricter option.
- **Artifacts**: reports and traces may contain page content and test data. Anyone with read
  access to the repository can download them for 14 days. The tests use only generated data.
- **Third-party code**: `npm ci` runs package install scripts (for example the `better-sqlite3`
  native build). They run with the read-only token only.

## Limitations
- **No `push` trigger**: `main` is not tested after merge, and builds no cache of its own.
- **One OS and one Node version**: only `ubuntu-latest` and Node 20. No matrix for Windows, macOS or
  other Node versions, and no Firefox or WebKit in E2E.
- **No lint**: static analysis is TypeScript only, because the project has no lint script.
- **Duplicated setup**: `e2e` repeats checkout, Node setup and `npm ci`, which costs time.
- **No browser cache**: Chromium and its system packages are downloaded on every E2E run.
- **Serial E2E**: `workers: 1` keeps tests reliable but makes the job slower as the suite grows.
- **Not required by itself**: a failing CI run does not block merging unless branch protection
  marks `checks` and `e2e` as required status checks. That is a repository setting, not part of
  this file.
- **`ubuntu-latest` moves**: a change of image can change tool versions without any change here.

## Reproduce locally
The same checks, in the same order, from the repository root (Node 20):

```bash
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm run test:server
npm run test:web
npm run e2e:install          # first time on a machine; CI adds -- --with-deps
npm run test:e2e             # needs ports 5173, 3001 and 3002 free
```

To match CI's `test.only` rule, run the E2E step with `CI=true npm run test:e2e`.
Reports end up in `playwright-report/`, `reports/results/playwright.json` and `test-results/`.
Open the HTML report with `npx playwright show-report`.

To reproduce on GitHub:
1. Push the branch and open a PR (or push a new commit to an open PR).
2. Open the PR's **Checks** tab, or the repository's **Actions** tab, and select the
   **Continuous Integration** run.
3. Read the `checks` and `e2e` job logs. Download the Playwright artifact from the run's
   **Artifacts** section, if one was uploaded.
