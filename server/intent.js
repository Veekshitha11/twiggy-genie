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
const hundreds = {
  एक:1, दो:2, तीन:3, त्री:3, थ्री:3, चार:4, पाँच:5, पांच:5, छह:6, सात:7, आठ:8, नौ:9,
  ek:1, do:2, teen:3, chaar:4, paanch:5, one:1, two:2, three:3, four:4, five:5,
}
function normalizeSpeech(text) {
  return text.toLowerCase()
    .replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966))
    .replace(/(?<![\p{L}\p{M}])([\p{L}\p{M}]+)\s+(?:सौ|सो|हंड्रेड|sau|sow|hundred)(?![\p{L}\p{M}])/gu,
      (all, n) => Object.hasOwn(hundreds, n) ? String(hundreds[n] * 100) : all)
    .replace(/(\d+)\s*(?:रुपये|रुपए|रूपये|rupees?|rupaye)?\s*(?:के अंदर|से कम|ke andar|ke neeche)/g, 'under $1')
    .replace(/(?:डोसा|दोसा|डोसे|दोसे)/g, 'dosa')
    .replace(/(?:तीखा|ठीका|तीखी|ठीखी)/g, 'spicy')
    .replace(/बिरयानी/g,'biryani').replace(/पनीर/g,'paneer').replace(/इडली/g,'idli').replace(/मसाला/g,'masala')
    .replace(/मुझे/g, 'mujhe').replace(/कुछ/g, 'something').replace(/चाहिए/g, '')
    .replace(/रुपये|रुपए/g, 'rupees')
    .replace(/\s+/g, ' ').trim()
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
    /(?:make it |for |order |mujhe |^)(\d+|one|two|three|four|five|ten|ek|do|teen)\b/,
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
  // Capture further restrictions in lists such as "without peanuts, dairy and gluten".
  for (const list of t.matchAll(/\b(?:without|no|avoid|allergic to|allergy to|exclude)\s+([a-z]+(?:[ _-]nuts?)?(?:(?:,\s*(?:and |or )?|\s+(?:and|or)\s+)[a-z]+(?:[ _-]nuts?)?)+)/g)) {
    for (const label of list[1].split(/,\s*(?:and |or )?|\s+(?:and|or)\s+/).slice(1)) {
      if (['i','my','we','please','no','without','avoid','exclude','under','below','within','in'].includes(label)) break
      avoid.push(label)
    }
  }
  const restaurant = t.match(/\bfrom\s+([^,.!?]+?)(?=\s+(?:under|below|within|for|without|in \d|up to|₹)|[,.!?]|$)/)?.[1]?.trim() || ''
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
  const food = restaurant ? t.replace('from ' + restaurant, '') : t
  const target = swap ? food.split(/\b(?:for|with)\b/).at(-1) : food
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
    explicitQuantity: qty !== undefined,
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
// Per router or evaluation run. Never put credentials or raw API errors in events.
const cooldowns = new WeakMap()
async function quotaFailure(response, config) {
  const body = await response.json().catch(() => null)
  const details = Array.isArray(body?.error?.details) ? body.error.details : []
  const ids = details.flatMap(d => d.violations?.map(v => v.quotaId) ?? [])
  const reason = ids.some(id => /PerDay/i.test(id)) ? 'daily quota exhausted'
    : ids.some(id => /PerMinute/i.test(id)) ? 'minute rate limit' : 'quota or rate limit'
  const retry = details.find(d => typeof d.retryDelay === 'string')?.retryDelay
  const seconds = Number(response.headers.get('retry-after') || retry?.replace(/s$/, ''))
  const wait = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86400) : 60
  cooldowns.set(config, { reason, until: Date.now() + wait * 1000 })
  return reason
}

async function groqIntent(text, config, emit) {
  const r = await (config.fetch ?? fetch)('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(12000),
    headers: { authorization: 'Bearer ' + config.key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: config.model || 'openai/gpt-oss-20b',
      ...((config.model || 'openai/gpt-oss-20b').startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: instruction }, { role: 'user', content: text }],
      response_format: { type: 'json_object' },
      temperature: 0,
      max_completion_tokens: 1024,
    }),
  })
  if (r.status === 429) throw Error(await quotaFailure(r, config))
  if (!r.ok) throw Error(String(r.status))
  const data = await r.json()
  emit({ type: 'usage', provider: 'Groq', input: data.usage?.prompt_tokens ?? 0,
    output: data.usage?.completion_tokens ?? 0 })
  return parseIntent(data.choices?.[0]?.message?.content)
}

function parseIntent(content) {
  if (!content) throw Error('missing model output')
  const json = JSON.parse(content)
  if (!json || Array.isArray(json) || typeof json !== 'object') throw Error('invalid intent object')
  if (typeof json.quantity === 'string' && /^[1-9]\d?$/.test(json.quantity)) json.quantity = Number(json.quantity)
  return schema.parse(Object.fromEntries(Object.entries(json).filter(([, value]) => value !== null)))
}

function failureReason(err) {
  if (err instanceof z.ZodError) return 'invalid intent field: ' + err.issues[0].path[0]
  if (err instanceof SyntaxError) return 'invalid JSON'
  if (err.name === 'TimeoutError') return 'timeout'
  if (/^\d{3}$/.test(err.message)) return 'HTTP ' + err.message
  if (['missing model output', 'invalid intent object', 'daily quota exhausted',
    'minute rate limit', 'quota or rate limit'].includes(err.message)) return err.message
  return 'network or service error'
}

export async function interpret(text, emit, config) {
  const normalized = normalizeSpeech(text)
  const raw = local(normalized)
  const ambiguous = normalized.match(/^(?:order )?(\d{3,})\s+(?:of )?dosas?[.!? ।]*$/)
  if (ambiguous) {
    emit({ type: 'engine', name: 'Local' })
    return { action:'clarify', possibleBudget: ambiguous[1], dish:'dosa' }
  }
  if (/^(?:(?:under|below|within|up to|budget(?: of)?)\s*₹?|₹)\s*[\d,]+(?:\s*rupees?)?[.!? ।]*$/.test(normalized) && raw.budget > 0) {
    emit({ type: 'engine', name: 'Local' })
    return { ...raw, budgetOnly:true, avoid:new Set() }
  }
  if (/^(?:mujhe )?(?:something )?spicy (?:dosa )?under \d+[.!? ।]*$/.test(normalized) && raw.budget > 0 && normalized !== text.toLowerCase()) {
    emit({ type:'engine', name:'Local' })
    return { ...raw, avoid:new Set() }
  }
  text = normalized
  if (/(?:^|\b(?:order|make it|for|mujhe)\s+)(?:-\d+|\d+\.\d+)/i.test(text) ||
      (raw.action === 'quantity' && !raw.explicitQuantity)) {
    emit({ type: 'engine', name: 'Local' })
    return { action: 'clarify' }
  }
  const parts = text.toLowerCase().split(/\s+(?:and|or|aur|plus)\s+|[,&+]/)
  const requested = parts.filter(part =>
    !/^\s*(?:without|no|avoid|exclude|allergic to)\b/.test(part) &&
    (names.some(name => part.includes(name)) || /\b(?:coffee|tea|pizza|burger|soup|juice)\b/.test(part)))
  if (requested.length > 1 && raw.action !== 'swap') {
    emit({ type: 'engine', name: 'Local' })
    return { action: 'clarify', multiple: true }
  }
  let model, geminiFailure, groqFailure
  const cooldown = cooldowns.get(config)
  if (config.key && cooldown?.until > Date.now()) {
    geminiFailure = cooldown.reason
  } else if (config.key) {
    try {
      const r = await (config.fetch ?? fetch)(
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
      if (r.status === 429) throw Error(await quotaFailure(r, config))
      if (!r.ok) throw Error(String(r.status))
      const data = await r.json()
      const usage = data.usageMetadata
      emit({
        type: 'usage',
        input: usage?.promptTokenCount ?? 0,
        output: (usage?.totalTokenCount ?? 0) - (usage?.promptTokenCount ?? 0),
      })
      const content = data.candidates?.[0]?.content?.parts?.find(p => p.text && !p.thought)?.text
      model = parseIntent(content)
      emit({ type: 'engine', name: 'Gemini' })
    } catch (err) {
      geminiFailure = failureReason(err)
    }
  }
  const backup = config.groq
  const groqCooldown = backup && cooldowns.get(backup)
  if (!model && backup?.key) {
    if (groqCooldown?.until > Date.now()) groqFailure = groqCooldown.reason
    else {
      try {
        model = await groqIntent(text, backup, emit)
        emit({ type: 'engine', name: 'Groq', ...(geminiFailure ? { reason: 'Gemini: ' + geminiFailure } : {}) })
      } catch (err) {
        groqFailure = failureReason(err)
      }
    }
  }
  if (!model) {
    const reason = groqFailure
      ? (geminiFailure ? 'Gemini: ' + geminiFailure + ', ' : '') + 'Groq: ' + groqFailure
      : geminiFailure
    const skipped = cooldown?.until > Date.now() || groqCooldown?.until > Date.now()
    emit(reason ? { type: 'engine', name: 'Local fallback', reason, ...(skipped ? { cooldown: true } : {}) }
      : { type: 'engine', name: 'Local' })
  }
  const intent = { ...raw }
  if (model) {
    if (raw.action === 'clarify') intent.action = model.action
    if (!raw.dish) intent.dish = model.dish
    if (!raw.cuisine && !raw.dish) intent.cuisine = model.cuisine
    intent.restaurant = raw.restaurant || model.restaurant
    if (!raw.explicitQuantity) intent.quantity = model.quantity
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
