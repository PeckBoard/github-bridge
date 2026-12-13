// The real dispatch (`handle`) over fake host functions
// (`setHostFunctionsForTesting`): the four MCP tools, the card.step.after
// hook, the authed PRs feed, and the errors a narrower grant produces.

import { beforeEach, describe, expect, it } from "vitest";
import { setHostFunctionsForTesting } from "peckboard-plugin-sdk";
import { handle } from "../src/index";

type Req = { url: string; method: string; headers: Record<string, string>; body?: string };

let settings: Record<string, unknown>;
let store: Map<string, Map<string, unknown>>;
let requests: Req[];
let cards: any[];
let responses: (req: Req) => { status: number; body: string };
let denied: Set<string>;

function col(name: string): Map<string, unknown> {
  let c = store.get(name);
  if (!c) {
    c = new Map();
    store.set(name, c);
  }
  return c;
}

function install(): void {
  const guard = (name: string, fn: (input: any) => unknown) => (raw: string) => {
    if (denied.has(name)) throw `denied: capability for '${name}' is not granted`;
    return JSON.stringify(fn(JSON.parse(raw)));
  };
  setHostFunctionsForTesting({
    get_plugin_setting: guard("get_plugin_setting", ({ key }) => {
      if (key === "github_token" && denied.has("secret:github_token")) {
        throw "denied: secret 'github_token' is not granted";
      }
      return { value: settings[key] ?? null };
    }),
    http_request: guard("http_request", (req: Req) => {
      requests.push({ ...req, method: req.method ?? "GET" });
      return { ...responses(req), headers: {}, truncated: false, final_url: req.url };
    }),
    store_put: guard("store_put", ({ collection, key, data }) => {
      col(collection).set(key, data);
      return { ok: true };
    }),
    store_get: guard("store_get", ({ collection, key }) => ({ value: col(collection).get(key) ?? null })),
    store_list: guard("store_list", ({ collection }) => ({
      items: [...col(collection)].map(([key, value]) => ({ key, value })),
    })),
    create_card: guard("create_card", (input) => {
      const card = { id: `card-${cards.length + 1}`, ...input };
      cards.push(card);
      return { card };
    }),
    update_card: guard("update_card", (input) => {
      const card = cards.find((c) => c.id === input.card_id);
      Object.assign(card, input);
      return { card };
    }),
    list_cards: guard("list_cards", () => ({ cards })),
    log: () => "",
  });
}

function tool(name: string, args: unknown = {}): any {
  const v = JSON.parse(handle("mcp.tool.invoke", JSON.stringify({ tool: name, arguments: args })));
  expect(v.verdict).toBe("allow");
  return v.payload;
}

const ISSUE = {
  number: 7,
  title: "Broken build",
  body: "It fails",
  state: "open",
  html_url: "https://github.com/acme/app/issues/7",
};

beforeEach(() => {
  settings = {
    github_token: "ghp_test",
    repo: "acme/app",
    project_id: "proj-1",
    github_api_base: "https://ghe.example.com/api/v3",
  };
  store = new Map();
  requests = [];
  cards = [];
  denied = new Set();
  responses = (req) => {
    if (req.url.includes("/issues?")) {
      return { status: 200, body: JSON.stringify([ISSUE, { ...ISSUE, number: 8, pull_request: {} }]) };
    }
    if (req.url.endsWith("/issues/7") && req.method === "GET") {
      return { status: 200, body: JSON.stringify(ISSUE) };
    }
    if (req.url.endsWith("/rate_limit")) {
      return { status: 200, body: JSON.stringify({ rate: { remaining: 4999, limit: 5000, reset: 1 } }) };
    }
    return { status: 201, body: "{}" };
  };
  install();
});

describe("mcp.tool.invoke", () => {
  it("gh_status reports configuration and the rate limit", () => {
    const out = tool("gh_status");
    expect(out).toMatchObject({ configured: true, repo: "acme/app", mapping_count: 0, rate_limit: { remaining: 4999 } });
    expect(requests[0].url).toBe("https://ghe.example.com/api/v3/rate_limit");
    expect(requests[0].headers.Authorization).toBe("Bearer ghp_test");
  });

  it("gh_import_issues creates one card per issue and skips PRs and mapped issues", () => {
    expect(tool("gh_import_issues")).toEqual({ imported: 1, skipped: 1, issues: [7] });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ project_id: "proj-1", title: "#7 Broken build", step: "backlog" });
    expect(col("mappings").get("7")).toEqual({ issue_number: 7, card_id: "card-1", state: "open" });
    // Second run: issue 7 is mapped now.
    expect(tool("gh_import_issues")).toEqual({ imported: 0, skipped: 2, issues: [] });
  });

  it("gh_sync_card comments and closes the issue of a done card", () => {
    tool("gh_import_issues");
    cards[0].step = "done";
    requests = [];
    expect(tool("gh_sync_card", { card_id: "card-1" })).toEqual({ ok: true, issue_number: 7, step: "done" });
    const methods = requests.map((r) => `${r.method} ${r.url.replace("https://ghe.example.com/api/v3", "")}`);
    expect(methods).toEqual(["GET /repos/acme/app/issues/7", "POST /repos/acme/app/issues/7/comments", "PATCH /repos/acme/app/issues/7"]);
    expect((col("mappings").get("7") as any).state).toBe("closed");
  });

  it("gh_link_pr stores a standalone link for an unmapped card", () => {
    expect(tool("gh_link_pr", { card_id: "c9", pr_number: 12 })).toEqual({
      ok: true,
      repo: "acme/app",
      pr_number: 12,
      issue_number: null,
    });
    expect(requests).toHaveLength(0);
  });

  it("an ungranted github_token secret is reported, not thrown", () => {
    denied.add("secret:github_token");
    const out = tool("gh_import_issues");
    expect(out.error).toMatch(/github_token cannot be read \(denied: secret 'github_token' is not granted\)/);
    expect(requests).toHaveLength(0);
    const status = tool("gh_status");
    expect(status).toMatchObject({ configured: false, missing: ["github_token"] });
    expect(status.token_error).toMatch(/denied/);
  });

  it("a denied HTTP request surfaces as the tool's error", () => {
    denied.add("http_request");
    const out = tool("gh_import_issues");
    expect(out.error).toMatch(/denied/);
    expect(cards).toHaveLength(0);
  });

  it("an unknown tool is cancelled", () => {
    const v = JSON.parse(handle("mcp.tool.invoke", JSON.stringify({ tool: "nope" })));
    expect(v).toEqual({ verdict: "cancel", reason: "github-bridge does not provide tool 'nope'" });
  });
});

describe("card.step.after", () => {
  it("closes the mapped issue when the card reaches a terminal step", () => {
    tool("gh_import_issues");
    requests = [];
    const v = JSON.parse(
      handle("card.step.after", JSON.stringify({ card_id: "card-1", terminal: true, new_step: "done" })),
    );
    expect(v).toEqual({ verdict: "skip" });
    expect(requests.map((r) => r.method)).toEqual(["POST", "PATCH"]);
    expect(JSON.parse(requests[1].body!)).toEqual({ state: "closed" });
    expect((col("mappings").get("7") as any).state).toBe("closed");
  });

  it("does nothing when auto_close_on_done is off or the step is not terminal", () => {
    tool("gh_import_issues");
    requests = [];
    handle("card.step.after", JSON.stringify({ card_id: "card-1", terminal: false }));
    settings.auto_close_on_done = false;
    handle("card.step.after", JSON.stringify({ card_id: "card-1", terminal: true }));
    expect(requests).toHaveLength(0);
  });

  it("logs and skips when the token secret is not granted", () => {
    tool("gh_import_issues");
    requests = [];
    denied.add("secret:github_token");
    const v = JSON.parse(handle("card.step.after", JSON.stringify({ card_id: "card-1", terminal: true })));
    expect(v).toEqual({ verdict: "skip" });
    expect(requests).toHaveLength(0);
  });
});

describe("http.request.authed", () => {
  it("serves the PRs feed for linked PRs", () => {
    tool("gh_link_pr", { card_id: "c9", pr_number: 12 });
    responses = (req) => {
      if (req.url.endsWith("/pulls/12")) {
        return {
          status: 200,
          body: JSON.stringify({ title: "Fix", state: "open", head: { sha: "" }, user: { login: "dev" }, updated_at: "2026-01-01" }),
        };
      }
      return { status: 200, body: "[]" };
    };
    const v = JSON.parse(
      handle("http.request.authed", JSON.stringify({ method: "GET", path: "/api/plugin-ui/github-bridge/prs" })),
    );
    expect(v.verdict).toBe("allow");
    expect(v.payload.status).toBe(200);
    const body = JSON.parse(v.payload.body);
    expect(body).toMatchObject({ configured: true, error: null, prs: [{ number: 12, title: "Fix", author: "dev" }] });
  });

  it("answers 404 for other paths", () => {
    const v = JSON.parse(handle("http.request.authed", JSON.stringify({ method: "GET", path: "/api/plugin-ui/github-bridge/x" })));
    expect(v.payload.status).toBe(404);
  });
});
