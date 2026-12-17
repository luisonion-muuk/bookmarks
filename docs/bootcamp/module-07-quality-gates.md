# Module 07 — Automated Validation & Quality Gates

## Objective
Turn the CI pipeline from Module 06 into a **quality gate**: a check that must pass before a pull
request can be merged into `main`. The module adds three things on top of
`.github/workflows/ci.yml`:

1. **Machine-readable reports**: JUnit XML for the Vitest suites, plus the Playwright reports that already existed.
2. **Execution summaries**: a short table on each run page, written to `GITHUB_STEP_SUMMARY`.
3. **Merge enforcement**: branch protection on `main` that makes the `checks` and `e2e` jobs
   *required status checks*.

The module then shows the gate working. A controlled failure is injected, GitHub blocks the
merge, and a `git revert` restores the green state and makes the merge button available again.

Module 06 listed this as a limitation: "a failing CI run does not block merging unless branch
protection marks `checks` and `e2e` as required status checks." This module removes that limitation.

## Automated validation fundamentals
Automated validation means every change is checked by machines, the same way each time, before a
person decides to merge it. Three properties matter:

| Property | Meaning | How `ci.yml` provides it |
|---|---|---|
| **Repeatable** | Same input, same verdict | Fresh `ubuntu-latest` runner, `npm ci` from the lock file, Node 20 |
| **Observable** | The verdict can be read and explained | Step logs, JUnit XML, Playwright HTML/JSON, execution summary |
| **Enforced** | A bad verdict has consequences | Required status checks on `main` (repository setting, not in YAML) |

Module 06 covered the first property and part of the second. Module 07 completes the second
(reports and summaries) and adds the third (enforcement).

## Quality gates: definition and purpose
A **quality gate** is a pass/fail condition that a change must meet before it moves to the next
stage. In this repository the stage is "merged into `main`", and the condition is:

> Both the `checks` job and the `e2e` job report success on the latest commit of the PR, and the
> PR branch is up to date with `main`.

Why use one:
- **Shift left**: type errors, broken builds and failing tests are caught before merging, when they cost least to fix.
- **No reliance on memory**: CLAUDE.md says "Run the relevant tests before saying a task is
  done". The gate enforces that rule even when someone forgets.
- **One shared definition of done**: everyone, including AI agents, works against the same check.

```mermaid
flowchart LR
  Dev[Commit pushed to PR] --> CI[CI workflow]
  CI --> G{Quality gate<br/>checks ✅ and e2e ✅<br/>branch up to date}
  G -->|yes| M[Merge allowed]
  G -->|no| B[Merge blocked]
  B --> Fix[Fix or revert, push again] --> CI
```

## Execution statuses
GitHub reports results at three levels: step, job (check run) and workflow run. The workflow
reads the four statuses below through `steps.<id>.outcome` and maps each one to an icon:

```js
const status = (o) =>
  ({ success: "✅ success", failure: "❌ failure", skipped: "⏭️ skipped", cancelled: "🚫 cancelled" })[o] ??
  `❔ ${o || "not available"}`;
```

| Status | Meaning | Typical cause in this pipeline | Effect on a required check |
|---|---|---|---|
| `success` | Ran and exited with code 0 | All tests passed | Satisfies it |
| `failure` | Ran and exited non-zero (or timed out) | A test failed, `tsc` error, injected `exit 1` | Blocks merge |
| `skipped` | Did not run because a condition was false | `e2e` when `checks` failed; a check step when `npm ci` failed | **Does not block by itself** (see [below](#why-a-skipped-e2e-does-not-guarantee-merge-blocking)) |
| `cancelled` | Stopped before it finished | A newer push to the same PR (`concurrency`), manual cancel | Not success, so the requirement is not met |

Check runs can also end as `neutral`, `timed_out` or `action_required`. This workflow does not
produce `neutral` or `action_required`. A job that goes over `timeout-minutes` is shown as failed.

### Why a skipped `e2e` does not guarantee merge blocking
When `checks` fails, `e2e` (`needs: checks`) does not run and is shown as **skipped**. GitHub's
documentation says that a job skipped because of a condition reports its status as success for
required-check purposes. So the skipped `e2e` does **not** block the merge on its own.

In the fault-injection run, the merge was blocked because the **`checks` job failed**, and `checks`
is a required status check. The skipped `e2e` only adds to the result. This is why both jobs must
be required: `checks` blocks when the early validations fail, and `e2e` blocks when the E2E tests
themselves fail.

## Status Checks vs Required Status Checks

| | Status check | Required status check |
|---|---|---|
| What it is | Any check result reported on a commit (here: jobs `checks` and `e2e`) | A status check that branch protection names as mandatory |
| Where it is defined | The workflow (`jobs.<id>.name`) | Repository settings → Branches → rule for `main` |
| Effect when failing | Red ✗ on the PR. Merging is still possible | Merge button disabled: "Merging is blocked…" |
| Effect when missing | Nothing | PR waits forever: "Expected — Waiting for status to be reported" |
| Versioned in git | Yes (`ci.yml`) | **No**, it is repository configuration |

Required checks are matched **by name**. The names here are the job names:

```yaml
jobs:
  checks:
    name: checks
  # ...
  e2e:
    name: e2e
    needs: checks
```

If a job is renamed in `ci.yml`, the old required check never reports, and every PR into `main`
waits until the rule is updated.

## Branch Protection Rules
A branch protection rule sets conditions that every change to a branch must meet. The rule for
`main` makes the CI result binding:

```mermaid
flowchart TD
  P[Change targeting main] --> Q{Via pull request?}
  Q -->|direct push| D[Rejected]
  Q -->|yes| R{Required checks<br/>checks + e2e succeeded?}
  R -->|no / pending| B[Merge blocked]
  R -->|yes| U{Branch up to date<br/>with main?}
  U -->|no| UP[Update branch → CI runs again]
  UP --> R
  U -->|yes| M[Merge enabled]
  M -.->|admins cannot bypass| M
```

The exact settings used are listed in
[GitHub branch protection configuration](#github-branch-protection-configuration).

## JUnit XML reporting
JUnit XML is a common test-report format that most CI tools, dashboards and test managers can read.
Vitest writes it through its built-in `junit` reporter:

```yaml
      - name: Server tests
        id: test_server
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: >-
          npm test -w server --
          --reporter=default --reporter=junit
          --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-server.xml"

      - name: Web tests
        id: test_web
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: >-
          npm test -w web --
          --reporter=default --reporter=junit
          --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-web.xml"
```

- `--reporter=default` keeps the normal console output in the step log. `--reporter=junit` adds the XML file.
- `--outputFile.junit=…` sets the file for the `junit` reporter only.
- The path is absolute (`$GITHUB_WORKSPACE/...`) because Vitest resolves `outputFile` from the
  workspace folder (`server/` or `web/`). A relative path would put the files in
  `server/reports/...` and `web/reports/...`.
- `reports/results/` is gitignored, so the reports never end up in commits.

Shape of the file (structure only; the counts come from the real run):

```xml
<testsuites name="vitest tests" tests="…" failures="…" errors="…" time="…">
  <testsuite name="src/…test.ts" tests="…" failures="…" errors="…" skipped="…">
    <testcase classname="…" name="…" time="…"/>
  </testsuite>
</testsuites>
```

The summary step reads the counters from the root `<testsuites>` element only, so no test is
counted twice. Vitest 2 (`^2.1.8` in both workspaces) leaves `skipped` off the root element. In that
case the script adds up `skipped` from each `<testsuite>` element:

```js
// Counts come from the root <testsuites> element only, so no test is counted twice.
// Vitest 2 leaves `skipped` off the root; then it is summed from the <testsuite> elements.
```

## Playwright reporting
Playwright's reporters are set in `tests/e2e/playwright.config.ts`, not in the workflow:

```ts
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
    ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
  ],
```

| Reporter | Output | Used for |
|---|---|---|
| `list` | Step log | Reading progress live in the job log |
| `html` | `playwright-report/` | Browsing results, traces and screenshots after downloading the artifact |
| `json` | `reports/results/playwright.json` | The execution summary (`stats`) and the `failure-reporter` agent |

The e2e summary reads only `stats` from the JSON report and checks that every counter is an integer:

```js
const s = JSON.parse(fs.readFileSync("reports/results/playwright.json", "utf8")).stats;
const keys = ["expected", "unexpected", "flaky", "skipped"];
if (s && keys.every((k) => Number.isInteger(s[k]))) stats = s;
```

| Counter | Meaning |
|---|---|
| `expected` | Tests whose result matched what was expected (normally: passed) |
| `unexpected` | Tests that failed |
| `flaky` | Tests that failed and then passed on retry (always 0 here: `retries: 0`) |
| `skipped` | Tests not run (`test.skip`, `test.fixme`) |

## Artifacts and retention policies
The workflow uploads two artifacts per successful run. Each name includes the PR number and the run
attempt, so a re-run never reuses an earlier name.

```yaml
      - name: Upload JUnit reports
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            reports/results/junit-server.xml
            reports/results/junit-web.xml
          if-no-files-found: warn
          retention-days: 14
```

| Artifact | Job | Contents | `if-no-files-found` | Retention |
|---|---|---|---|---|
| `junit-pr-<PR>-attempt-<n>` | `checks` | `junit-server.xml`, `junit-web.xml` | `warn` | 14 days |
| `playwright-pr-<PR>-attempt-<n>` | `e2e` | `playwright-report/`, `playwright.json`, `test-results/` | `ignore` | 14 days |

- `if: ${{ !cancelled() }}`: upload even after a failed step. Reports are most useful then.
- `warn` for JUnit: a missing file means a test step never ran (for example `npm ci` failed). A
  warning annotation records that without failing the upload.
- `ignore` for Playwright: if E2E never started, the step adds no second, misleading error.
  `test-results/` only holds files for failed tests, so on a green run it may be missing.
- `retention-days: 14`: shorter than the repository default. This keeps storage low, and reports
  older than two weeks have little value for PR review. A repository or organization limit lower
  than 14 days would take priority.

The artifact count tells you which jobs ran. **2** means both jobs reached their upload step.
**1** means only `checks` uploaded, because `e2e` was skipped.

## Execution Summary and `GITHUB_STEP_SUMMARY`
`GITHUB_STEP_SUMMARY` is a file path that GitHub provides to every step. Markdown appended to it is
shown on the run's **Summary** page, under the job name. Both jobs end with a summary step:

```yaml
      # Reports only: the job's pass/fail comes from the steps above, not from this one.
      - name: Execution summary
        if: ${{ !cancelled() }}
        env:
          PR_NUMBER: ${{ github.event.pull_request.number }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          MERGE_SHA: ${{ github.sha }}
          RUN_ID: ${{ github.run_id }}
          RUN_ATTEMPT: ${{ github.run_attempt }}
          OUT_TYPECHECK: ${{ steps.typecheck.outcome }}
          OUT_BUILD: ${{ steps.build.outcome }}
          OUT_TEST_SERVER: ${{ steps.test_server.outcome }}
          OUT_TEST_WEB: ${{ steps.test_web.outcome }}
        run: |
          node - <<'EOF' >> "$GITHUB_STEP_SUMMARY"
          ...
          EOF
```

Design choices:
- **Node, not a third-party action**: the script runs on the Node 20 that is already installed,
  so it adds no dependency.
- **Quoted heredoc (`<<'EOF'`)**: bash does not expand `$…` or backticks inside the script.
- **Values via `env:`**: `${{ … }}` expressions are passed as environment variables instead of
  being placed inside the script text, so no event value can inject code (see [Security](#security-considerations)).
- **Head vs merge commit**: the summary shows both `head.sha` (the commit the author pushed) and
  `github.sha` (the merge commit GitHub actually tested).
- **"data not available"**: if a report is missing or unreadable, the table says so. It never shows zeros.

`checks` summary layout:

| Validation | Outcome |
|---|---|
| Backend typecheck | ✅ success |
| Frontend build | ✅ success |
| Backend tests | ✅ success |
| Frontend tests | ✅ success |

followed by a `JUnit report | Tests | Failures | Errors | Skipped` table with backend, frontend
and total rows. The `e2e` summary has one `Expected | Unexpected | Flaky | Skipped` row.

## Step identifiers and outcomes
A step's `id` lets later steps read its result through `steps.<id>.outcome`:

| `id` | Step | Read by |
|---|---|---|
| `install` | `npm ci` | `if:` of every check step |
| `typecheck` | Backend typecheck | `OUT_TYPECHECK` |
| `build` | Frontend build | `OUT_BUILD` |
| `test_server` | Server tests | `OUT_TEST_SERVER` |
| `test_web` | Web tests | `OUT_TEST_WEB` |
| `test_e2e` | End-to-end tests | `OUT_TEST_E2E` |

`outcome` vs `conclusion`: `outcome` is the result before `continue-on-error` is applied, and
`conclusion` is the result after. No step here uses `continue-on-error`, so the two are always the
same. `outcome` was chosen because it shows the real result of the command.

Conditions used:

| Expression | Meaning |
|---|---|
| `!cancelled()` | Run even if an earlier step failed, unless the run was cancelled |
| `steps.install.outcome == 'success'` | Run only if dependencies were installed |
| *(no `if:`)* | Default `success()`: run only if every earlier step succeeded |

The `e2e` job's steps up to `End-to-end tests` have no `if:`. If the browser install fails,
`test_e2e` is skipped, and the summary shows `⏭️ skipped` with "data not available".

## npm argument forwarding and reporters
`--` tells npm "everything after this goes to the script, not to npm":

```bash
npm test -w server -- --reporter=default --reporter=junit --outputFile.junit=/abs/path.xml
#        └ runs "vitest run" in server/   └ appended: vitest run --reporter=default ...
```

The workflow does **not** use the root script `npm run test:server`, as the comment in `ci.yml` explains:

```yaml
      # Same command as `npm run test:server`, called on the workspace directly: arguments after
      # `--` on the root script would go to the inner `npm test`, not to Vitest.
```

| Command | What Vitest receives |
|---|---|
| `npm run test:server -- --reporter=junit` | Nothing. The flag is appended to `npm test -w server`, so the inner npm reads it as an npm option |
| `npm test -w server -- --reporter=junit` | `vitest run --reporter=junit` ✔ |
| `npm run e2e:install -- --with-deps` | `playwright install chromium --with-deps` ✔ (one level only) |

`npm test -w server` runs exactly the same command as `npm run test:server` (`vitest run` in
`server/`), so CI and local runs stay the same.

## Pipeline architecture and job dependencies

```mermaid
flowchart TD
  EV[pull_request<br/>opened / synchronize / reopened] --> CG{concurrency<br/>ci-pr-&lt;PR&gt;}
  CG -->|older run, same PR| CX[🚫 cancelled]
  CG --> C

  subgraph C[Job checks · 15 min]
    direction TB
    c1[Checkout + Node 20] --> c2["npm ci (id: install)"]
    c2 --> c3["Backend typecheck (typecheck)"]
    c3 --> c4["Frontend build (build)"]
    c4 --> c5["Server tests + JUnit (test_server)"]
    c5 --> c6["Web tests + JUnit (test_web)"]
    c6 --> c7["Upload JUnit reports<br/>if !cancelled()"]
    c7 --> c8["Execution summary<br/>→ GITHUB_STEP_SUMMARY"]
  end

  C -->|needs: checks<br/>success only| E
  C -->|failure| ES[e2e ⏭️ skipped]

  subgraph E[Job e2e · 20 min]
    direction TB
    e1[Checkout + Node 20 + npm ci] --> e2[Install Chromium --with-deps]
    e2 --> e3["npm run test:e2e (test_e2e)"]
    e3 --> e4["Upload Playwright artifacts<br/>if !cancelled()"]
    e4 --> e5["Execution summary<br/>→ GITHUB_STEP_SUMMARY"]
  end

  E --> BP{Branch protection on main<br/>required: checks, e2e}
  ES --> BP
  BP --> PR[Merge enabled / blocked]
```

Steps c3 to c6 run one after another, but each depends only on `install` succeeding. One failing
check does not hide the others.

| Job | Depends on | Runs when | Timeout | Artifact |
|---|---|---|---|---|
| `checks` | — | Every qualifying PR event | 15 min | `junit-pr-…` |
| `e2e` | `checks` | `checks` succeeded | 20 min | `playwright-pr-…` |

## GitHub branch protection configuration
Configured under **Settings → Branches → Branch protection rules** for `main`:

| Setting | Value | Why |
|---|---|---|
| Protected branch | `main` | The integration branch |
| Require a pull request before merging | ✅ Enabled | No direct pushes, so every change goes through CI |
| Require approvals | ❌ Disabled | Bootcamp repo with a single author. The gate is automated only |
| Require status checks to pass before merging | ✅ Enabled | Makes CI binding |
| Required checks | `checks`, `e2e` | Both jobs, for the reasons in [Execution statuses](#why-a-skipped-e2e-does-not-guarantee-merge-blocking) |
| Require branches to be up to date before merging | ✅ Enabled | The green result must come from a merge with the current `main` |
| Do not allow bypassing the above settings | ✅ Enabled | Admins are bound too |
| Allow force pushes | ❌ Disabled | History on `main` cannot be rewritten |
| Allow deletions | ❌ Disabled | `main` cannot be deleted |

Steps to configure it:
1. Make sure the workflow has run at least once on a PR, so that `checks` and `e2e` appear in the
   status-check search box.
2. **Settings → Branches → Add branch protection rule**, pattern `main`.
3. Enable **Require a pull request before merging** and clear **Require approvals**.
4. Enable **Require status checks to pass before merging**, then **Require branches to be up to
   date before merging**. Search for and add `checks` and `e2e`.
5. Enable **Do not allow bypassing the above settings**. Leave **Allow force pushes** and **Allow
   deletions** off.
6. Save.

## Why two pull requests were used

| | PR #7 — official | PR #8 — experimental |
|---|---|---|
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Permanent implementation of reporting and summaries | Prove that the gate blocks and then releases a merge |
| Contains the fault | No | Yes, then reverted |
| Protected target | No (stacked module branch) | **Yes** (`main`) |

- The bootcamp branches are **stacked**: each module's PR targets the previous module's branch, so
  its diff shows only that module's work. PR #7 therefore targets
  `bootcamp/module-06-github-actions`, which has no branch protection. A failure there would be red
  but would not demonstrate a **blocked merge**.
- Branch protection is configured on `main`. The block can only be shown with a PR against `main`.
- Keeping the fault on a separate, throwaway branch means the official PR's history never contains
  an intentional failure, not even a reverted one.

## Controlled Fault Injection
To prove the gate works, a failure was introduced **in the workflow**, not in application code
and not in the tests. A step that always fails was added at the end of the `checks` job.

In the local clone, the injected change on `bootcamp/m07-fault-injection` is the following
(local commit `66c6f3e`; the evidence below refers to commit `88290eb` in `miguelmuuklabs/bookmarks`,
see [Limitations](#limitations)):

```diff
@@ -144,6 +144,11 @@ jobs:
           ].join("\n"));
           EOF

+      - name: Controlled quality gate failure
+        run: |
+          echo "::error::Intentional quality gate failure"
+          exit 1
+
   e2e:
     name: e2e
     needs: checks
```

Why inject it in the workflow:
- **No change to the product or the tests**: application code, tests and contracts stay
  untouched. A broken test would mean editing test files, which this module must not do.
- **Fully deterministic**: `exit 1` always fails. It does not depend on timing or test data.
- **Isolates the gate mechanism**: everything that *should* pass still passes. The only variable is the gate.
- **Easy to undo exactly**: one commit, removed with one `git revert`.

```mermaid
sequenceDiagram
  participant Dev as Developer
  participant GH as GitHub PR #8 → main
  participant CI as Actions
  Dev->>GH: push 88290eb (inject exit 1)
  GH->>CI: pull_request synchronize
  CI-->>GH: checks ❌ failure · e2e ⏭️ skipped
  GH-->>Dev: "Merging is blocked due to failing merge requirements."
  Dev->>Dev: git revert --no-edit 88290eb
  Dev->>GH: push revert commit
  GH->>CI: pull_request synchronize
  CI-->>GH: checks ✅ success · e2e ✅ success
  GH-->>Dev: Merge button enabled
```

### Why the JUnit reports show passing tests while the workflow fails
In the fault-injection run, both test suites passed (backend 215, frontend 178), yet `checks` failed. This is expected:

1. The injected step is the **last** step of `checks`, after the tests, the JUnit upload and the summary.
2. The test steps ran normally and exited 0. Their JUnit files correctly record 0 failures.
3. The summary step ran **before** the injected step, so its outcome table showed only ✅.
4. Then the injected step exited 1. A failed step fails the job, whatever the earlier steps reported.

JUnit XML describes **the tests**. The job conclusion describes **every step**. A gate based only on
the reports would have missed this failure. The required status check is based on the job
conclusion, so it caught it.

## Exit codes and error annotations
- A `run:` step on Ubuntu runs as `bash -e {0}` by default (with `-o pipefail` when `shell: bash`
  is set explicitly). Any non-zero exit fails the step.
- Failed step → failed job → failed check run → required check not met → merge blocked.
- `echo "::error::<message>"` is a **workflow command**. GitHub turns it into an error
  **annotation**, shown in the run summary and next to the failing step. It does **not** fail the
  step on its own. The `exit 1` that follows does.
- Other annotations: `::warning::`, `::notice::`. `upload-artifact` with `if-no-files-found: warn`
  produces a warning annotation in the same way.

| Source | Exit non-zero when |
|---|---|
| `npm ci` | Lock file and `package.json` disagree, install fails |
| `tsc` / `vite build` | Type or build errors |
| `vitest run` | Any test fails or errors |
| `playwright test` | Any unexpected result, a web server fails to start, or `test.only` with `CI` set |
| Summary `node -` | The script throws. This would fail the job even though the step is "reports only" (see [Limitations](#limitations)) |
| Injected step | Always (`exit 1`) |

## Recovery using `git revert`
The failure was removed with:

```bash
git switch bootcamp/m07-fault-injection
git revert --no-edit 88290eb
git push
```

- `git revert` creates a **new commit** that undoes `88290eb`. It does not rewrite history.
- It works without force-pushing, which is consistent with the "no force pushes" policy on `main`
  (even though that rule protects `main`, not this branch).
- The audit trail stays visible in the PR: the fault, its failed run, the revert and its green run.
- `--no-edit` keeps the default message `Revert "<original subject>"`.
- Pushing the revert triggers `pull_request: synchronize`, which starts a new run (and would cancel
  any run still in progress for PR #8 through `concurrency`).

## Real execution evidence

> Everything in this section was reported from the GitHub UI for repository
> `miguelmuuklabs/bookmarks`. It was not re-checked while writing this document (no API or MCP
> calls were made). Fields not reported are marked **Not recorded**.

### Links
- PR #7 (official): <https://github.com/miguelmuuklabs/bookmarks/pull/7>
- PR #8 (fault injection): <https://github.com/miguelmuuklabs/bookmarks/pull/8>
- Run 50078919767 (PR #7, success): <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767>
- Run 50081451695 (PR #8, injected failure): <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695>
- Run 50082067689 (PR #8, recovery): <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689>

### Comparison of the three runs

| | Run 1: official | Run 2: fault injection | Run 3: recovery |
|---|---|---|---|
| Execution ID | 50078919767 | 50081451695 | 50082067689 |
| PR | #7 | #8 | #8 |
| Target | `bootcamp/module-06-github-actions` | `main` | `main` |
| Commit | Not recorded | `88290eb` | Not recorded (revert of `88290eb`) |
| `checks` | ✅ success (36 s) | ❌ failure | ✅ success |
| `e2e` | ✅ success (2 min 6 s) | ⏭️ skipped | ✅ success |
| Backend (Vitest) | 215 passed | 215 passed | Not recorded |
| Frontend (Vitest) | 178 passed | 178 passed | Not recorded |
| Playwright | 136 passed | Did not run | 136 expected · 0 unexpected · 0 flaky · 0 skipped |
| Total tests | **529 passed** | 393 passed (E2E not run) | Not recorded as a total |
| Artifacts | 2 | 1 | 2 |
| Total duration | Not recorded as a total | 27 s | 2 min 12 s |
| Merge state | Not applicable (unprotected target) | **Blocked** | **Enabled** |

Run 1 total: 215 + 178 + 136 = 529.

Message shown by GitHub on PR #8 during run 2:

> Merging is blocked due to failing merge requirements.

How to read run 2:
- 1 artifact: only `checks` reached an upload step (`junit-pr-8-attempt-<n>`). `e2e` never started,
  so no Playwright artifact.
- 27 s total, shorter than run 1's `checks` alone (36 s). This was **observed**. The cause was
  **not verified** (runner and cache conditions differ between runs).
- 215 + 178 passed while the job failed: see [Why the JUnit reports show passing tests](#why-the-junit-reports-show-passing-tests-while-the-workflow-fails).

### Verified evidence vs not verified

| Claim | Status |
|---|---|
| Counts, statuses, durations and artifact counts above | Reported from the GitHub UI by the operator |
| Merge blocked message on PR #8 | Reported, quoted verbatim |
| Merge button enabled after recovery | Reported |
| Branch protection settings | Reported from repository settings |
| Contents of the downloaded artifacts (XML, HTML report) | **Not inspected.** Only the artifact count was observed |
| Exact artifact names | **Not recorded.** Expected from the `name:` patterns in `ci.yml` |
| Whether PR #8 was merged or closed after recovery | **Not recorded** |
| Run links resolve to the exact runs | **Not checked.** Built from the reported IDs |

### Actions runtime deprecation warnings
The runs showed Node.js runtime deprecation warnings. These concern the **JavaScript runtime GitHub
Actions uses to execute the actions themselves** (`actions/checkout@v4`, `actions/setup-node@v4`,
`actions/upload-artifact@v4`). GitHub is moving that runtime from Node 20 to a newer major version.

They do **not** concern the project's Node.js version:

| | Actions runtime | Project runtime |
|---|---|---|
| What it runs | The code inside each `uses:` action | `npm ci`, `tsc`, Vitest, Vite, Playwright, the summary script |
| Chosen by | The action's own `action.yml` (`runs.using`) and the runner | `actions/setup-node` with `node-version: 20` |
| Changed by | Upgrading the action version | Editing `node-version` in `ci.yml` |
| Affected by the warning | Yes | No |

The warnings did not change any job result. The fix is to upgrade the actions to releases built for
the newer runtime once they are available, in a separate change. `ci.yml` was not modified in this
module. The exact text of the warnings was **not recorded** for this document.

## Security considerations
- **Least privilege**: `permissions: contents: read`, unchanged from Module 06. Uploading
  artifacts and writing the step summary need no extra token scopes.
- **No script injection in summaries**: every `${{ … }}` value reaches the script through `env:`
  and is read with `process.env`. The quoted heredoc stops shell expansion. PR titles and branch
  names, which an attacker could control, are never used.
- **Artifacts**: JUnit files hold test names and timings. Playwright reports and traces may hold
  page content. Anyone with read access to the repository can download them for 14 days. The tests
  use only generated data.
- **Bypass disabled**: administrators cannot merge red PRs into `main`.
- **No force pushes or deletions**: the history of `main` and the evidence trail are kept.
- **`pull_request` trigger**: fork PRs get a read-only token and no secrets.
- **The workflow is part of the PR**: the fault injection shows that a PR can change `ci.yml`, and
  the changed version is what runs for that PR. A PR could just as easily *remove* a test step and
  still report `checks: success`. With **Require approvals** disabled, no human reviews such a
  change. Possible mitigations (not applied here): required reviews with `CODEOWNERS` on
  `.github/workflows/`, or organization rulesets with required workflows.
- **Check source**: a required check is matched by name. Pinning the expected source (GitHub
  Actions) in the rule stops another integration from reporting a check with the same name.

## Limitations
- **Evidence was not re-verified here**: the numbers come from the operator's observations in the
  GitHub UI. No API, MCP or `gh` call was made while writing this document.
- **Repository and commit mismatch with the local clone**: the evidence refers to
  `miguelmuuklabs/bookmarks` and commit `88290eb`. The local clone this document was written in
  points to `luisonion-muuk/bookmarks`, and its fault-injection commit is `66c6f3e` (reverted by
  `2b66660`). The injected step shown above comes from the local commit. It is assumed, but not
  verified, that `88290eb` has the same content.
- **Run links**: built as `/actions/runs/<id>` from the reported "Execution IDs". If any ID is a
  job ID rather than a run ID, that link will not resolve.
- **Artifacts not inspected**: only their number was observed.
- **Branch protection lives outside git**: it cannot be reviewed in a PR and can drift. Use
  repository rulesets, or document changes here.
- **Skipped counts as success**: a skipped required job does not block by itself. This setup is
  safe only because `checks` is also required.
- **No human review**: approvals are disabled, so the gate is purely automated.
- **"Reports only" summary can still fail the job**: if the summary script itself throws, its step
  exits non-zero and fails the job. The script guards file reads with `try/catch` to make this unlikely.
- **Up to date requirement costs time**: every merge into `main` can force other PRs to update and
  re-run the whole pipeline (about 2 minutes per run, from the observed durations).
- **No `push` trigger**: `main` is not re-tested after merge (unchanged from Module 06).

## Step-by-step reproduction guide

### Locally (reports only, Node 20)
```bash
npm ci
npm test -w server -- --reporter=default --reporter=junit \
  --outputFile.junit="$PWD/reports/results/junit-server.xml"
npm test -w web -- --reporter=default --reporter=junit \
  --outputFile.junit="$PWD/reports/results/junit-web.xml"
npm run e2e:install                 # first time on a machine
CI=true npm run test:e2e            # needs ports 5173, 3001 and 3002 free
ls reports/results/                 # junit-server.xml  junit-web.xml  playwright.json
```

### On GitHub: the gate
1. Configure branch protection on `main` as in
   [GitHub branch protection configuration](#github-branch-protection-configuration).
2. Push the module branch and open the official PR (here PR #7 → `bootcamp/module-06-github-actions`).
3. Open the run from the PR's **Checks** tab. Confirm `checks` and `e2e` succeeded, the
   **Summary** page shows both execution summaries, and the **Artifacts** section lists 2 artifacts.

### On GitHub: fault injection and recovery
```bash
git switch -c bootcamp/m07-fault-injection bootcamp/module-07-quality-gates
# add the "Controlled quality gate failure" step at the end of the checks job (see above)
git commit -am "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
```
4. Open a PR from `bootcamp/m07-fault-injection` into **`main`**.
5. Wait for the run. Expect `checks` ❌, `e2e` ⏭️, 1 artifact, the `Intentional quality gate
   failure` annotation, and the merge box showing "Merging is blocked due to failing merge
   requirements."
6. Revert and push:
   ```bash
   git revert --no-edit <fault-commit-sha>
   git push
   ```
7. Wait for the new run. Expect `checks` ✅, `e2e` ✅, 2 artifacts, merge button enabled.
8. Close the experimental PR without merging, or merge it only if its net diff is wanted on `main`.

## Final deliverables and conclusions

### Deliverables
| Deliverable | Location | State |
|---|---|---|
| JUnit reporting, artifacts and execution summaries | `.github/workflows/ci.yml` (commit `1918da3`) | Implemented |
| Official PR | PR #7 | Run 50078919767: 529 tests passed, 2 artifacts |
| Branch protection on `main` | Repository settings | Configured (reported) |
| Fault injection and recovery | PR #8 | Blocked in run 50081451695, released in run 50082067689 |
| Technical documentation | `docs/bootcamp/module-07-quality-gates.md` | This document |

### Conclusions
- CI now produces **observable** results: standard JUnit XML, Playwright HTML/JSON, and a summary on
  every run page that reads each step's outcome.
- With **required status checks**, CI results are **enforced**: a failing `checks` job prevented
  merging into `main`, even though every test passed.
- The test reports and the gate answer different questions. Reports describe the tests. The gate
  covers every step of the job. Both are needed.
- `e2e` being skipped is not enough to block a merge. Requiring both jobs is what closes that gap.
- Recovery used `git revert` with no history rewrite. The full fail → block → fix → pass cycle
  stays auditable in PR #8.
- The main remaining risk is that the workflow can be changed by the PR it validates. Required
  reviews on workflow files are the next step to close it.
