// MCP tool implementations: gh_import_issues, gh_sync_card, gh_link_pr, gh_status.
// All host I/O is injected via the Config/Store/Http/Cards interfaces so that
// the pure building-block functions in github.ts and mapping.ts stay testable.

import {
  getSetting,
  readToken,
  httpRequest,
  storePut,
  storeGet,
  storeList,
  createCard,
  updateCard,
  listCards,
} from "./host";
import {
  MAPPINGS_COLLECTION,
  Mapping,
  MappingStore,
  getMapping,
  putMapping,
  findMappingByCard,
  mappingCount,
} from "./mapping";
import {
  GithubConfig,
  GithubIssue,
  listIssuesUrl,
  issueUrl,
  issueCommentsUrl,
  rateLimitUrl,
  authHeaders,
  cardDescription,
  cardTitle,
  completionComment,
  prLinkComment,
  syncComment,
} from "./github";
import { addPrLink, invalidatePrCache } from "./prs";

// ── config helpers ────────────────────────────────────────────────────────────

function loadConfig(): GithubConfig | { error: string } {
  const token = readToken();
  if ("error" in token) return { error: token.error };
  const repo = getSetting("repo");
  const apiBase = getSetting("github_api_base") ?? "https://api.github.com";
  if (!repo || !String(repo).includes("/")) return { error: "repo is not configured (expected owner/name)" };
  return { token: token.token, repo: String(repo), apiBase: String(apiBase) };
}

function hostStore(): MappingStore {
  return {
    put: (collection, key, value) => storePut(collection, key, value),
    get: (collection, key) => storeGet(collection, key),
    list: (collection) => storeList(collection),
  };
}

// ── GitHub HTTP helpers ───────────────────────────────────────────────────────

function ghGet(cfg: GithubConfig, url: string): any {
  const resp = httpRequest({ url, method: "GET", headers: authHeaders(cfg) });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`GitHub GET ${url} failed: HTTP ${resp.status}: ${resp.body.slice(0, 200)}`);
  }
  return JSON.parse(resp.body);
}

function ghPost(cfg: GithubConfig, url: string, body: unknown): any {
  const resp = httpRequest({
    url,
    method: "POST",
    headers: authHeaders(cfg),
    body: JSON.stringify(body),
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`GitHub POST ${url} failed: HTTP ${resp.status}: ${resp.body.slice(0, 200)}`);
  }
  return resp.body ? JSON.parse(resp.body) : null;
}

function ghPatch(cfg: GithubConfig, url: string, body: unknown): any {
  const resp = httpRequest({
    url,
    method: "PATCH",
    headers: authHeaders(cfg),
    body: JSON.stringify(body),
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`GitHub PATCH ${url} failed: HTTP ${resp.status}: ${resp.body.slice(0, 200)}`);
  }
  return resp.body ? JSON.parse(resp.body) : null;
}

// ── TERMINAL STEP DETECTION ───────────────────────────────────────────────────

const TERMINAL_STEPS = new Set(["done", "wont_do"]);

export function isTerminalStep(step: string): boolean {
  return TERMINAL_STEPS.has(step);
}

// ── gh_import_issues ──────────────────────────────────────────────────────────

export function importIssues(args: {
  state?: string;
  labels?: string;
}): unknown {
  const cfg = loadConfig();
  if ("error" in cfg) return { error: cfg.error };

  const projectId = getSetting("project_id");
  if (!projectId) return { error: "project_id is not configured" };

  const state = args.state ?? "open";
  const labels = args.labels ?? getSetting("label_filter") ?? "";
  const importStep = getSetting("import_step") ?? "backlog";

  let issues: GithubIssue[];
  try {
    const url = listIssuesUrl(cfg, state, String(labels));
    issues = ghGet(cfg, url) as GithubIssue[];
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  const store = hostStore();
  let imported = 0;
  let skipped = 0;
  const importedNumbers: number[] = [];

  for (const issue of issues) {
    // Skip pull requests (GitHub returns them in issues list)
    if ((issue as any).pull_request) { skipped++; continue; }

    const existing = getMapping(store, issue.number);
    if (existing) { skipped++; continue; }

    let card: any;
    try {
      card = createCard({
        project_id: String(projectId),
        title: cardTitle(issue),
        description: cardDescription(issue),
        step: String(importStep),
      });
    } catch (e) {
      return { error: `Failed to create card for issue #${issue.number}: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!card) {
      return { error: `peckboard_create_card returned null for issue #${issue.number}` };
    }

    const mapping: Mapping = {
      issue_number: issue.number,
      card_id: card.id,
      state: issue.state,
    };
    putMapping(store, mapping);
    imported++;
    importedNumbers.push(issue.number);
  }

  return { imported, skipped, issues: importedNumbers };
}

// ── gh_sync_card ──────────────────────────────────────────────────────────────

export function syncCard(args: { card_id: string }): unknown {
  const cfg = loadConfig();
  if ("error" in cfg) return { error: cfg.error };

  const store = hostStore();
  const mapping = findMappingByCard(store, args.card_id);
  if (!mapping) {
    return { error: `No GitHub issue mapping found for card ${args.card_id}` };
  }

  // Fetch latest issue from GitHub
  let issue: GithubIssue;
  try {
    issue = ghGet(cfg, issueUrl(cfg, mapping.issue_number)) as GithubIssue;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  // Find card to get its current step
  const allCards = listCards({});
  const card = allCards.find((c: any) => c.id === args.card_id);
  const step: string = card?.step ?? "unknown";

  // Pull GitHub title/body changes back to the card
  try {
    updateCard({
      card_id: args.card_id,
      title: cardTitle(issue),
      description: cardDescription(issue),
    });
  } catch (e) {
    // Non-fatal: log and continue
    console.error(`gh_sync_card: update_card failed: ${e}`);
  }

  // Post step comment on issue
  try {
    ghPost(cfg, issueCommentsUrl(cfg, mapping.issue_number), {
      body: syncComment(step),
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  // Close issue if card is in terminal step
  if (isTerminalStep(step) && issue.state === "open") {
    try {
      ghPatch(cfg, issueUrl(cfg, mapping.issue_number), { state: "closed" });
      putMapping(store, { ...mapping, state: "closed" });
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  return { ok: true, issue_number: mapping.issue_number, step };
}

// ── gh_link_pr ────────────────────────────────────────────────────────────────

export function linkPr(args: { card_id: string; pr_number: number; repo?: string }): unknown {
  const explicitRepo = typeof args.repo === "string" ? args.repo.trim() : "";
  if (explicitRepo && !/^[\w.-]+\/[\w.-]+$/.test(explicitRepo)) {
    return { error: "repo must be in owner/name format" };
  }
  if (!Number.isInteger(args.pr_number) || args.pr_number <= 0) {
    return { error: "pr_number must be a positive integer" };
  }

  const store = hostStore();
  const mapping = findMappingByCard(store, args.card_id);
  const configuredRepo = String(getSetting("repo") ?? "");
  const sameRepo = !explicitRepo || explicitRepo.toLowerCase() === configuredRepo.toLowerCase();

  // Cards without an issue mapping (or PRs in another repo) get a standalone
  // link — no issue to comment on. Feeds the dashboard PRs & CI widget.
  if (!mapping || !sameRepo) {
    const repo = explicitRepo || configuredRepo;
    if (!repo.includes("/")) {
      return { error: "repo is not configured — pass repo (owner/name)" };
    }
    addPrLink(store, args.card_id, repo, args.pr_number);
    invalidatePrCache(store);
    return { ok: true, repo, pr_number: args.pr_number, issue_number: null };
  }

  const cfg = loadConfig();
  if ("error" in cfg) return { error: cfg.error };

  // Record PR in mapping
  const prNumbers = [...(mapping.pr_numbers ?? [])];
  if (!prNumbers.includes(args.pr_number)) {
    prNumbers.push(args.pr_number);
  }
  putMapping(store, { ...mapping, pr_numbers: prNumbers });
  invalidatePrCache(store);

  // Post comment on issue
  try {
    ghPost(cfg, issueCommentsUrl(cfg, mapping.issue_number), {
      body: prLinkComment(args.pr_number, cfg.repo),
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  return { ok: true, issue_number: mapping.issue_number, pr_number: args.pr_number };
}

// ── gh_status ─────────────────────────────────────────────────────────────────

export function ghStatus(): unknown {
  const read = readToken();
  const token = "token" in read ? read.token : null;
  const tokenError =
    "error" in read && read.error !== "github_token is not configured" ? read.error : null;
  const repo = getSetting("repo");
  const projectId = getSetting("project_id");
  const apiBase = getSetting("github_api_base") ?? "https://api.github.com";

  const configured = Boolean(token && repo && projectId);
  const store = hostStore();
  const count = mappingCount(store);

  if (!configured) {
    return {
      configured: false,
      missing: [
        ...(token ? [] : ["github_token"]),
        ...(repo ? [] : ["repo"]),
        ...(projectId ? [] : ["project_id"]),
      ],
      ...(tokenError ? { token_error: tokenError } : {}),
      mapping_count: count,
    };
  }

  const cfg: GithubConfig = {
    token: String(token),
    repo: String(repo),
    apiBase: String(apiBase),
  };

  let rateLimit: any = null;
  try {
    const rl = ghGet(cfg, rateLimitUrl(cfg));
    rateLimit = {
      remaining: rl?.rate?.remaining ?? null,
      limit: rl?.rate?.limit ?? null,
      reset: rl?.rate?.reset ?? null,
    };
  } catch (_) {
    // non-fatal
  }

  return {
    configured: true,
    repo: String(repo),
    project_id: String(projectId),
    mapping_count: count,
    rate_limit: rateLimit,
  };
}
