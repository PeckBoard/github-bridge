import { describe, it, expect } from "vitest";
import { MappingStore, putMapping } from "../src/mapping";
import {
  PrDeps,
  addPrLink,
  getPrs,
  invalidatePrCache,
  linkedPrs,
  summarizeChecks,
  summarizeReview,
  CACHE_TTL_MS,
} from "../src/prs";
import { serveAuthed } from "../src/http";

function makeStore(): MappingStore {
  const data = new Map<string, unknown>();
  return {
    put: (c, k, v) => void data.set(`${c}:${k}`, JSON.parse(JSON.stringify(v))),
    get: (c, k) => data.get(`${c}:${k}`) ?? null,
    list: (c) =>
      [...data].filter(([k]) => k.startsWith(`${c}:`)).map(([k, value]) => ({ key: k.slice(c.length + 1), value })),
  };
}

// Fake GitHub: PR #n in acme/app is open with one passing + one failing check
// run and an approval; #2 is merged.
function fakeGithub(calls: string[], fail = false) {
  return (req: { url: string }) => {
    calls.push(req.url);
    if (fail) return { status: 502, body: JSON.stringify({ message: "Bad Gateway" }) };
    const path = req.url.replace("https://api.github.com", "");
    let m = path.match(/^\/repos\/acme\/app\/pulls\/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      return {
        status: 200,
        body: JSON.stringify({
          number: n,
          title: `PR ${n}`,
          html_url: `https://github.com/acme/app/pull/${n}`,
          state: n === 2 ? "closed" : "open",
          merged_at: n === 2 ? "2026-10-01T00:00:00Z" : null,
          draft: false,
          user: { login: "octo" },
          updated_at: `2026-10-0${n}T00:00:00Z`,
          head: { sha: `sha${n}` },
          requested_reviewers: [],
        }),
      };
    }
    if (/check-runs/.test(path)) {
      return {
        status: 200,
        body: JSON.stringify({
          check_runs: [
            { status: "completed", conclusion: "success" },
            { status: "completed", conclusion: "failure" },
          ],
        }),
      };
    }
    if (/\/status$/.test(path)) return { status: 200, body: JSON.stringify({ statuses: [] }) };
    if (/\/reviews/.test(path)) {
      return { status: 200, body: JSON.stringify([{ user: { login: "rev" }, state: "APPROVED" }]) };
    }
    return { status: 404, body: "{}" };
  };
}

function deps(store: MappingStore, opts: { token?: boolean; now?: number; calls?: string[]; fail?: boolean } = {}): PrDeps {
  const calls = opts.calls ?? [];
  return {
    store,
    config: () =>
      opts.token === false ? null : { token: "t", repo: "acme/app", apiBase: "https://api.github.com" },
    http: fakeGithub(calls, opts.fail),
    cards: () => new Map([["c1", { title: "Card one", project_id: "p1" }]]),
    now: () => opts.now ?? 1_000_000,
  };
}

describe("summaries", () => {
  it("tallies checks and statuses", () => {
    expect(summarizeChecks([], [])).toEqual({ state: "none", passed: 0, failed: 0, pending: 0 });
    expect(summarizeChecks([{ status: "in_progress" }], [{ state: "success" }]).state).toBe("pending");
    expect(summarizeChecks([{ status: "completed", conclusion: "timed_out" }], []).state).toBe("failure");
  });

  it("uses each reviewer's latest decision", () => {
    expect(
      summarizeReview(
        [
          { user: { login: "a" }, state: "CHANGES_REQUESTED" },
          { user: { login: "a" }, state: "APPROVED" },
        ],
        0,
      ),
    ).toBe("approved");
    expect(summarizeReview([], 1)).toBe("review_required");
    expect(summarizeReview([], 0)).toBeNull();
  });
});

describe("linkedPrs", () => {
  it("merges issue-mapping PRs and standalone links, deduped", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 5, card_id: "c1", state: "open", pr_numbers: [1] });
    addPrLink(store, "c2", "acme/app", 1);
    addPrLink(store, "c2", "other/repo", 9);
    expect(linkedPrs(store, "acme/app")).toEqual([
      { card_id: "c1", repo: "acme/app", number: 1 },
      { card_id: "c2", repo: "other/repo", number: 9 },
    ]);
  });
});

describe("getPrs", () => {
  it("reports configured:false without a token", () => {
    expect(getPrs(deps(makeStore(), { token: false }), false)).toEqual({ configured: false, prs: [], error: null });
  });

  it("builds rows newest first and caches for the TTL", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 5, card_id: "c1", state: "open", pr_numbers: [1, 2] });
    const calls: string[] = [];
    const res = getPrs(deps(store, { calls }), false);
    expect(res.configured).toBe(true);
    expect(res.error).toBeNull();
    expect(res.prs.map((p) => p.number)).toEqual([2, 1]);
    const open = res.prs[1];
    expect(open).toMatchObject({
      card_id: "c1",
      card_title: "Card one",
      project_id: "p1",
      repo: "acme/app",
      state: "open",
      author: "octo",
      checks: { state: "failure", passed: 1, failed: 1, pending: 0 },
      review: "approved",
    });
    expect(res.prs[0].state).toBe("merged");

    const n = calls.length;
    getPrs(deps(store, { calls, now: 1_000_000 + CACHE_TTL_MS - 1 }), false);
    expect(calls.length).toBe(n); // served from cache

    // After the TTL only the open PR is refetched; the merged one is reused.
    getPrs(deps(store, { calls, now: 1_000_000 + CACHE_TTL_MS }), false);
    expect(calls.slice(n).every((u) => !u.includes("/pulls/2"))).toBe(true);
    expect(calls.length).toBeGreaterThan(n);

    // A forced refresh refetches everything, even inside the TTL.
    const m = calls.length;
    getPrs(deps(store, { calls, now: 1_000_000 + CACHE_TTL_MS }), true);
    expect(calls.slice(m).some((u) => u.includes("/pulls/2"))).toBe(true);
  });

  it("keeps last cached rows and reports the error when GitHub fails", () => {
    const store = makeStore();
    addPrLink(store, "c1", "acme/app", 1);
    getPrs(deps(store), false);
    invalidatePrCache(store);
    const res = getPrs(deps(store, { fail: true }), false);
    expect(res.prs.map((p) => p.number)).toEqual([1]);
    expect(res.error).toMatch(/HTTP 502 Bad Gateway/);
  });
});

describe("serveAuthed", () => {
  it("routes GET /prs and POST /refresh, 404s the rest", () => {
    const store = makeStore();
    const d = () => deps(store, { token: false });
    const get = JSON.parse(serveAuthed({ method: "GET", path: "/api/plugin-ui/github-bridge/prs" }, d));
    expect(get.payload.status).toBe(200);
    expect(JSON.parse(get.payload.body)).toEqual({ configured: false, prs: [], error: null });
    const post = JSON.parse(serveAuthed({ method: "POST", path: "/api/plugin-ui/github-bridge/refresh" }, d));
    expect(post.payload.status).toBe(200);
    const miss = JSON.parse(serveAuthed({ method: "GET", path: "/api/plugin-ui/github-bridge/nope" }, d));
    expect(miss.payload.status).toBe(404);
  });
});
