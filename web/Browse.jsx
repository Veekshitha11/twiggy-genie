import React, { useEffect, useState } from 'react'

export default function Browse({ profile }) {
  const [query,setQuery] = useState('')
  const [id,setId] = useState('')
  const [data,setData] = useState(null)
  const [error,setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError('')
    fetch('/api/restaurants' + (id ? '/' + id + '/menu' : '') + '?' + query,
      {signal:controller.signal})
      .then(async response => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        if (!controller.signal.aborted) setData(result)
      })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [id,query,profile])

  function search(event) {
    event.preventDefault()
    const params = new URLSearchParams()
    for (const [key,value] of new FormData(event.currentTarget)) if (value) params.set(key,value)
    setQuery(params.toString())
    setId('')
  }
  const action = 'cursor-pointer rounded-full bg-[#183d32] px-5 py-3 text-white'
  return <section className="mt-10">
    <h2 className="font-serif text-4xl">Find food in {profile.city}</h2>
    <form className="account my-5 grid items-end gap-4 sm:grid-cols-3" onSubmit={search}>
      <label>Dish or restaurant<input name="q" placeholder="Masala dosa" maxLength={100}/></label>
      <label>Cuisine<input name="cuisine" placeholder="South Indian" maxLength={60}/></label>
      <label>Price limit (₹)<input name="max_price" type="number" min="1" max={profile.budget} placeholder={String(profile.budget)}/></label>
      <label>Minimum rating<input name="min_rating" type="number" min="0" step="0.1" max="5" placeholder="4.0"/></label>
      <label>Arrives within (min)<input name="max_eta" type="number" min="1" max="10000" placeholder="30"/></label>
      <button className={action}>Search restaurants</button>
    </form>
    {id && <button className="mb-4 cursor-pointer underline" onClick={()=>setId('')}>← Back to results</button>}
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading…</p> : <>
      <p className="mb-4 text-sm">{data.warning || (data.eta_basis==='delivery_pin' ? 'ETAs use your delivery coordinates.' : 'Approximate ETAs use the city average. Add coordinates to refine them.')} · Up to ₹{data.max_price} per dish</p>
      {data.restaurant && <h3 className="mb-4 text-2xl">{data.restaurant.name} · {data.restaurant.is_open ? 'Open' : 'Closed'}</h3>}
      <div className="grid gap-4 sm:grid-cols-2">
        {data.restaurants?.map(r=><button key={r.id} onClick={()=>setId(r.id)}
          className="cursor-pointer rounded-2xl border border-black/10 bg-white p-5 text-left hover:border-orange-700">
          <span className="text-sm text-orange-800">{r.cuisine} · ★ {r.rating}</span>
          <strong className="my-2 block text-xl">{r.name}</strong>
          {r.matching_dishes} matches · from ₹{r.min_price} · fastest {r.fastest_eta} min
          <span className="mt-3 block font-semibold">View menu →</span>
        </button>)}
        {data.dishes?.map(d=><article key={d.id} className="rounded-2xl bg-white p-5">
          <h4 className="text-lg font-semibold">{d.name} · ₹{d.price}</h4>
          <p>{d.veg_type} · Spice {d.spice_level}/5 · {d.eta_minutes} min</p>
          <p className="mt-2 text-sm">Listed allergens: {d.allergens.join(', ') || 'none listed'}</p>
        </article>)}
      </div>
      {!(data.dishes ?? data.restaurants).length && !data.warning && <p>No matches for these preferences and filters.</p>}
    </>}
  </section>
}
