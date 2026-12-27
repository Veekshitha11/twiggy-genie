import { z } from 'zod'
import { restrictions } from './guardrails.js'
import dishes from '../data/dishes.json' with { type: 'json' }

const schema = z.object({
  action: z.enum(['find', 'clarify', 'quantity', 'swap']),
  dish: z.string().max(80).default(''),
  cuisine: z.string().max(60).default(''),
  restaurant: z.string().max(100).default(''),
  quantity: z.number().int().min(1).max(99).default(1),
  budget: z.number().int().positive().optional(),
  minutes: z.number().int().positive().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  avoid: z.array(z.string().max(40)).max(20).default([]),
  spice: z.enum(['hot', 'mild', 'less', 'any']).default('any'),
})
const instruction =
  'Interpret one Indian food request including Hinglish. Return only JSON: action (find, clarify, quantity, swap), dish (singular searchable dish name or empty string), cuisine (empty or one of South Indian, North Indian, Street Food, Biryani, Healthy, Chinese, Seafood, Desserts), restaurant (exact requested restaurant or empty), quantity (integer default 1), optional budget (total INR), optional minutes, optional diet (veg, jain, eggetarian, nonveg), avoid (array of excluded allergens in English, including unknown ones), spice (hot, mild, less, any). Omit unknown optional fields. Never invent filters or names. A meal with diet, price or spice is sufficient to find. For vague requests or multiple unrelated dishes use clarify. No other actions are permitted.'
const names = [
  ...new Set(dishes.map((d) => d.name.split(' (')[0].toLowerCase())),
  'chicken biryani',
  'biryani',
  'paneer',
  'chicken',
  'dosa',
  'idli',
  'vada',
  'rice',
  'noodles',
  'salad',
  'paratha',
  'chaat',
  'prawn',
  'fish',
  'egg',
].sort((a, b) => b.length - a.length)
const digits = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
}
function local(text) {
  const t = text
    .toLowerCase()
    .replaceAll('biryanis', 'biryani')
    .replace(
      /(\d+)\s*(?:rupees?|rs|rupaye)?\s*ke (?:andar|neeche)/g,
      'under $1',
    )
    .replace(/\bbina\b/g, 'without')
  const swap = /\b(swap|replace|less spicy|kam teekha)\b/.test(t)
  const qty = t.match(
    /(?:make it |for |order |^)(\d+|one|two|three|four|five|ten|ek|do|teen)\b/,
  )?.[1]
  const quantity = digits[qty] ?? Number(qty || 1)
  const budget = t
    .match(
      /(?:under|below|within|budget(?: of)?|up to|₹|rs\.?)\s*₹?\s*([\d,]+)/,
    )?.[1]
    ?.replaceAll(',', '')
  const minutes = t.match(/(\d+)\s*(?:min|minute)/)?.[1]
  const diet = /\bjain\b/.test(t)
    ? 'jain'
    : /\beggetarian\b/.test(t)
      ? 'eggetarian'
      : /\bnon[- ]?veg/.test(t)
        ? 'nonveg'
        : /\b(veg|vegetarian|shakahari)\b/.test(t)
          ? 'veg'
          : undefined
  const spice = /less spicy|kam teekha/.test(t)
    ? 'less'
    : /not spicy|mild|low spice/.test(t)
      ? 'mild'
      : /spicy|teekha|teekhi|tikha/.test(t)
        ? 'hot'
        : 'any'
  const avoid = []
  for (const match of t.matchAll(
    /(?:without|no|allergic to|avoid|exclude) ([a-z]+(?:[ _-]nuts?)?)(?:,? (?:or |and )?)(peanuts?|tree nuts?|milk|dairy|soy|gluten|eggs?|shellfish|nuts?)\b/g,
  ))
    avoid.push(match[2])
  for (const m of t.matchAll(
    /\b(?:no|without|avoid|allergic to|allergy to|exclude)\s+([a-z]+(?:[ _-]nuts?)?)|\b([a-z]+)[ -]free\b/g,
  )) {
    const term = m[1] || m[2]
    if (!['spice', 'spicy', 'onion', 'garlic'].includes(term)) avoid.push(term)
    else if (term === 'onion' || term === 'garlic') avoid.push(term)
  }
  const restaurant = t.match(/\bfrom\s+([^,.!?]+)/)?.[1]?.trim() || ''
  const cuisine = /dessert|sweet|meetha/.test(t)
    ? 'Desserts'
    : [
        'chinese',
        'south indian',
        'north indian',
        'street food',
        'seafood',
        'healthy',
      ].find((c) => t.includes(c)) || ''
  const target = swap ? t.split(/\b(?:for|with)\b/).at(-1) : t
  const dish = names.find((n) => target.includes(n)) || ''
  const action = swap
    ? 'swap'
    : /^make it\b/.test(t)
      ? 'quantity'
      : dish ||
          cuisine ||
          diet ||
          budget ||
          restaurant ||
          spice !== 'any' ||
          /lunch|dinner|breakfast/.test(t)
        ? 'find'
        : 'clarify'
  return {
    action,
    dish,
    cuisine,
    quantity,
    restaurant,
    avoid,
    diet,
    spice,
    budget: budget
      ? Number(budget) - (/\b(under|below)\b/.test(t) ? 1 : 0)
      : undefined,
    minutes: minutes ? Number(minutes) : undefined,
  }
}
export async function interpret(text, emit, config) {
  const raw = local(text)
  let model
  if (config.key) {
    try {
      const r = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(config.model) +
          ':generateContent',
        {
          method: 'POST',
          signal: AbortSignal.timeout(12000),
          headers: {
            'x-goog-api-key': config.key,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
              maxOutputTokens: 512,
            },
          }),
        },
      )
      if (!r.ok) throw Error(String(r.status))
      const data = await r.json()
      const usage = data.usageMetadata
      emit({
        type: 'usage',
        input: usage?.promptTokenCount ?? 0,
        output: (usage?.totalTokenCount ?? 0) - (usage?.promptTokenCount ?? 0),
      })
      const json = JSON.parse(data.candidates[0].content.parts[0].text)
      model = schema.parse(
        Object.fromEntries(
          Object.entries(json).filter(([, value]) => value !== null),
        ),
      )
      emit({ type: 'engine', name: 'Gemini' })
    } catch (err) {
      const reason =
        err.message === '429'
          ? 'quota or rate limit'
          : err.name === 'TimeoutError'
            ? 'timeout'
            : /^\d{3}$/.test(err.message)
              ? 'HTTP ' + err.message
              : 'unavailable or invalid response'
      emit({ type: 'engine', name: 'Local fallback', reason })
    }
  } else emit({ type: 'engine', name: 'Local' })
  const intent = { ...raw }
  if (model) {
    if (raw.action === 'clarify') intent.action = model.action
    if (!raw.dish) intent.dish = model.dish
    if (!raw.cuisine && !raw.dish) intent.cuisine = model.cuisine
    intent.restaurant = raw.restaurant || model.restaurant
    if (raw.quantity === 1) intent.quantity = model.quantity
    intent.budget = raw.budget ?? model.budget
    intent.minutes = raw.minutes ?? model.minutes
    intent.diet = raw.diet ?? model.diet
    if (raw.spice === 'any') intent.spice = model.spice
    intent.avoid.push(...model.avoid)
  }
  if (
    /^(something nice|whatever|anything|order food|food|hello|hi)[.!? ]*$/i.test(
      text,
    )
  )
    intent.action = 'clarify'
  if (intent.quantity > 99 || intent.quantity < 1 || intent.budget < 1)
    intent.action = 'clarify'
  intent.avoid = restrictions(intent.avoid)
  return intent
}
