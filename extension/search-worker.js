import {filterRecords, searchScore} from "./core.js";

let records = [];
let revision = 0;
let querySequence = 0;
let preparation = Promise.resolve(true);

async function warmIndex(expectedRevision, snapshot) {
  // Normalize cold documents away from the UI thread, yielding between batches.
  for (let offset = 0; offset < snapshot.length; offset += 40) {
    if (revision !== expectedRevision) return false;
    for (const record of snapshot.slice(offset, offset + 40)) searchScore(record, "__index_warmup__");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return revision === expectedRevision;
}

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === "SET_RECORDS") {
    revision = message.revision;
    records = message.records;
    querySequence++;
    preparation = warmIndex(revision, records);
    // Handle a preparation error even when the user has not yet searched.
    preparation.catch((error) => {
      self.postMessage({type: "ERROR", revision: message.revision, error: error.message});
    });
    return;
  }
  if (message.type !== "SEARCH") return;
  const sequence = ++querySequence;
  const snapshot = records;
  const expectedRevision = revision;
  (async () => {
    if (message.revision !== expectedRevision || !(await preparation)) return;
    if (sequence !== querySequence || revision !== expectedRevision) return;
    const ids = filterRecords(snapshot, message.filters).map((record) => record.id);
    self.postMessage({type: "SEARCH_RESULT", requestId: message.requestId, revision: expectedRevision, ids});
  })().catch((error) => {
    self.postMessage({type: "ERROR", requestId: message.requestId, revision: expectedRevision, error: error.message});
  });
};
