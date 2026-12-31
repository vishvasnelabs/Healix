export function lowStock(order) {
  const items = order.items;
  return items.filter((item) => item.stock < 3).map((item) => item.name);
}

export function restock(order) {
  const items = order.items;
  return items.filter((item) => item.stock < 3).map((item) => item.name);
}
