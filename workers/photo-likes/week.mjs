// Both the local preview and D1 use UTC calendar days, including today.
export function viewWeek(today, rows = []) {
  const end = Date.parse(today);
  const counts = new Map(rows.map(row => [row.day, row.count]));
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(end - (6 - i) * 86400000).toISOString().slice(0, 10);
    return { day, count: counts.get(day) ?? 0 };
  });
}
