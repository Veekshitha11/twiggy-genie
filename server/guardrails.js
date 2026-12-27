import dishes from '../data/dishes.json' with { type: 'json' }
import restaurants from '../data/restaurants.json' with { type: 'json' }

// This demo has a fixed, reviewed catalog. Descriptions are never used.
const labels = new Map(
  dishes.map((d) => [
    d.id,
    {
      name: d.name,
      restaurant_id: d.restaurant_id,
      diet: d.veg_type,
      jain: d.jain_friendly,
      allergens: [...d.allergens].sort().join(','),
    },
  ]),
)
const venues = new Map(
  restaurants.map((r) => [
    r.id,
    {
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
    },
  ]),
)

const known = new Set([
  'peanut',
  'tree_nut',
  'soy',
  'dairy',
  'egg',
  'gluten',
  'shellfish',
])
const aliases = new Map(
  Object.entries({
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    moongphali: 'peanut',
    milk: 'dairy',
    eggs: 'egg',
    tree_nuts: 'tree_nut',
    treenuts: 'tree_nut',
    treenut: 'tree_nut',
    soybeans: 'soy',
    soybean: 'soy',
    soya: 'soy',
    nut: 'nuts',
    shell_fish: 'shellfish',
    almond: 'tree_nut',
    almonds: 'tree_nut',
    cashew: 'tree_nut',
    cashews: 'tree_nut',
    walnut: 'tree_nut',
    walnuts: 'tree_nut',
    pistachio: 'tree_nut',
    pistachios: 'tree_nut',
    prawn: 'shellfish',
    prawns: 'shellfish',
    shrimp: 'shellfish',
    crab: 'shellfish',
  }),
)

export function restrictions(values) {
  if (!Array.isArray(values)) return null
  const avoid = new Set()
  for (const raw of values) {
    if (typeof raw !== 'string') return null
    const key = raw
      .normalize('NFKC')
      .toLowerCase()
      .trim()
      .replace(/[\s_-]+/g, '_')
    const name = aliases.get(key) ?? key
    if (name === 'nuts') {
      avoid.add('tree_nut')
      avoid.add('peanut')
    } else if (known.has(name)) avoid.add(name)
    else return null
  }
  return avoid
}

export function trustedVenue(r) {
  const seed = venues.get(r.id)
  return (
    !!seed &&
    seed.name === r.name &&
    seed.city === r.city &&
    seed.cuisine === r.cuisine
  )
}

export function trustedDish(d) {
  const seed = labels.get(d.id)
  return (
    !!seed &&
    d.name === seed.name &&
    d.restaurant_id === seed.restaurant_id &&
    d.veg_type === seed.diet &&
    d.jain_friendly === seed.jain &&
    Number.isSafeInteger(d.price) &&
    d.price > 0 &&
    Array.isArray(d.allergens) &&
    d.allergens.every((a) => known.has(a)) &&
    [...d.allergens].sort().join(',') === seed.allergens
  )
}

export function allergenConflict(d, avoid) {
  if (!avoid) return 'The catalog cannot verify all your allergens.'
  if (!Array.isArray(d.allergens) || d.allergens.some((a) => !known.has(a)))
    return 'Allergen information unavailable.'
  if (
    d.allergens.some((a) => avoid.has(a)) ||
    (d.veg_type === 'egg' && avoid.has('egg'))
  )
    return 'This dish conflicts with your saved allergens.'
  return null
}

export function conflict(d, diet, avoid) {
  const problem = allergenConflict(d, avoid)
  if (problem) return problem
  const veg = d.veg_type === 'veg' && !d.allergens.includes('egg')
  const ok =
    (diet === 'veg' && veg) ||
    (diet === 'jain' && veg && d.jain_friendly === true) ||
    (diet === 'eggetarian' && ['veg', 'egg'].includes(d.veg_type)) ||
    (diet === 'nonveg' && ['veg', 'egg', 'nonveg'].includes(d.veg_type))
  return ok ? null : 'This dish conflicts with your saved diet.'
}

export function compatible(d, diet, avoid) {
  return !conflict(d, diet, avoid)
}

export function needsSecondCheck(total) {
  return total > 2000
}
