export function cartNames(cart) {
  const items = cart.items;
  return items.map((item) => item.name);
}
