import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeadlineApproaching } from './deadlines.js';
test('deadline warning includes the 24 hour boundary and excludes overdue or completed tasks', () => {
  const task = { deadline: '2026-11-30', status: 'Pending' };
  const end = Date.parse('2026-11-30T23:59:59.999Z');
  assert.equal(isDeadlineApproaching(task, end - 86400000), true);
  assert.equal(isDeadlineApproaching(task, end - 86400001), false);
  assert.equal(isDeadlineApproaching(task, end), true);
  assert.equal(isDeadlineApproaching(task, end + 1), false);
  for (const change of [{ status: 'Completed' }, { completed: true }, { deadline: null }, { deadline: 'invalid' }]) {
    assert.equal(isDeadlineApproaching({ ...task, ...change }, end - 1000), false);
  }
});
