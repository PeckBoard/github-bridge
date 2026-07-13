import { describe, it, expect, beforeEach } from "vitest";
import {
  MAPPINGS_COLLECTION,
  Mapping,
  MappingStore,
  issueKey,
  getMapping,
  putMapping,
  findMappingByCard,
  mappingCount,
  allMappings,
} from "../src/mapping";

// In-memory store for testing without Extism runtime.
function makeStore(): MappingStore & { _data: Map<string, unknown> } {
  const _data = new Map<string, unknown>();
  return {
    _data,
    put(collection, key, value) {
      _data.set(`${collection}:${key}`, value);
    },
    get(collection, key) {
      return _data.get(`${collection}:${key}`) ?? null;
    },
    list(collection) {
      const prefix = `${collection}:`;
      const items: Array<{ key: string; value: any }> = [];
      for (const [k, v] of _data) {
        if (k.startsWith(prefix)) {
          items.push({ key: k.slice(prefix.length), value: v });
        }
      }
      return items;
    },
  };
}

describe("issueKey", () => {
  it("converts issue number to string", () => {
    expect(issueKey(42)).toBe("42");
    expect(issueKey(1)).toBe("1");
    expect(issueKey(9999)).toBe("9999");
  });
});

describe("getMapping / putMapping", () => {
  it("returns null for unknown issue", () => {
    const store = makeStore();
    expect(getMapping(store, 99)).toBeNull();
  });

  it("round-trips a mapping", () => {
    const store = makeStore();
    const m: Mapping = { issue_number: 42, card_id: "card-abc", state: "open" };
    putMapping(store, m);
    expect(getMapping(store, 42)).toEqual(m);
  });

  it("overwrites an existing mapping", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 5, card_id: "c1", state: "open" });
    putMapping(store, { issue_number: 5, card_id: "c1", state: "closed" });
    expect(getMapping(store, 5)?.state).toBe("closed");
  });

  it("stores pr_numbers", () => {
    const store = makeStore();
    const m: Mapping = {
      issue_number: 7,
      card_id: "c2",
      state: "open",
      pr_numbers: [101, 202],
    };
    putMapping(store, m);
    expect(getMapping(store, 7)?.pr_numbers).toEqual([101, 202]);
  });
});

describe("findMappingByCard", () => {
  it("returns null when no mappings exist", () => {
    const store = makeStore();
    expect(findMappingByCard(store, "card-x")).toBeNull();
  });

  it("finds mapping by card_id", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 10, card_id: "card-ten", state: "open" });
    putMapping(store, { issue_number: 20, card_id: "card-twenty", state: "open" });

    const found = findMappingByCard(store, "card-twenty");
    expect(found?.issue_number).toBe(20);
  });

  it("returns null for unknown card_id", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 1, card_id: "card-1", state: "open" });
    expect(findMappingByCard(store, "card-unknown")).toBeNull();
  });
});

describe("mappingCount", () => {
  it("is 0 for empty store", () => {
    expect(mappingCount(makeStore())).toBe(0);
  });

  it("counts all stored mappings", () => {
    const store = makeStore();
    putMapping(store, { issue_number: 1, card_id: "c1", state: "open" });
    putMapping(store, { issue_number: 2, card_id: "c2", state: "open" });
    putMapping(store, { issue_number: 3, card_id: "c3", state: "closed" });
    expect(mappingCount(store)).toBe(3);
  });
});

describe("allMappings", () => {
  it("returns empty array for empty store", () => {
    expect(allMappings(makeStore())).toEqual([]);
  });

  it("returns all stored mappings", () => {
    const store = makeStore();
    const m1: Mapping = { issue_number: 1, card_id: "c1", state: "open" };
    const m2: Mapping = { issue_number: 2, card_id: "c2", state: "closed" };
    putMapping(store, m1);
    putMapping(store, m2);

    const all = allMappings(store);
    expect(all).toHaveLength(2);
    expect(all).toContainEqual(m1);
    expect(all).toContainEqual(m2);
  });
});
