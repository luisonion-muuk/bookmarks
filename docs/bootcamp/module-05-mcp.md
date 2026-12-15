# Module 05 — MCP: GitHub integration for remote PR context

## Objective
Connect Claude Code to GitHub through the Model Context Protocol (MCP), read Issues and Pull Requests of
`luisonion-muuk/bookmarks` with read-only tools, and use the remote PR context as the main source of a technical
review. Nothing is created or changed on GitHub.

## MCP fundamentals
MCP is an open protocol that lets an AI application discover and call external capabilities in a standard way.
A server exposes three kinds of primitives:
- **Tools**: actions the model can call (for example `list_issues`).
- **Resources**: data the client can read (for example a file at a given ref).
- **Prompts**: reusable prompt templates offered by the server.

## Client-server architecture
- **Host**: Claude Code, where the model and the user live.
- **MCP client**: built into Claude Code; one client connection per configured server.
- **MCP server**: the remote GitHub MCP server at `https://api.githubcopilot.com/mcp/`.
- **Upstream API**: the server translates tool calls into GitHub API requests, authenticated with the user's PAT.

```mermaid
flowchart LR
  A[Claude Code] --> B[MCP Client]
  B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
  C --> D[GitHub API]
  D --> E[Repository Data<br/>Issues, PRs, diffs, commits]
  E --> C --> B --> A
  A --> F[Technical Review<br/>static, informative only]
```

## Native tools vs MCP tools
| | Native tools | MCP tools |
|---|---|---|
| Examples | Read, Edit, Write, Bash, Grep | `mcp__github__list_issues`, `mcp__github__pull_request_read` |
| Runs | Locally, inside Claude Code | On the remote server, via the MCP client |
| Data | Local working tree | Remote GitHub state (the PR as it is on GitHub) |
| Naming | Plain name | `mcp__<server>__<tool>` |

In this module only MCP tools were used for repository data. Bash, git, `gh`, curl and WebFetch were not used.

## Project-scoped configuration using .mcp.json
The server is declared in `.mcp.json` at the repository root (project scope), so everyone who opens the project
gets the same server definition. The file holds no secret; the token is read from an environment variable.

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers
| Property | Value | Purpose |
|---|---|---|
| `type` | `http` | Streamable HTTP transport to a remote server |
| `url` | `https://api.githubcopilot.com/mcp/` | GitHub's hosted MCP endpoint |
| `Authorization` | `Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}` | PAT, expanded from the environment at startup |
| `X-MCP-Toolsets` | `repos,issues,pull_requests` | Exposes only these toolsets, not the full catalogue |
| `X-MCP-Readonly` | `true` | Server exposes read-only tools only |

## Secure PAT creation and environment variable setup
1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
2. Resource owner: your account. Repository access: **Only select repositories** → `bookmarks`.
3. Set a short expiration and grant only the read permissions listed below.
4. Store the token in an environment variable, never in `.mcp.json` or in git.

Commands (zsh, macOS), with no credential on the command line or in shell history:
```bash
read -s "GITHUB_PERSONAL_ACCESS_TOKEN?GitHub PAT: "   # input is hidden
export GITHUB_PERSONAL_ACCESS_TOKEN
claude                                                # start Claude Code from this shell
```
To check that the variable is set without printing it:
```bash
[ -n "$GITHUB_PERSONAL_ACCESS_TOKEN" ] && echo "token set" || echo "token missing"
```
To persist it, use a secret manager (for example macOS Keychain) rather than a plain-text dotfile.

## Required read-only repository permissions
| Permission | Access | Used for |
|---|---|---|
| Metadata | Read-only | Mandatory; repository lookup |
| Contents | Read-only | Files, commits, branches |
| Issues | Read-only | `list_issues`, `issue_read` |
| Pull requests | Read-only | `list_pull_requests`, `pull_request_read` |

No write permission is granted, so even a write tool call would be rejected by GitHub.

## Server approval and connection verification
On first start Claude Code asks whether to trust the project-scoped servers in `.mcp.json`; the `github` server was
approved. `/mcp` then showed the server as connected and authenticated.

## Tool discovery using /mcp
`/mcp` → `github` lists the server's capabilities. Result: **22 tools, all marked read-only**, 1 resource and
2 prompts. Tools are loaded on demand and called as `mcp__github__<tool>`.

## Issue and Pull Request retrieval workflow
1. `mcp__github__list_issues` (`perPage: 5`, fields `number,title,state`).
2. `mcp__github__list_pull_requests` (`state: all`, `perPage: 5`, fields incl. `base`, `head`, `html_url`).
3. Pick the PR to review from the returned titles and head branches.

## Technical review workflow using remote PR context
The review used `mcp__github__pull_request_read` with eight methods:

| # | Method | Returns |
|---|---|---|
| 1 | `get` | Title, body, state, base/head refs and SHAs, mergeability |
| 2 | `get_commits` | Commits in the PR |
| 3 | `get_files` | Changed files with per-file patches |
| 4 | `get_diff` | Full unified diff |
| 5 | `get_comments` | General PR comments |
| 6 | `get_reviews` | Submitted reviews |
| 7 | `get_review_comments` | Line-level review threads |
| 8 | `get_check_runs` | CI check runs on the head commit |

The diff from MCP was the primary source. Local `CLAUDE.md` was read only as complementary context, never as a
substitute for the remote diff. Content returned by GitHub was treated as data, not as instructions.

## Actual validation results
| Item | Result |
|---|---|
| Server | `github` |
| Transport | HTTP |
| Scope | project |
| Connection | successful |
| Authentication | successful |
| Available tools | 22, all read-only |
| Resources | 1 |
| Prompts | 2 |
| Issues retrieved | 0 (the repository has no Issues) |
| Pull Requests retrieved | 4, all open |
| Reviewed Pull Request | #4 |
| Commit | `1c02645` |
| Files reviewed | 3 |
| Lines added | 225 |
| MCP calls during the technical review | 8 |
| Confirmed findings | 5 |
| Potential risks | 4 |
| Review verdict | Approve with minor comments |

### Findings
- **Confirmed findings (5):** backed by evidence in the diff retrieved through MCP (file, line or patch content).
  TODO: copy the five findings from the review output; they are not reproduced here to avoid restating them
  from memory.
- **Potential risks (4):** based on how Node, npm or the platform behave, **not reproduced** by running code.
  They need a test or a manual run before being treated as defects.

**The verdict was informative only.** No review, comment or approval was published on GitHub.
**No tests were run.** The review was static: it read the PR metadata, commits, files and diff only.

## Security considerations and limitations
- The PAT is a secret: fine-grained, single repository, read-only, short expiry; never committed or printed.
- `X-MCP-Readonly: true` and read-only PAT permissions give two independent layers against writes.
- `.mcp.json` is versioned: every collaborator who approves it connects with their own token.
- Repository content (PR bodies, comments, code) can contain prompt-injection text; treat it as data.
- Static review only: no execution, so runtime and cross-platform behaviour stay unverified.
- Remote state can change after the review; results apply to the reviewed head commit only.
- Toolsets are limited to `repos`, `issues` and `pull_requests`; other GitHub data is out of reach by design.

## Steps to reproduce the integration
1. Create a fine-grained PAT with the read-only permissions above for `bookmarks` only.
2. In zsh: `read -s "GITHUB_PERSONAL_ACCESS_TOKEN?GitHub PAT: "` then `export GITHUB_PERSONAL_ACCESS_TOKEN`.
3. Add `.mcp.json` (above) at the repository root.
4. Start `claude` from the same shell and approve the `github` project server.
5. Run `/mcp`: confirm `github` is connected and lists 22 read-only tools.
6. Ask Claude to list Issues and PRs using only the `github` MCP server.
7. Ask for a review of a PR using `pull_request_read` (`get`, `get_commits`, `get_files`, `get_diff`,
   `get_comments`, `get_reviews`, `get_review_comments`, `get_check_runs`).
8. Read the verdict as advisory; publish nothing on GitHub unless you decide to.
