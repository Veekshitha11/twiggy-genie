import React, { useState } from 'react'

export async function api(path, body, method = 'POST') {
  const response = await fetch('/api/' + path, {
    method: body ? method : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!body && response.status === 401) return null
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Please try again.')
  return result
}

export default function Account({ current, initial, finish, city }) {
  const [mode, setMode] = useState(initial)
  const profile = current
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const show = finish
  const login = mode === 'login'
  const signed = mode === 'profile'
  async function submit(event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const { email, password, ...prefs } = fields
    if (!login) {
      prefs.address = prefs.address.trim()
      if (!prefs.address) {
        setNotice('Enter a delivery address.')
        return
      }
      if (Boolean(prefs.lat) !== Boolean(prefs.lng)) {
        setNotice('Enter both coordinates or leave both blank.')
        return
      }
      if (prefs.lat)
        prefs.delivery = { lat: Number(prefs.lat), lng: Number(prefs.lng) }
      delete prefs.lat
      delete prefs.lng
      prefs.budget = Number(prefs.budget)
      prefs.allergens = prefs.allergens
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    }
    setBusy(true)
    setNotice('')
    try {
      if (signed) {
        show(await api('profile', prefs, 'PUT'))
        setNotice('Preferences saved.')
      } else {
        await api(
          'auth/' + mode,
          login ? { email, password } : { email, password, profile: prefs },
        )
        const current = await api('profile')
        if (!current) throw new Error('Please enable cookies to sign in.')
        show(current)
      }
    } catch (e) {
      setNotice(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function switchMode() {
    setNotice('')
    if (!signed) return setMode(login ? 'signup' : 'login')
    setBusy(true)
    try {
      await api('auth/logout', {})
      show(null)
    } catch (e) {
      if (e.message === 'Sign in again.') show(null)
      else setNotice(e.message)
    } finally {
      setBusy(false)
    }
  }
  if (mode === 'loading') return <p role="status">Checking your session…</p>
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-extrabold">
          {signed
            ? 'Your food preferences'
            : login
              ? 'Welcome back'
              : 'Create an account'}
        </h2>
        <button
          disabled={busy}
          onClick={switchMode}
          className="cursor-pointer font-semibold text-orange-800 underline underline-offset-4"
        >
          {signed ? 'Sign out' : login ? 'Create account' : 'Sign in'}
        </button>
      </div>
      <form
        key={mode}
        onSubmit={submit}
        className="account mt-6 grid gap-5 sm:grid-cols-2"
      >
        {!signed && (
          <>
            <label>
              Email
              <input required autoComplete="email" type="email" name="email" />
            </label>
            <label>
              Password · 12 characters minimum
              <input
                required
                minLength={12}
                maxLength={256}
                type="password"
                name="password"
                autoComplete={login ? 'current-password' : 'new-password'}
              />
            </label>
          </>
        )}
        {!login && (
          <>
            <label>
              City
              <select name="city" defaultValue={profile?.city ?? city}>
                {[
                  'Bengaluru',
                  'Chennai',
                  'Delhi',
                  'Hyderabad',
                  'Mumbai',
                  'Pune',
                ].map((city) => (
                  <option key={city}>{city}</option>
                ))}
              </select>
            </label>
            <label>
              Delivery address
              <input
                name="address"
                autoComplete="street-address"
                required
                maxLength={300}
                defaultValue={profile?.address}
              />
            </label>
            <label>
              Delivery latitude (optional)
              <input
                type="number"
                name="lat"
                min="-90"
                max="90"
                step="any"
                defaultValue={profile?.delivery?.lat}
              />
            </label>
            <label>
              Delivery longitude (optional)
              <input
                type="number"
                name="lng"
                min="-180"
                max="180"
                step="any"
                defaultValue={profile?.delivery?.lng}
              />
            </label>
            <label>
              Diet
              <select name="diet" defaultValue={profile?.diet}>
                <option value="veg">Vegetarian</option>
                <option value="nonveg">Non-vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
              </select>
            </label>
            <label>
              Default budget (₹)
              <input
                required
                type="number"
                name="budget"
                min="1"
                max="1000000"
                defaultValue={profile?.budget ?? 500}
              />
            </label>
            <label className="sm:col-span-2">
              Allergens · separate with commas
              <input
                name="allergens"
                placeholder="peanut, dairy, gluten"
                defaultValue={profile?.allergens.join(', ')}
              />
            </label>
          </>
        )}
        <button
          className="cursor-pointer justify-self-start rounded-full bg-orange-700 px-7 py-3 font-semibold text-white disabled:opacity-60"
          disabled={busy}
        >
          {busy
            ? 'Please wait…'
            : signed
              ? 'Save preferences'
              : login
                ? 'Sign in'
                : 'Create account'}
        </button>
        <p role="status" className="self-center text-orange-800">
          {notice}
        </p>
      </form>
    </section>
  )
}


