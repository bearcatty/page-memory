import test from "node:test";
import assert from "node:assert/strict";
import {preparePageForSync, mergeRemotePageIntoLocal, publicSyncState} from "../extension/sync.js";

test("publicSyncState strips bearer token and preserves user/quota fields", () => {
  const pub = publicSyncState({loggedIn: true, token: "super-secret-token", user: {email: "a@b.com"}, used: 42, quota: 100});
  assert.equal("token" in pub, false);
  assert.equal(pub.loggedIn, true);
  assert.equal(pub.used, 42);
  assert.equal(pub.quota, 100);
});

test("preparePageForSync bounds body text to 32000 chars and tags to 20", () => {
  const huge = {
    id: "https://example.com/big",
    url: "https://example.com/big",
    title: "Big",
    text: "x".repeat(50000),
    tags: Array.from({length: 30}, (_, i) => `tag-${i}`),
    firstVisited: 1700000000000,
    lastVisited: 1700000005000,
  };
  const out = preparePageForSync(huge);
  assert.equal(out.text.length, 32000);
  assert.equal(out.tags.length, 20);
});

test("mergeRemotePageIntoLocal preserves richer local body while applying newer remote organization", () => {
  const local = {
    id: "https://example.com/doc",
    url: "https://example.com/doc",
    title: "Old Title",
    text: "Full locally captured article body text that is much longer than metadata.",
    tags: ["old"],
    topics: ["开发"],
    starred: false,
    archived: false,
    firstVisited: 1000,
    lastVisited: 2000,
    updatedAt: 2000,
  };
  const remote = {
    id: "https://example.com/doc",
    url: "https://example.com/doc",
    title: "New Title",
    text: "",
    tags: ["synced", "work"],
    topics: ["开发"],
    starred: true,
    archived: false,
    firstVisited: 1000,
    lastVisited: 3000,
    updatedAt: 3000,
  };
  const merged = mergeRemotePageIntoLocal(local, remote);
  assert.equal(merged.title, "New Title");
  assert.equal(merged.text, local.text, "Must not overwrite richer local body with empty remote metadata");
  assert.equal(merged.starred, true);
  assert.deepEqual(merged.tags, ["synced", "work"]);
});
