import React, { useEffect, useState } from 'react'
import {
  Clock3,
  Star,
  SlidersHorizontal,
  ArrowLeft,
  ChevronRight,
} from 'lucide-react'
import { Art, cuisines } from './Art'

export default function Browse({ profile, filter, reset, city, addDish }) {
  const [id, setId] = useState('')
  const [data, setData] = useState(null)
  const [extra, setExtra] = useState({})
  const [error, setError] = useState('')
  const query = new URLSearchParams({ ...filter, ...extra }).toString()
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError('')
    const base =
      '/api/restaurants' +
      (city === profile.city ? '' : '/explore/' + encodeURIComponent(city))
    fetch(base + (id ? '/' + id + '/menu' : '') + '?' + query, {
      signal: controller.signal,
    })
      .then(async (r) => {
        const value = await r.json()
        if (!r.ok) throw new Error(value.error)
        if (!controller.signal.aborted) setData(value)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [id, query, city, profile.city])
  function apply(e) {
    e.preventDefault()
    setExtra(
      Object.fromEntries(
        [...new FormData(e.currentTarget)].filter(([, v]) => v),
      ),
    )
    e.currentTarget.closest('details').open = false
  }
  function change(next) {
    setId(next)
    document.getElementById('results').scrollIntoView({ block: 'start' })
  }
  return (
    <section id="results">
      {id && (
        <button className="back" onClick={() => change('')}>
          <ArrowLeft size={17} /> All results
        </button>
      )}
      <div className="heading">
        <h2>
          {id
            ? data?.restaurant?.name || 'Menu'
            : filter.q
              ? 'Results for “' + filter.q + '”'
              : (filter.cuisine || 'Restaurants') + ' in ' + city}
        </h2>
        {!id && (
          <details>
            <summary>
              <SlidersHorizontal size={16} /> Filters{' '}
              {Object.keys(extra).length || ''}
            </summary>
            <form onSubmit={apply} className="account filters">
              <label>
                Max price (₹)
                <input
                  name="max_price"
                  type="number"
                  min="1"
                  max={profile.budget}
                  placeholder={String(profile.budget)}
                />
              </label>
              <label>
                Minimum rating
                <input
                  name="min_rating"
                  type="number"
                  min="0"
                  max="5"
                  step=".1"
                />
              </label>
              <label>
                Max minutes
                <input name="max_eta" type="number" min="1" max="10000" />
              </label>
              <label>
                Diet
                <select name="veg">
                  <option value="">My profile</option>
                  <option value="true">Veg only</option>
                </select>
              </label>
              <button className="dark">Apply</button>
              <button
                type="button"
                onClick={() => {
                  setExtra({})
                  document.querySelector('.filters')?.reset()
                  reset()
                }}
              >
                Clear all
              </button>
            </form>
          </details>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Finding matches…</p>
      ) : (
        <>
          <p className="meta">
            {data.warning ||
              (data.eta_basis === 'delivery_pin'
                ? 'Delivery pin estimates'
                : 'Approximate city estimates')}{' '}
            · Up to ₹{data.max_price} per dish{' '}
            {data.restaurant && !data.restaurant.is_open && '· Closed'}
          </p>
          <div className="cards">
            {data.restaurants?.map((r) => (
              <button key={r.id} className="card" onClick={() => change(r.id)}>
                <Art index={cuisines.indexOf(r.cuisine)} />
                <span>
                  <small>
                    {r.cuisine}{' '}
                    <b>
                      <Star size={12} fill="currentColor" />
                      {r.rating}
                    </b>
                  </small>
                  <strong>{r.name}</strong>
                  <small>
                    <Clock3 size={14} />
                    {r.fastest_eta} min · From ₹{r.min_price}
                  </small>
                </span>
                <ChevronRight size={17} />
              </button>
            ))}
            {data.dishes?.map((d) => (
              <article key={d.id} className="card">
                <span>
                  <small>
                    {d.veg_type} · Spice {d.spice_level}/5 · {d.eta_minutes} min
                  </small>
                  <strong>
                    {d.name} · ₹{d.price}
                  </strong>
                  <small>
                    Allergens:{' '}
                    {d.allergens
                      .map((a) => a.replaceAll('_', ' '))
                      .join(', ') || 'none listed'}
                  </small>
                </span>
                {city === profile.city && data.restaurant.is_open && (
                  <button
                    className="addDish"
                    aria-label={'Add ' + d.name}
                    onClick={() => addDish(d.id)}
                  >
                    + Add
                  </button>
                )}
              </article>
            ))}
          </div>
          {!(data.dishes ?? data.restaurants).length && (
            <p>
              No matches.{' '}
              <button
                className="underline"
                onClick={() => {
                  setId('')
                  setExtra({})
                  document.querySelector('.filters')?.reset()
                  reset()
                }}
              >
                Clear search and filters
              </button>
            </p>
          )}
        </>
      )}
    </section>
  )
}
