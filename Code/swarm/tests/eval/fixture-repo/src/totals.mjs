export function total(items) {
  const rows = items.rows;
  return rows.reduce((sum, row) => sum + row.amount, 0);
}
