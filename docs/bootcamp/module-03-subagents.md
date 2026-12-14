# Module 03: Subagents (case study)

## Goal
Use specialized subagents to find a defect in an uncommitted change and turn the finding into a regression test. The main session coordinates and never does the analysis itself.

## Roles and tools
| Agent | Role | Tools |
|---|---|---|
| Main session | Delegates, relays results, runs `npm install` | All |
| code-reviewer | Read-only analysis of the diff against HEAD | Read, Grep, Glob, Bash |
| test-engineer | Turns findings into e2e regression tests (`tests/e2e/regression.spec.ts` only) | Read, Write, Edit, Bash, Grep, Glob |
| frontend-dev | Owns web unit tests next to the code in `/web` | Read, Edit, Write, Bash, Grep, Glob |

## Constraints given to the agents
- code-reviewer: read only. No file changes, no test runs.
- test-engineer and frontend-dev: do not change application code, do not fix the defect, only add to existing tests, no commits, no other agents.
- Agents report back only to the main session. The user approves each next step.

## Isolated context
Each subagent starts with only the brief the main session writes for it. The handoff is the findings table, copied unchanged. The main session sees only each agent's final report, not its tool output.

## Reused Skill
No Skill was invoked in this session. The reusable parts were the agent definitions in `.claude/agents/*.md`.

## Controlled defect
In `web/src/search.ts:20` (uncommitted), `foldAscii(bookmark.url)` was changed to `foldAscii(bookmark.url.split("#")[0])`.

## Real findings
- First code-reviewer run: the working tree was clean, so there were no findings.
- Second run, with the change in place, found one issue:

| ID | file:line | type | severity | spec AC affected | suggested level |
|---|---|---|---|---|---|
| F1 | web/src/search.ts:20 | defect | should-fix | AC6, AC23, D21; D22/D26 | web-unit |

**Evidence:** the client matcher drops the URL fragment, which contradicts specs/search.md D21 ("The full URL is searched exactly as stored"). The server still matches the full URL. Example: url `https://a.com/p#intro` with query `intro` gives `false` on the client.

## Handoff and severity normalization
- **Severity:** not changed. test-engineer's input format (IDs `CR-n`) defines no severity scale, so `should-fix` was kept.
- **ID:** renamed from `F1` to `CR-1`.
- **Description and evidence:** passed unchanged.

## RED
**test-engineer (real result):** it wrote no test. Its ownership rules allow e2e tests only, so it marked CR-1 `uncovered: frontend-dev`. Its `npm run test:web` run failed before any test ran:
```
sh: vitest: command not found
npm error code 127
```

**After `npm install`, frontend-dev:** added this block to `web/src/search.test.ts`, without changing existing tests:
```ts
it("CR-1: matches the url fragment, since the full url is searched exactly as stored (search D21)", () => {
  const withFragment = { title: "x", url: "https://a.com/p#intro", tags: [] };
  expect(matchesSearch(withFragment, "intro")).toBe(true);
  expect(matchesSearch(withFragment, "#intro")).toBe(true);
  expect(matchesSearch(withFragment, "p#in")).toBe(true);
});
```
`npm run test:web` then gave: `Test Files 1 failed | 2 passed (3)`, `Tests 1 failed | 177 passed (178)`. The failing test is CR-1, with `expected false to be true`.

## GREEN
- We restored `web/src/search.ts` to `foldAscii(bookmark.url)` and kept the new test in `web/src/search.test.ts`.
- Reported result: **178 passed, 0 failed, 7.10 seconds**. This figure was provided by the user; the subagents did not run it.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant CR as code-reviewer
  participant TE as test-engineer
  participant FD as frontend-dev
  U->>M: Review changes vs HEAD
  M->>CR: Brief (read only)
  CR-->>M: Findings table (F1, should-fix)
  U->>M: Delegate F1
  M->>TE: CR-1, unchanged row
  TE-->>M: uncovered: frontend-dev; vitest not found
  U->>M: npm install + frontend-dev
  M->>FD: CR-1 row, add test only
  FD-->>M: RED: 1 failed, 177 passed
  U->>M: Restore search.ts
  Note over M: GREEN: 178 passed, 0 failed
```

## Limits
- Only the web unit tests ran. The server tests (`npm run test:server`) and the E2E tests (`npm run test:e2e`) were not run.
- `npm install` also changed `package-lock.json` (42 lines removed). That change is unrelated to the test.
- Agent instructions and tool lists guide behavior; they are **not a security sandbox**. An agent with Bash or Write could still act outside its brief. Review diffs before committing.
