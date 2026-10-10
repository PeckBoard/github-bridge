// Hook + tool dispatch. Parses the `{ hook, payload }` envelope and routes
// each call to its handler.

import { importIssues, syncCard, linkPr, ghStatus } from "./tools";
import { handleCardStepAfter } from "./hook";
import { serveAuthed } from "./http";

export function dispatch(hook: string, payload: any): string {
  switch (hook) {
    case "card.step.after":
      handleCardStepAfter(payload);
      return JSON.stringify({ verdict: "skip" });

    case "http.request.authed":
      return serveAuthed(payload);
    case "mcp.tool.invoke":
      return handleInvoke(payload);

    default:
      return JSON.stringify({ verdict: "skip" });
  }
}

function handleInvoke(payload: any): string {
  if (payload === null || payload === undefined || typeof payload !== "object") {
    return JSON.stringify({ verdict: "cancel", reason: "malformed invoke payload: not an object" });
  }
  const tool: string = typeof payload.tool === "string" ? payload.tool : "";
  const args = payload.arguments ?? {};

  let value: any;
  try {
    switch (tool) {
      case "gh_import_issues":
        value = importIssues(args);
        break;
      case "gh_sync_card":
        value = syncCard(args);
        break;
      case "gh_link_pr":
        value = linkPr(args);
        break;
      case "gh_status":
        value = ghStatus();
        break;
      default:
        return JSON.stringify({
          verdict: "cancel",
          reason: `github-bridge does not provide tool '${tool}'`,
        });
    }
  } catch (e) {
    value = { error: e instanceof Error ? e.message : String(e) };
  }

  return JSON.stringify({ verdict: "allow", payload: value });
}
