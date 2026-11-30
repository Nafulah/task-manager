export function isDeadlineApproaching(task, now = Date.now()) {
  if (!task.deadline || task.status === 'Completed' || task.completed) return false;
  const date = new Date(task.deadline);
  if (!Number.isFinite(+date)) return false;
  const end = Date.parse(`${date.toISOString().slice(0, 10)}T23:59:59.999Z`);
  return end >= now && end - now <= 86400000;
}
