export function featuredNames(catalog) {
  const items = catalog.items;
  return items.filter((item) => item.featured).map((item) => item.name);
}
