/** Group the rows by parcel, in the order the parcels first appear, and show three of each. */
export function prepare({ order }) {
  const parcels = new Map();
  for (const item of order.items) {
    const rows = parcels.get(item.shipment) ?? [];
    rows.push(item);
    parcels.set(item.shipment, rows);
  }
  const shipments = [];
  for (const [id, rows] of parcels) {
    const visible = rows.slice(0, 3);
    shipments.push({ id, visible, more: rows.length - visible.length });
  }
  return { shipments };
}
