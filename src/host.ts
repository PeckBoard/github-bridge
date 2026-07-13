// FFI layer: the Peckboard core host functions this plugin calls, and the
// host_call marshaling helper. Host calls are kept LAZY (inside functions) so
// pure modules load under vitest without an Extism runtime.

type HostFn = (offset: bigint) => bigint;

export function hostCall(name: string, input: unknown): any {
  const f = (Host.getFunctions() as Record<string, HostFn>)[name];
  const mem = Memory.fromString(JSON.stringify(input));
  const out = f(mem.offset);
  const parsed = JSON.parse(Memory.find(out).readString());
  if (parsed && parsed.error !== undefined && parsed.error !== null) {
    throw new Error(String(parsed.error));
  }
  return parsed;
}

export function getSetting(key: string): any {
  const result = hostCall("peckboard_get_plugin_setting", { key });
  return result?.value ?? null;
}

export function httpRequest(input: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout_secs?: number;
}): { status: number; body: string; truncated: boolean } {
  return hostCall("peckboard_http_request", input);
}

export function storePut(collection: string, key: string, data: unknown): void {
  hostCall("peckboard_store_put", { collection, key, data });
}

export function storeGet(collection: string, key: string): any {
  const result = hostCall("peckboard_store_get", { collection, key });
  return result?.value ?? null;
}

export function storeList(collection: string): Array<{ key: string; value: any }> {
  const result = hostCall("peckboard_store_list", { collection });
  return result?.items ?? [];
}

export function createCard(input: {
  project_id: string;
  title: string;
  description?: string;
  step?: string;
}): any {
  const result = hostCall("peckboard_create_card", input);
  return result?.card ?? null;
}

export function updateCard(input: {
  card_id: string;
  title?: string;
  description?: string;
  step?: string;
}): any {
  const result = hostCall("peckboard_update_card", input);
  return result?.card ?? null;
}

export function listCards(input: { project_id?: string; step?: string }): any[] {
  const result = hostCall("peckboard_list_cards", input);
  return result?.cards ?? [];
}

export function listProjects(): any[] {
  const result = hostCall("peckboard_list_projects", {});
  return result?.projects ?? [];
}
