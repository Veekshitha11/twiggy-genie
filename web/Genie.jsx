import React, { useEffect, useRef, useState } from 'react'
import {
  Sparkles,
  X,
  ArrowUp,
  Mic,
  Volume2,
  VolumeX,
  RefreshCw,
} from 'lucide-react'
import { api } from './Account'
import './genie.css'

function examples() {
  const hour =
    (new Date().getUTCHours() +
      5 +
      (new Date().getUTCMinutes() >= 30 ? 1 : 0)) %
    24
  const meal =
    hour < 11
      ? 'Breakfast under ₹250'
      : hour < 16
        ? 'Veg lunch under ₹350'
        : hour < 19
          ? 'Street food under ₹250'
          : 'Mild dinner under ₹400'
  return [meal, 'Spicy veg under ₹300', 'My usual', 'Track order']
}
const describe = {
  search_restaurants: 'Finding restaurants',
  get_menu: 'Checking menu',
  view_cart: 'Reading cart',
  add_to_cart: 'Editing cart',
  preview_order: 'Preparing preview',
  place_order: 'Checking approval',
  track_order: 'Tracking order',
  cancel_order: 'Cancelling order',
}
function Tracker({ order }) {
  const [status, setStatus] = useState(order.status)
  useEffect(() => {
    if (['DELIVERED', 'CANCELLED'].includes(order.status)) return
    const source = new EventSource('/api/chat/status/' + order.order_id)
    source.onmessage = (e) => {
      const value = JSON.parse(e.data).status
      setStatus(value)
      if (['CANCELLED', 'DELIVERED'].includes(value)) source.close()
    }
    return () => source.close()
  }, [order.order_id, order.status])
  return (
    <div className="bill" aria-live="polite">
      <b>
        {order.restaurant} · ₹{order.total}
      </b>
      {status.replaceAll('_', ' ')}
    </div>
  )
}
function Bill({ cart }) {
  return (
    <div className="bill">
      <strong>{cart.restaurant}</strong>
      {cart.items.map((i) => (
        <div className="pair" key={i.dish_id}>
          <span>
            {i.quantity} × {i.name}
          </span>
          ₹{i.quantity * i.price}
        </div>
      ))}
      <div className="pair">
        <strong>Total ₹{cart.total}</strong>
        <span>~{cart.eta_minutes} min</span>
      </div>
      <small>{[cart.address, cart.city].filter(Boolean).join(', ')}</small>
      <small>Simulation · No payment</small>
    </div>
  )
}
export default function Genie({ city, sync }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [text, setText] = useState('')
  const [turns, setTurns] = useState([]),
    [voice, setVoice] = useState(false),
    [listening, setListening] = useState(false)
  const [notice, setNotice] = useState(''),
    [cart, setCart] = useState(null)
  const thread = useRef(crypto.randomUUID()),
    log = useRef(),
    recognizer = useRef(),
    input = useRef(),
    dialog = useRef()
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  useEffect(
    () => () => {
      recognizer.current?.abort()
      window.speechSynthesis?.cancel()
    },
    [],
  )
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, open])
  async function refresh() {
    try {
      setCart(await api('cart'))
      await sync()
    } catch {
      setNotice('Reopen the cart to refresh.')
    }
  }
  function start() {
    dialog.current.showModal()
    setOpen(true)
    refresh()
    input.current?.focus()
  }
  function listen() {
    if (listening) {
      recognizer.current?.stop()
      return
    }
    const rec = new Recognition()
    recognizer.current = rec
    rec.lang = 'en-IN'
    rec.onresult = (e) => setText(e.results[0][0].transcript)
    rec.onerror = () =>
      setNotice('Voice input unavailable. Type your request instead.')
    rec.onend = () => setListening(false)
    setNotice('')
    try {
      rec.start()
      setListening(true)
    } catch {
      setNotice('Microphone unavailable.')
    }
  }
  async function send(message) {
    const msg = message.trim()
    if (!msg || busy) return
    setText('')
    setBusy(true)
    setNotice('')
    const item = { question: msg, tools: [], answer: '' }
    const redraw = () => setTurns((old) => [...old.slice(0, -1), { ...item }])
    setTurns((old) => [...old.slice(-29), item])
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ thread: thread.current, message: msg }),
      })
      if (!r.ok)
        throw Error(
          r.status === 401
            ? 'Sign in again.'
            : r.status === 429
              ? 'Please wait a minute.'
              : 'Could not send this request.',
        )
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const lines = (buffer + value).split('\n')
        buffer = lines.pop()
        for (const line of lines) {
          if (!line) continue
          const e = JSON.parse(line)
          if (e.type === 'engine')
            item.engine = e.reason ? e.name + ' (' + e.reason + ')' : e.name
          if (e.type === 'tool') item.tools = [...item.tools, e.name]
          if (e.type === 'delta') item.answer += e.text
          if (e.type === 'result') {
            item.answer = e.text
            item.result = e
          }
          redraw()
        }
      }
      if (!item.result)
        throw Error(
          'Connection interrupted. Check your cart and recent orders before retrying.',
        )
      if (voice && dialog.current?.open)
        window.speechSynthesis?.speak(new SpeechSynthesisUtterance(item.answer))
    } catch (e) {
      item.answer = e.message
      redraw()
    } finally {
      await refresh()
      setBusy(false)
      input.current?.focus()
    }
  }
  const last = turns.at(-1)?.result
  return (
    <>
      <button className="askGenie" onClick={start}>
        <Sparkles size={18} />
        Ask Genie
      </button>
      <dialog
        ref={dialog}
        className="geniePanel"
        aria-label="Genie food assistant"
        onClose={() => {
          setOpen(false)
          recognizer.current?.abort()
          window.speechSynthesis?.cancel()
        }}
      >
        <div className="genieLayout">
          <header>
            <Sparkles size={23} />
            <div>
              <strong>Twiggy Genie</strong>
              <small>{city} · Food assistant</small>
            </div>
            <button
              disabled={busy}
              aria-label="New conversation"
              title="New conversation"
              onClick={() => {
                setTurns([])
                thread.current = crypto.randomUUID()
                setNotice('Chat reset. Your cart is unchanged.')
              }}
            >
              <RefreshCw size={17} />
            </button>
            {'speechSynthesis' in window && (
              <button
                aria-label="Read replies aloud"
                aria-pressed={voice}
                onClick={() => {
                  setVoice(!voice)
                  window.speechSynthesis.cancel()
                }}
              >
                {voice ? <Volume2 size={19} /> : <VolumeX size={19} />}
              </button>
            )}
            <button
              aria-label="Close Genie"
              onClick={() => dialog.current.close()}
            >
              <X size={22} />
            </button>
          </header>
          <div ref={log} className="thread">
            {!turns.length && (
              <>
                <h2>What sounds good?</h2>
                <p>
                  Tell me a dish, budget or delivery time. I’ll check your
                  preferences and show the cart before you confirm.
                </p>
                <div className="quick">
                  {examples().map((x) => (
                    <button key={x} onClick={() => send(x)}>
                      {x}
                    </button>
                  ))}
                </div>
                <small>
                  Messages may be sent to Gemini. Leave out personal details.
                  Voice input may use your browser’s speech service.
                </small>
              </>
            )}
            {turns.map((t, i) => (
              <section key={i}>
                <p className="question">{t.question}</p>
                {!!t.tools.length && (
                  <details>
                    <summary>
                      {t.engine && t.engine + ' · '}
                      {t.tools.length} tool call{t.tools.length === 1 ? '' : 's'}
                    </summary>
                    {t.tools.map((name, j) => (
                      <small key={j}>
                        {describe[name]} · {name}
                      </small>
                    ))}
                  </details>
                )}
                {t.result?.cart && <Bill cart={t.result.cart} />}
                {t.result?.order && open && <Tracker order={t.result.order} />}
                <p aria-live="polite">
                  {t.answer || describe[t.tools.at(-1)] || 'Thinking…'}
                </p>
              </section>
            ))}
            {last?.kind === 'preview' && !busy && (
              <div className="quick">
                <button onClick={() => send('yes')}>
                  {last.cart.second_check
                    ? 'Yes, confirm again'
                    : 'Yes, confirm'}
                </button>
                <button onClick={() => send('no')}>No, keep cart</button>
              </div>
            )}
          </div>
          <div className="composer">
            {cart?.items?.length > 0 && (
              <div className="pair">
                <small>
                  Cart · {cart.items.reduce((n, i) => n + i.quantity, 0)}
                  · ₹{cart.total}
                </small>
                <button disabled={busy} onClick={() => send('review cart')}>
                  Review
                </button>
              </div>
            )}
            {notice && <small role="status">{notice}</small>}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                send(text)
              }}
            >
              {Recognition && (
                <button
                  type="button"
                  aria-label="Dictate message"
                  aria-pressed={listening}
                  onClick={listen}
                >
                  <Mic size={19} />
                </button>
              )}
              <input
                ref={input}
                aria-label="Message Genie"
                placeholder={
                  listening ? 'Listening…' : 'Ask for a dish or edit your cart'
                }
                value={text}
                maxLength={600}
                onChange={(e) => setText(e.target.value)}
              />
              <button aria-label="Send message" disabled={busy || !text.trim()}>
                <ArrowUp size={20} />
              </button>
            </form>
          </div>
        </div>
      </dialog>
    </>
  )
}
