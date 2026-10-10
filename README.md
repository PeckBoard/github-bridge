# github-bridge

Peckboard WASM plugin that syncs **GitHub issues** with kanban cards. An agent drives import and sync via MCP tools; a lifecycle hook auto-closes issues when a card reaches a terminal step.

**v1 limitation**: there is no polling. Inbound sync (issue changes → card) only happens when an agent calls `gh_sync_card`. Use a PeckBoard repeating task to invoke the tools on a schedule.

## MCP Tools

| Tool | What it does |
| --- | --- |
| `gh_status` | Settings sanity check, mapping count, GitHub rate-limit remaining |
| `gh_import_issues` | List open issues → create one card per unmapped issue |
| `gh_sync_card` | Push card state to the mapped issue (comment + close if terminal); pull title/body back to the card |
| `gh_link_pr` | Link a PR to a card (shown on the dashboard PRs & CI widget); comments on the mapped issue when there is one |

## Build

Requires [Node.js](https://nodejs.org) and the [extism-js](https://github.com/extism/js-pdk) compiler on `PATH`:

```bash
cd peck-plugins/github-bridge
./build.sh          # produces dist/plugin.wasm
npm test            # run TS unit tests (no Extism runtime needed)
```

## Install

Copy `dist/plugin.wasm` to your Peckboard data directory under `plugins/github-bridge.wasm`, then restart Peckboard. Approve the plugin in **Settings → Plugins**.

## Token Scopes

Create a **fine-grained personal access token** (or a classic token with the `repo` scope) at [github.com/settings/tokens](https://github.com/settings/tokens).

Required permissions for fine-grained tokens:
- **Issues**: Read and Write (list issues, post comments, close issues)
- **Pull Requests**: Read (optional — only needed if you use `gh_link_pr`)

For classic tokens, the `repo` scope covers all of the above.

## Configuration

Open **Settings → Plugins → github-bridge → Settings** and fill in:

| Setting | Description | Required |
| --- | --- | --- |
| **GitHub token** | Personal access token with issues read+write | ✓ |
| **Repository** | `owner/repo` format, e.g. `acme/my-app` | ✓ |
| **PeckBoard project ID** | ID of the project where imported cards are created | ✓ |
| **Label filter** | Only import issues with this label (comma-separated). Leave empty to import all. | |
| **Auto-close on done** | Close the GitHub issue when the card reaches a terminal step (default: on) | |
| **Import step** | Workflow step for newly-imported cards (default: `backlog`) | |
| **GitHub API base URL** | Override for GitHub Enterprise or tests (default: `https://api.github.com`) | |

## Usage

### Import open issues

```
gh_import_issues {}
```

Fetches all open issues from the configured repo and creates one card per unmapped issue. Already-mapped issues are skipped. Returns `{imported, skipped, issues}`.

### Sync a card

```
gh_sync_card { "card_id": "<uuid>" }
```

Pulls the latest issue title/body back to the card and posts a comment on the GitHub issue with the card's current step. Closes the issue if the card is in a terminal step (`done` or `wont_do`).

### Link a pull request

```
gh_link_pr { "card_id": "<uuid>", "pr_number": 42, "repo": "owner/name" }
```

Links the PR to the card. If the card has a mapped issue in the configured repo, the PR is recorded in the mapping and a comment referencing it is posted on the issue. Otherwise (no mapping, or `repo` names another repository) the link is stored without commenting. `repo` defaults to the configured repo.

## PRs & CI Dashboard Feed

PRs linked with `gh_link_pr` feed the Peckboard dashboard's **PRs & CI** widget (core 0.1.83+) through two authenticated routes:

- `GET /api/plugin-ui/github-bridge/prs` — `{configured, prs, error}`; each row carries the card (`card_id`, `card_title`, `project_id`), `repo`, `number`, `title`, `url`, `state` (`open`/`closed`/`merged`), `draft`, `author`, `updated_at`, `checks` (`state` + passed/failed/pending, from check runs and commit statuses) and `review` (`approved`/`changes_requested`/`review_required`/null). Newest first, max 50.
- `POST /api/plugin-ui/github-bridge/refresh` — forces a refetch, same shape.

The snapshot is cached in the plugin store for 60 seconds; merged/closed PRs are only refetched on a forced refresh. No token → `{configured: false, prs: []}`. A GitHub failure returns the last cached rows plus `error`. The token needs **Pull requests**, **Checks** and **Commit statuses** read access.

### Check status

```
gh_status {}
```

Reports whether the plugin is configured, how many issue↔card mappings exist, and the GitHub API rate-limit remaining for the configured token.

## Auto-close Hook

When a card reaches a terminal step (step name `done` or `wont_do`), the `card.step.after` hook fires and the plugin:

1. Checks whether the card has a mapped GitHub issue.
2. Posts a completion comment on the issue.
3. Closes the issue via `PATCH /repos/{owner}/{repo}/issues/{n}` with `{"state": "closed"}`.
4. Records `state: "closed"` in the mapping so subsequent terminal events are no-ops (idempotent).

Set **Auto-close on done** to off in settings to disable this behaviour.

## Scheduled Sync

Since v1 has no polling, set up a PeckBoard repeating task that runs a worker session calling the tools on a schedule, e.g.:

> Call gh_import_issues to import new issues, then gh_sync_card for each card in the project.

## Mapping Storage

Issue↔card mappings are stored in the plugin's private data store under collection `mappings`, keyed by issue number. Each entry:

```json
{
  "issue_number": 42,
  "card_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "state": "open",
  "pr_numbers": [101]
}
```

Deleting the plugin clears all stored mappings.
