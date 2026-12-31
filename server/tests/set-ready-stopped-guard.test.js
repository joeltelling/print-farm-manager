// Structural guard for the set-ready stopped-job credit path.
//
// POST /api/printers/:id/set-ready lives in server/index.js, which cannot be imported in a
// test (CLAUDE.md: no heavyweight imports). set-ready.test.js drives a replica of that
// handler, so this test pins the real source to the same rule the replica exercises: the
// only way set-ready picks a cancelled job to credit is confirmCount.stoppedJobToCredit,
// which refuses force-cancelled jobs (jobs.force_cancelled = 1) and superseded ones.
//
// If this fails because the lookup moved, keep it routed through stoppedJobToCredit
// rather than writing a new inline query against cancelled jobs.

const fs   = require('fs');
const path = require('path');

const INDEX = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

// A SELECT that reads jobs by status 'cancelled', within one SQL string literal.
const INLINE_CANCELLED_SELECT = /SELECT[^`'";]*?FROM\s+jobs[^`'";]*?status\s*=\s*'cancelled'/gi;

test('the pattern catches an inline cancelled-job lookup', () => {
  INLINE_CANCELLED_SELECT.lastIndex = 0;
  expect(INLINE_CANCELLED_SELECT.test(
    "SELECT * FROM jobs WHERE printer_id = ? AND status = 'cancelled' ORDER BY finished_at DESC LIMIT 1"
  )).toBe(true);
  INLINE_CANCELLED_SELECT.lastIndex = 0;
  expect(INLINE_CANCELLED_SELECT.test(
    "UPDATE jobs SET status = 'cancelled' WHERE part_id = ? AND status = 'queued'"
  )).toBe(false);
});

test('set-ready resolves a stopped job only through confirmCount.stoppedJobToCredit', () => {
  expect(INDEX).toMatch(/confirmCount\.stoppedJobToCredit\(db,\s*printer\.id\)/);
  INLINE_CANCELLED_SELECT.lastIndex = 0;
  expect(INDEX.match(INLINE_CANCELLED_SELECT)).toBeNull();
});
