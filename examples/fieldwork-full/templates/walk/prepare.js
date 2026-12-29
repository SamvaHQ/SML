/** Name the usual meeting point when a walk has no other, and gather the kit by who brings it. */
export function prepare({ walk }) {
  const lists = new Map();
  for (const item of walk.kit) {
    const items = lists.get(item.from) ?? [];
    items.push(item);
    lists.set(item.from, items);
  }
  const kit = [];
  for (const [from, items] of lists) kit.push({ from, items });
  return { meeting: walk.meeting ?? "the shop", kit };
}
