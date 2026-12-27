// Group only after the server has applied the user's safety filters.
export function groupMenu(rows) {
  const groups = new Map()
  for (const d of rows) {
    const name = d.name.replace(/ \((Regular|Large|Combo|Special)\)$/i, '')
    const key = JSON.stringify([
      d.restaurant_id,
      name,
      d.veg_type,
      d.jain_friendly,
      [...d.allergens].sort(),
    ])
    if (!groups.has(key)) groups.set(key, { name, key, options: [] })
    const list = groups.get(key).options
    const fields = [
      'name',
      'price',
      'prep_minutes',
      'eta_minutes',
      'spice_level',
      'rating',
    ]
    if (!list.some((x) => fields.every((k) => x[k] === d[k]))) list.push(d)
  }
  return [...groups.values()].map((group) => {
    group.options.sort(
      (a, b) =>
        a.price - b.price ||
        a.prep_minutes - b.prep_minutes ||
        b.rating - a.rating,
    )
    return group
  })
}
