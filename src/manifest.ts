// The plugin manifest JSON body — identity, hooks, settings schema, permissions,
// and the MCP tools the plugin contributes to the worker server.

const DESCRIPTION =
  "GitHub bridge: sync GitHub issues with PeckBoard kanban cards. " +
  "MCP tools (gh_import_issues, gh_sync_card, gh_link_pr, gh_status) let agents " +
  "drive import and sync; the card.step.after hook auto-closes issues when a " +
  "card reaches a terminal step. PRs linked to cards feed the dashboard PRs & CI " +
  "widget (live state, checks and review, cached 60s).";
const VERSION = "0.2.0";
const REPOSITORY = "https://github.com/PeckBoard/github-bridge";

export function manifestJson(): string {
  const manifest = {
    description: DESCRIPTION,
    version: VERSION,
    repository: REPOSITORY,

    hooks: ["mcp.tool.invoke", "card.step.after", "http.request.authed"],

    // A PRs & CI refresh makes up to 4 GitHub calls per open linked PR; the
    // extism 2s default would trap mid-refresh. Core clamps to its max.
    call_timeout_secs: 120,

    // The dashboard PRs & CI widget's feed.
    ui_routes: [
      "GET /api/plugin-ui/github-bridge/prs",
      "POST /api/plugin-ui/github-bridge/refresh",
    ],

    permissions: [
      "provide_mcp_tools",
      "http_request",
      "data_store",
      "cards_write",
      "user_authority", // serve the authenticated PRs & CI widget routes
    ],

    settings: [
      {
        key: "github_token",
        title: "GitHub token",
        type: "string",
        secret: true,
        description:
          "GitHub personal access token or fine-grained token with repo/issues read+write scope.",
        placeholder: "ghp_…",
      },
      {
        key: "repo",
        title: "Repository",
        type: "string",
        description: "GitHub repository in owner/name format, e.g. acme/my-app.",
        placeholder: "owner/repo",
      },
      {
        key: "project_id",
        title: "PeckBoard project ID",
        type: "string",
        description: "ID of the PeckBoard project where imported cards are created.",
        placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
      },
      {
        key: "label_filter",
        title: "Label filter",
        type: "string",
        description:
          "Optional: only import issues that have this label (comma-separated for multiple). " +
          "Leave empty to import all open issues.",
        placeholder: "peckboard",
      },
      {
        key: "auto_close_on_done",
        title: "Auto-close on done",
        type: "boolean",
        default: true,
        description:
          "When enabled, closing a mapped card (terminal step) automatically closes " +
          "the linked GitHub issue and posts a completion comment.",
      },
      {
        key: "import_step",
        title: "Import step",
        type: "string",
        default: "backlog",
        description:
          "Workflow step to assign newly-imported cards. Defaults to 'backlog'.",
        placeholder: "backlog",
      },
      {
        key: "github_api_base",
        title: "GitHub API base URL",
        type: "url",
        default: "https://api.github.com",
        description:
          "Base URL for the GitHub REST API. Override for GitHub Enterprise or tests.",
        placeholder: "https://api.github.com",
      },
    ],

    mcp_tools: [
      {
        name: "gh_import_issues",
        description:
          "List open GitHub issues for the configured repository and create one PeckBoard card " +
          "per unmapped issue. Each card title is '#<number> <issue title>'; the description " +
          "includes the issue body and a link. Already-mapped issues are skipped. " +
          "Returns a summary: how many were imported vs skipped.",
        input_schema: {
          type: "object",
          properties: {
            state: {
              type: "string",
              enum: ["open", "closed", "all"],
              description: "Issue state filter. Defaults to 'open'.",
            },
            labels: {
              type: "string",
              description:
                "Comma-separated label names to filter by. Overrides the label_filter setting.",
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: "gh_sync_card",
        description:
          "Sync a PeckBoard card with its mapped GitHub issue: post a comment on the issue " +
          "with the card's current step, and close the issue if the card is in a terminal step. " +
          "Also pulls the issue's latest title and body back to the card via peckboard_update_card. " +
          "Requires the card to have a mapping (import it first with gh_import_issues, or link it manually).",
        input_schema: {
          type: "object",
          properties: {
            card_id: {
              type: "string",
              description: "PeckBoard card ID to sync.",
            },
          },
          required: ["card_id"],
          additionalProperties: false,
        },
      },
      {
        name: "gh_link_pr",
        description:
          "Link a pull request to a PeckBoard card so it shows on the dashboard PRs & CI widget. " +
          "If the card has a mapped GitHub issue in the configured repo, the PR is recorded in the " +
          "mapping and a comment referencing it is posted on the issue; otherwise (or when `repo` " +
          "names another repository) the link is stored without commenting.",
        input_schema: {
          type: "object",
          properties: {
            card_id: {
              type: "string",
              description: "PeckBoard card ID to link the PR to.",
            },
            pr_number: {
              type: "number",
              description: "GitHub pull request number to link.",
            },
            repo: {
              type: "string",
              description:
                "Repository of the PR in owner/name format. Defaults to the configured repo.",
            },
          },
          required: ["card_id", "pr_number"],
          additionalProperties: false,
        },
      },
      {
        name: "gh_status",
        description:
          "Report the plugin's configuration status: whether token/repo/project_id are set, " +
          "how many issue↔card mappings exist, and the GitHub API rate-limit remaining for " +
          "the configured token.",
        input_schema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      },
    ],
  };
  return JSON.stringify(manifest);
}
