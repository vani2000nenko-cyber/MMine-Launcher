// Small concurrency pool: run fn over items with at most `limit` operations
// in flight, preserving input order in the returned array.
async function mapLimit(items, limit, fn) {
  const list = Array.from(items || []);
  const out = new Array(list.length);
  if (!list.length) return out;
  const width = Math.max(1, Math.min(Number(limit) || 1, list.length));
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  }
  await Promise.all(Array.from({length: width}, worker));
  return out;
}
// Like mapLimit, but on the first failure it stops scheduling new work and
// waits for in-flight operations to settle before rethrowing. Use this for
// writes followed by cleanup/rollback so nothing keeps writing after removal.
async function mapSettledLimit(items, limit, fn) {
  const list = Array.from(items || []);
  const out = new Array(list.length);
  if (!list.length) return out;
  const width = Math.max(1, Math.min(Number(limit) || 1, list.length));
  let next = 0, failed = false;
  const errors = [];
  async function worker() {
    while (next < list.length && !failed) {
      const i = next++;
      try { out[i] = await fn(list[i], i); }
      catch (e) { errors.push(e); failed = true; }
    }
  }
  await Promise.all(Array.from({length: width}, worker));
  if (errors.length) throw errors[0];
  return out;
}
module.exports = {mapLimit, mapSettledLimit};
