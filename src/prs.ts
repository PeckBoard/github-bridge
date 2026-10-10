// PR & CI feed for the dashboard widget: `GET /api/plugin-ui/github-bridge/prs`
// and `POST …/refresh`. Collects the PRs linked to cards (gh_link_pr), fetches
// live state / checks / review from the GitHub REST API, and caches the
// snapshot in the plugin store for CACHE_TTL_MS so widget polls don't hammer
// GitHub. All I/O is injected (PrDeps) so the logic runs under vitest.

import { GithubConfig, apiUrl, authHeaders } from "./github";
import { Mapping, MappingStore, allMappings } from "./mapping";

export const PR_LINKS_COLLECTION = "pr_links";
export const CACHE_COLLECTION = "pr_cache";
export const CACHE_KEY = "snapshot";
export const CACHE_TTL_MS = 60_000;
export const MAX_PRS = 50;

/// A PR linked to a card without an issue mapping (gh_link_pr on an unmapped
/// card, or a PR in another repo). Keyed by `<card_id>|<repo lowercased>`.
export interface PrLink {
  card_id: string;
  repo: string;
  pr_numbers: number[];
}

export interface PrChecks {
  state: "success" | "failure" | "pending" | "none";
  passed: number;
  failed: number;
  pending: number;
}

export type PrReview = "approved" | "changes_requested" | "review_required" | null;

export interface PrRow {
  card_id: string | null;
  card_title: string | null;
  project_id: string | null;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  author: string;
  updated_at: string;
  checks: PrChecks;
  review: PrReview;
}

export interface PrsResponse {
  configured: boolean;
  prs: PrRow[];
  error: string | null;
}

interface Snapshot {
  fetched_at: number;
  prs: PrRow[];
  error: string | null;
}

export interface CardInfo {
  title: string | null;
  project_id: string | null;
}

export interface PrDeps {
  store: MappingStore;
  /// The configured token / API base, or null when no token is set.
  config(): (GithubConfig & { repo: string }) | null;
  http(req: { url: string; method: string; headers: Record<string, string> }): {
    status: number;
    body: string;
  };
  /// Card id → title + project. Called once per refresh.
  cards(): Map<string, CardInfo>;
  now(): number;
}

// ── links ─────────────────────────────────────────────────────────────────────

export interface LinkedPr {
  card_id: string;
  repo: string;
  number: number;
}

/// Every (card, repo, PR) link: issue mappings' `pr_numbers` (repo from the
/// mapping, else the configured repo) plus the standalone `pr_links`. Deduped
/// on repo#number — the first card wins.
export function linkedPrs(store: MappingStore, defaultRepo: string): LinkedPr[] {
  const out: LinkedPr[] = [];
  const seen = new Set<string>();
  const add = (card_id: string, repo: string, number: number) => {
    if (!repo || !Number.isInteger(number)) return;
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ card_id, repo, number });
  };
  for (const m of allMappings(store) as Array<Mapping & { repo?: string }>) {
    for (const n of m.pr_numbers ?? []) add(m.card_id, m.repo || defaultRepo, n);
  }
  for (const item of store.list(PR_LINKS_COLLECTION)) {
    const l = item.value as PrLink;
    if (!l || typeof l !== "object") continue;
    for (const n of l.pr_numbers ?? []) add(l.card_id, l.repo || defaultRepo, n);
  }
  return out;
}

/// Record a PR link for a card that has no issue mapping.
export function addPrLink(store: MappingStore, cardId: string, repo: string, prNumber: number): PrLink {
  const key = `${cardId}|${repo.toLowerCase()}`;
  const existing = store.get(PR_LINKS_COLLECTION, key) as PrLink | null;
  const link: PrLink = existing && typeof existing === "object"
    ? { ...existing, pr_numbers: [...(existing.pr_numbers ?? [])] }
    : { card_id: cardId, repo, pr_numbers: [] };
  if (!link.pr_numbers.includes(prNumber)) link.pr_numbers.push(prNumber);
  store.put(PR_LINKS_COLLECTION, key, link);
  return link;
}

// ── GitHub → row mapping (pure) ───────────────────────────────────────────────

export function prState(pr: any): PrRow["state"] {
  if (pr?.merged_at || pr?.merged === true) return "merged";
  return pr?.state === "closed" ? "closed" : "open";
}

/// Tally check runs (`/commits/{sha}/check-runs`) and legacy commit statuses
/// (`/commits/{sha}/status`) into one pill.
export function summarizeChecks(checkRuns: any[], statuses: any[]): PrChecks {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const r of checkRuns) {
    if (r?.status !== "completed") pending++;
    else if (["success", "neutral", "skipped"].includes(r?.conclusion)) passed++;
    else failed++;
  }
  for (const s of statuses) {
    if (s?.state === "success") passed++;
    else if (s?.state === "pending") pending++;
    else failed++;
  }
  const state: PrChecks["state"] =
    failed > 0 ? "failure" : pending > 0 ? "pending" : passed > 0 ? "success" : "none";
  return { state, passed, failed, pending };
}

/// Latest review per reviewer decides: any CHANGES_REQUESTED wins, then any
/// APPROVED; otherwise pending requested reviewers mean review_required.
export function summarizeReview(reviews: any[], requestedReviewers: number): PrReview {
  const latest = new Map<string, string>();
  for (const r of reviews) {
    const who = r?.user?.login;
    const st = r?.state;
    if (!who || st === "COMMENTED" || st === "PENDING") continue;
    latest.set(who, st);
  }
  const states = [...latest.values()];
  if (states.includes("CHANGES_REQUESTED")) return "changes_requested";
  if (states.includes("APPROVED")) return "approved";
  return requestedReviewers > 0 ? "review_required" : null;
}

// ── fetching ──────────────────────────────────────────────────────────────────

function ghGet(deps: PrDeps, cfg: GithubConfig, path: string): any {
  const url = apiUrl(cfg, path);
  const resp = deps.http({ url, method: "GET", headers: authHeaders(cfg) });
  if (resp.status < 200 || resp.status >= 300) {
    let msg = "";
    try {
      msg = JSON.parse(resp.body)?.message ?? "";
    } catch (_) {
      msg = resp.body.slice(0, 120);
    }
    throw new Error(`GitHub GET ${path}: HTTP ${resp.status}${msg ? ` ${msg}` : ""}`);
  }
  return JSON.parse(resp.body);
}

export function fetchPr(deps: PrDeps, cfg: GithubConfig, link: LinkedPr, card: CardInfo | undefined): PrRow {
  const base = `/repos/${link.repo}`;
  const pr = ghGet(deps, cfg, `${base}/pulls/${link.number}`);
  const sha: string = pr?.head?.sha ?? "";
  let checks: PrChecks = { state: "none", passed: 0, failed: 0, pending: 0 };
  if (sha) {
    const runs = ghGet(deps, cfg, `${base}/commits/${sha}/check-runs?per_page=100`);
    const combined = ghGet(deps, cfg, `${base}/commits/${sha}/status`);
    checks = summarizeChecks(runs?.check_runs ?? [], combined?.statuses ?? []);
  }
  const reviews = ghGet(deps, cfg, `${base}/pulls/${link.number}/reviews?per_page=100`);
  const requested = (pr?.requested_reviewers?.length ?? 0) + (pr?.requested_teams?.length ?? 0);
  return {
    card_id: link.card_id || null,
    card_title: card?.title ?? null,
    project_id: card?.project_id ?? null,
    repo: link.repo,
    number: link.number,
    title: String(pr?.title ?? ""),
    url: String(pr?.html_url ?? `https://github.com/${link.repo}/pull/${link.number}`),
    state: prState(pr),
    draft: pr?.draft === true,
    author: String(pr?.user?.login ?? ""),
    updated_at: String(pr?.updated_at ?? ""),
    checks,
    review: Array.isArray(reviews) ? summarizeReview(reviews, requested) : null,
  };
}

function readSnapshot(store: MappingStore): Snapshot | null {
  const v = store.get(CACHE_COLLECTION, CACHE_KEY);
  return v && typeof v === "object" && Array.isArray(v.prs) ? (v as Snapshot) : null;
}

/// Make the next GET refetch (a link changed). Keeps the cached rows so
/// merged/closed PRs are still reused.
export function invalidatePrCache(store: MappingStore): void {
  const snap = readSnapshot(store);
  if (snap) store.put(CACHE_COLLECTION, CACHE_KEY, { ...snap, fetched_at: 0 });
}

function rowKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

/// Build the widget response. Serves the cached snapshot while it is younger
/// than CACHE_TTL_MS (unless `force`); otherwise refetches. Merged/closed PRs
/// already in the cache are reused on a non-forced refresh — they rarely
/// change and refetching them would dominate the GitHub call budget. A failed
/// PR fetch keeps its last cached row and surfaces the error.
export function getPrs(deps: PrDeps, force: boolean): PrsResponse {
  const cfg = deps.config();
  if (!cfg) return { configured: false, prs: [], error: null };

  const cached = readSnapshot(deps.store);
  const now = deps.now();
  if (!force && cached && now - cached.fetched_at < CACHE_TTL_MS) {
    return { configured: true, prs: cached.prs, error: cached.error };
  }

  const prev = new Map<string, PrRow>();
  for (const r of cached?.prs ?? []) prev.set(rowKey(r.repo, r.number), r);

  let cards = new Map<string, CardInfo>();
  try {
    cards = deps.cards();
  } catch (_) {
    // Card lookup is cosmetic (title / project scope); rows still render.
  }

  const rows: PrRow[] = [];
  let error: string | null = null;
  for (const link of linkedPrs(deps.store, cfg.repo)) {
    const old = prev.get(rowKey(link.repo, link.number));
    const card = cards.get(link.card_id);
    if (!force && old && old.state !== "open") {
      rows.push({
        ...old,
        card_id: link.card_id || null,
        card_title: card?.title ?? old.card_title,
        project_id: card?.project_id ?? old.project_id,
      });
      continue;
    }
    try {
      rows.push(fetchPr(deps, cfg, link, card));
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
      if (old) rows.push(old);
    }
  }

  rows.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  const prs = rows.slice(0, MAX_PRS);
  deps.store.put(CACHE_COLLECTION, CACHE_KEY, { fetched_at: now, prs, error } satisfies Snapshot);
  return { configured: true, prs, error };
}
