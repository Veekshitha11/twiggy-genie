import Genie from './Genie'
import Group from './Group'
import Cart from './Cart'
import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Sparkles,
  MapPin,
  UserRound,
  X,
  Search,
  ArrowRight,
  ChevronDown,
} from 'lucide-react'
import '@fontsource-variable/plus-jakarta-sans'
import Account, { api } from './Account'
import Browse from './Browse'
import './style.css'

import { Art, cuisines } from './Art'
const places = {
  Delhi: [0, 'India Gate', 'Chole bhature', 'Dilli ki galiyan'],
  Mumbai: [1, 'Gateway of India', 'Vada pav', 'Along the waterfront'],
  Bengaluru: [2, 'Vidhana Soudha', 'Masala dosa', 'The Garden City'],
  Hyderabad: [3, 'Charminar', 'Biryani', 'The City of Pearls'],
  Chennai: [4, 'Kapaleeshwarar Temple', 'Idli sambar', 'The Coromandel Coast'],
  Pune: [5, 'Shaniwar Wada', 'Misal pav', 'The heart of the Deccan'],
}
function App() {
  const [invite,setInvite]=useState(()=>location.hash.match(/^#group=([a-f0-9]{48})$/)?.[1])
  useEffect(()=>{
    function change(){setInvite(location.hash.match(/^#group=([a-f0-9]{48})$/)?.[1])}
    window.addEventListener('hashchange',change)
    return ()=>window.removeEventListener('hashchange',change)
  },[])
  const [user, setUser] = useState(null)
  const [mode, setMode] = useState('')
  const [term, setTerm] = useState('')
  const [filter, setFilter] = useState({})
  const [cities, setCities] = useState([])
  const [error, setError] = useState('')
  const [selected, choose] = useState('')
  const city = selected || user?.city || 'Bengaluru'
  const [index, landmark, dish, tag] = places[city]
  const preview = user && city !== user.city
  function visit(name) {
    choose(name)
    setTerm('')
    setFilter({})
  }
  const cart = useRef()
  const dialog = useRef()
  useEffect(() => {
    api('profile')
      .then(setUser)
      .catch((e) => setError(e.message))
    api('catalog/summary')
      .then(setCities)
      .catch(() => setError('Could not load cities.'))
  }, [])
  useEffect(() => {
    if (mode) dialog.current.showModal()
  }, [mode])
  function finish(p) {
    if (user || !p) choose('')
    setUser(p)
    if (!p) {
      setFilter({})
      setTerm('')
    }
    dialog.current.close()
    setMode('')
    setError('')
  }
  function search(next) {
    setFilter(next)
    if (!user) setMode('login')
  }
  return (
    <>
      {invite&&<div className="groupInvite">{user?<Group key={invite} invite={invite} onExit={()=>{location.hash=''}}/>:<button onClick={()=>setMode('login')}>Sign in to join the group order</button>}</div>}
      <header>
        <div className="wrap nav">
          <a href="/" className="brand">
            <i>
              <Sparkles size={23} />
            </i>
            Twiggy <span>Genie</span>
          </a>
          <label className="location">
            <MapPin size={17} />
            {city}
            <ChevronDown size={16} />
            <select
              aria-label="Explore a city"
              value={city}
              onChange={(e) => visit(e.target.value)}
            >
              {Object.keys(places)
                .sort()
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </select>
          </label>
          <div className="grow" />
          {!user && (
            <button className="join" onClick={() => setMode('signup')}>
              Create account
            </button>
          )}
          <button
            className="dark"
            onClick={() => setMode(user ? 'profile' : 'login')}
          >
            <UserRound size={17} />
            {user ? 'Profile' : 'Sign in'}
          </button>
        </div>
      </header>
      <main>
        {error && <p role="alert">{error}</p>}
        <section className="hero">
          <div
            className="postcard"
            key={city}
            role="img"
            aria-label={landmark + ' and ' + dish}
            style={{
              backgroundPosition:
                (index % 2) * 100 + '% ' + Math.floor(index / 2) * 50 + '%',
            }}
          />
          <div className="copy">
            <div className="eyebrow">
              <Sparkles size={15} />
              {tag}
            </div>
            <h1>
              Taste <em>{city}</em>
            </h1>
            <p className="caption">
              <MapPin size={15} />
              {landmark} <span>✦</span> {dish}
            </p>
            <form
              className="search"
              onSubmit={(e) => {
                e.preventDefault()
                search({ q: term.trim() })
              }}
            >
              <Search size={22} />
              <input
                aria-label="Search dishes or restaurants"
                type="search"
                maxLength={100}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Search dishes or restaurants"
              />
              <button aria-label="Search">
                <span>Search</span>
                <ArrowRight size={19} />
              </button>
            </form>
          </div>
        </section>
        <div className="wrap content">
          {preview && (
            <div className="preview">
              Exploring {city}. Delivery is still set to {user.city}.{' '}
              <button onClick={() => visit(user.city)}>
                Back to {user.city}
              </button>
            </div>
          )}
          <div className="heading">
            <h2>Browse by cuisine</h2>
            {filter.cuisine && (
              <button onClick={() => search({})}>
                Clear cuisine <X size={16} />
              </button>
            )}
          </div>
          <div className="categories">
            {cuisines.map((c, i) => (
              <button
                key={c}
                aria-pressed={filter.cuisine === c}
                onClick={() => {
                  setTerm('')
                  search(filter.cuisine === c ? {} : { cuisine: c })
                }}
              >
                <Art index={i} />
                {c}
              </button>
            ))}
          </div>
          {user ? (
            <Browse
              key={JSON.stringify([user, filter, city])}
              addDish={(id) => cart.current.add(id)}
              profile={user}
              city={city}
              filter={filter}
              reset={() => {
                setTerm('')
                search({})
              }}
            />
          ) : (
            <section className="cities">
              <h2>Where we deliver</h2>
              <div>
                {cities.map((c) => (
                  <button
                    key={c.city}
                    aria-pressed={city === c.city}
                    onClick={() => visit(c.city)}
                  >
                    <MapPin size={16} />
                    {c.city}
                  </button>
                ))}
              </div>
              <p>Sign in to see menus for your city, diet and budget.</p>
            </section>
          )}
        </div>
      </main>
      {user && !preview && (
        <Genie
          key={JSON.stringify(user)}
          city={user.city}
          sync={() => cart.current?.refresh()}
        />
      )}
      {user && <Cart key={JSON.stringify(user)} ref={cart} />}
      <dialog
        ref={dialog}
        aria-label="Account"
        onClose={() => setMode('')}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close()
        }}
      >
        <div className="sheet">
          <button
            className="close"
            aria-label="Close"
            onClick={() => dialog.current.close()}
          >
            <X />
          </button>
          {mode && (
            <Account
              current={user}
              city={city}
              initial={mode}
              finish={finish}
            />
          )}
        </div>
      </dialog>
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
