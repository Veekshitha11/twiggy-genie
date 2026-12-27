import React, { useState } from 'react'
export default function DishCard({ group, add }) {
  const [choice, choose] = useState('')
  const d = group.options.find((x) => x.id === choice) ?? group.options[0]
  return (
    <article className="card dish">
      <div className="pair">
        <small>
          {d.veg_type} {d.jain_friendly ? ' · Jain-friendly' : ''}
        </small>
        <small>★ {d.rating}</small>
      </div>
      <strong>{group.name}</strong>
      {group.options.length > 1 ? (
        <select
          aria-label={'Options for ' + group.name}
          value={d.id}
          onChange={(e) => choose(e.target.value)}
        >
          {group.options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name.slice(group.name.length).replace(/[()]/g, '').trim() ||
                'Standard'}{' '}
              · ₹{x.price} · {x.eta_minutes} min · Spice {x.spice_level} · ★{' '}
              {x.rating}
            </option>
          ))}
        </select>
      ) : (
        <small>
          {d.name.slice(group.name.length)} {d.eta_minutes} min · Spice{' '}
          {d.spice_level}/5
        </small>
      )}
      <small>
        Allergens:{' '}
        {d.allergens.map((a) => a.replaceAll('_', ' ')).join(', ') ||
          'none listed'}
      </small>
      <div className="pair">
        <strong>₹{d.price}</strong>
        {add && (
          <button
            className="addDish"
            aria-label={'Add ' + d.name}
            onClick={() => add(d.id)}
          >
            + Add
          </button>
        )}
      </div>
    </article>
  )
}
