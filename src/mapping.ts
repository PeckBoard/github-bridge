// Issue ↔ card mapping: shape definition and collection helpers.
// Pure helpers take an injectable store so tests can use in-memory maps.

export const MAPPINGS_COLLECTION = "mappings";

export interface Mapping {
  issue_number: number;
  card_id: string;
  /** "open" | "closed" */
  state: string;
  pr_numbers?: number[];
}

export interface MappingStore {
  put(collection: string, key: string, value: unknown): void;
  get(collection: string, key: string): any;
  list(collection: string): Array<{ key: string; value: any }>;
}

export function issueKey(issueNumber: number): string {
  return String(issueNumber);
}

export function getMapping(store: MappingStore, issueNumber: number): Mapping | null {
  const val = store.get(MAPPINGS_COLLECTION, issueKey(issueNumber));
  if (!val || typeof val !== "object") return null;
  return val as Mapping;
}

export function putMapping(store: MappingStore, mapping: Mapping): void {
  store.put(MAPPINGS_COLLECTION, issueKey(mapping.issue_number), mapping);
}

/** Find mapping by card_id — O(n) scan over all mappings. */
export function findMappingByCard(
  store: MappingStore,
  cardId: string
): Mapping | null {
  const items = store.list(MAPPINGS_COLLECTION);
  for (const item of items) {
    const m = item.value as Mapping;
    if (m && m.card_id === cardId) return m;
  }
  return null;
}

export function mappingCount(store: MappingStore): number {
  return store.list(MAPPINGS_COLLECTION).length;
}

export function allMappings(store: MappingStore): Mapping[] {
  return store
    .list(MAPPINGS_COLLECTION)
    .map((item) => item.value as Mapping)
    .filter(Boolean);
}
