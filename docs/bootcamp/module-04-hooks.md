# Module 04 — Claude Code Hooks: automatic TypeScript validation

## Objective
Detect TypeScript errors automatically after Claude edits frontend files, without extra dependencies and without
auto-fixing anything. Only two files were added: `.claude/settings.json` and `.claude/hooks/validate-code.mjs`.

## Claude Code execution lifecycle
Claude decides on a tool call. `PreToolUse` hooks run, then the tool runs, then `PostToolUse` hooks run, and the
result goes back to Claude. Hooks are executed by the harness, not by the model, so they run on every matching
tool call. Claude cannot skip them or forget them.

## PostToolUse event and Edit/Write matcher
`PostToolUse` fires after a tool has completed successfully. The matcher `Edit|Write` limits the hook to the two
tools that change file contents. **PostToolUse detects and reports errors. It does not prevent or revert an edit
that has already happened:** the file is already on disk when the hook runs.

## Hooks configuration in settings.json
```json
{ "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"", "timeout": 120 }] }] } }
```
`CLAUDE_PROJECT_DIR` points at the repository root, so the script is found whatever the current directory is. The
path is quoted so that it still works when it contains spaces.

## Validation script responsibilities
`validate-code.mjs` uses only built-in Node modules (`node:child_process`, `node:path`, `node:url`). It:
1. reads the hook event from stdin and parses it as JSON;
2. extracts `tool_input.file_path` and decides whether that file is in scope;
3. runs `npm exec -w web -- tsc --noEmit` from the repository root;
4. reports the result with tagged messages (`[validate-code] PASSED`, `FAILED` or `INFRA ERROR`) and an exit code.
   It never edits files and never fixes errors.

## JSON input through stdin
Claude Code writes one JSON object to the script's stdin. It includes `tool_name`, `tool_input` (with `file_path`)
and `tool_response`. The script reads the whole stream before parsing it. If the input is not valid JSON, that is an
infrastructure error. If the event has no `file_path`, the script exits with 0.

## File scope and execution constraints
- In scope: only `.ts` and `.tsx` files under `web/src/`. The path is made relative to the root and its separators
  are normalised to `/` before the check. Every other file exits with 0 at once, so editing `/server` costs nothing.
- `tsc` checks the whole `web` project, not only the edited file, so existing errors elsewhere are reported too.
- Internal timeout: 100 s, below the hook timeout of 120 s. The script then reports its own timeout before
  Claude Code kills it.
- No dependencies were installed. `typescript` is already a devDependency of `web`.

## Exit codes 0, 1 and 2
| Code | Meaning | Who sees it |
|------|---------|-------------|
| 0 | Type check passed, or the file is out of scope | stdout, visible only in transcript mode |
| 1 | Infrastructure error: bad stdin, npm could not start, timeout, signal, or tsc failed without `error TS` lines | stderr shown to the user, does not block |
| 2 | TypeScript errors (`error TS####` in the output) | stderr sent back to Claude as feedback |

## Windows and macOS compatibility design
- Paths are handled with `node:path` (`relative`, `resolve`, `sep`); no string slicing on `/` or `\`.
- On Windows `npm` is `npm.cmd`, which Node only launches through a shell. The script uses `shell: true` only when
  `process.platform === "win32"`. It passes one fixed command string, which is safe because no input is
  interpolated into it. On macOS it calls `npm` directly with an argument array.
- No Unix-only tools (`grep`, `sed`, `bash` syntax) are used inside the script.
- If `CLAUDE_PROJECT_DIR` is missing, the root falls back to the script's own location (`import.meta.url`).
- Only macOS was used in this exercise. The Windows behaviour follows from the design but was not tested.

## Flow
```mermaid
flowchart TD
  A[Claude calls Edit or Write] --> B[Tool writes file to disk]
  B --> C[Claude Code fires PostToolUse<br/>matcher Edit or Write]
  C --> D[node validate-code.mjs<br/>event JSON on stdin]
  D --> E{Valid JSON?}
  E -- no --> X1[exit 1 · INFRA ERROR on stderr]
  E -- yes --> F{.ts or .tsx under web/src?}
  F -- no --> OK0[exit 0 · nothing to do]
  F -- yes --> G[npm exec -w web -- tsc --noEmit<br/>timeout 100 s]
  G --> H{Result}
  H -- status 0 --> P[exit 0 · PASSED on stdout]
  H -- error TS lines --> Q[exit 2 · FAILED + tsc output on stderr]
  H -- spawn error / timeout / other --> X1
  Q --> R[Claude Code sends stderr back to Claude]
  P --> S[Claude continues; edit stays on disk]
  R --> S
  X1 --> T[Warning shown to user; edit stays on disk]
```

## Controlled TypeScript error introduced
In `web/src/search.ts`, line 20, the code was changed with the Edit tool:
```ts
const url = foldAscii(bookmark.url);          // original
const url: number = foldAscii(bookmark.url);  // controlled error
```
Neither TypeScript nor any tests were run by hand at this step.

## Actual automatic Hook execution
Before the error, a manual run of the script with a simulated in-scope event exited with **0**. That was the
initial TypeScript validation. After the Edit, the hook ran automatically and Claude Code reported it as a
blocking error (exit 2):
```
[validate-code] FAILED: TypeScript errors after editing .../web/src/search.ts
Command: npm exec -w web -- tsc --noEmit

src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
```

## Detected errors TS2322 and TS2339
- **TS2322** (line 20): the injected error. `foldAscii` returns `string`, which cannot be assigned to `number`.
- **TS2339** (line 25): a consequence of the first error. `url.includes(...)` is not valid on a `number`.
- The edit was **not** reverted by the hook: the broken line stayed in the file until it was restored.

## Application code restoration
The original line was restored with the Edit tool. No hook error was reported after the restoration. The
successful automatic validation **did not show an explicit message** in the conversation, because stdout on exit 0
only appears in transcript mode. So the final result was confirmed with a separate, independent TypeScript
validation, which exited with **0**. No application code changes remain. No unit, integration or E2E tests were
run as part of this exercise.

## Lessons learned and limitations
- PostToolUse is a feedback loop, not a gate. To block changes before they are written, use PreToolUse.
- Exit 2 is the only code whose stderr reaches Claude. Exit 1 only warns the user.
- On success the hook is silent. Absence of an error is a signal, but an explicit confirmation needs a separate run.
- A full `tsc` run on every in-scope edit adds a few seconds and also reports errors in files that were not edited.
- Scope is decided by path only. A `.ts` file outside `web/src` (for example `web/vite.config.ts`) is not checked.
