import Account from './Account.jsx'
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

function CityGuide() {
  const [cities, setCities] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/catalog/summary')
      .then(response => {
        if (!response.ok) throw new Error('Catalog unavailable')
        return response.json()
      })
      .then(setCities)
      .catch(() => setFailed(true))
  }, [])

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between border-b border-black/15 pb-6">
        <strong className="text-2xl tracking-tight">Twiggy <span className="text-orange-700">Genie</span></strong>
        <span className="text-sm">City guide</span>
      </header>
      <Account />
      <h1 className="mt-16 mb-8 font-serif text-5xl sm:text-7xl">Explore the menu</h1>
      {failed ? <p role="alert">Couldn’t load the catalog. Refresh to retry.</p>
        : !cities ? <p>Loading cities…</p>
        : <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cities.map(({ city, restaurants, dishes }, index) => (
            <li key={city} className="rounded-2xl border border-black/10 bg-white p-6">
              <span className="font-mono text-sm text-orange-700">0{index + 1}</span>
              <h2 className="mt-8 text-2xl font-semibold">{city}</h2>
              <p className="mt-1 text-sm">{restaurants} restaurants · {dishes} dishes</p>
            </li>
          ))}
        </ul>}
    </main>
  )
}

createRoot(document.getElementById('root')).render(<CityGuide />)
