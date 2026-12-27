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
import { recordVoice } from './recordVoice.js'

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
  return ['Weather suggestions', meal, 'Spicy veg under ₹300', 'My usual', 'Track order']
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
function Bill({ cart, hi }) {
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
        <strong>{hi?'कुल':'Total'} ₹{cart.total}</strong>
        <span>~{cart.eta_minutes} {hi?'मिनट':'min'}</span>
      </div>
      <small>{[cart.address, cart.city].filter(Boolean).join(', ')}</small>
      <small>{hi?'सिम्युलेशन · कोई भुगतान नहीं':'Simulation · No payment'}</small>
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
  const [whisper, setWhisper] = useState(false)
  const [phase, setPhase] = useState('')
  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return
    const controller = new AbortController()
    fetch('/api/voice', { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => setWhisper(Boolean(data?.whisper)))
      .catch(() => {})
    return () => controller.abort()
  }, [])
  const dictationHint = /Windows/i.test(navigator.userAgent)
    ? 'Click the message box and press Windows + H for Windows voice typing.'
    : 'Try the microphone on your keyboard or type your message.'
  const canSpeak = !!window.speechSynthesis && !!window.SpeechSynthesisUtterance
  const readEnabled = useRef(false)
  const speech = useRef(null)
  const playback = useRef(0)
  function silence() {
    playback.current++
    speech.current = null
    window.speechSynthesis?.cancel()
  }
  function abortInput() {
    const rec = recognizer.current
    recognizer.current = null
    rec?.abort()
  }
  function resetAudio() {
    abortInput()
    setListening(false)
    silence()
  }
  useEffect(() => () => {
    abortInput()
    silence()
  }, [])
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = turns.length ? log.current.scrollHeight : 0
  }, [turns, open, busy, cart, notice, listening])
  function speak(result) {
    const cart = result.cart
    const hi=result.lang==='hi'
    const summary = cart ? [
      cart.restaurant,
      ...cart.items.map(i => i.quantity + (hi?' गुना ':' times ') + i.name),
      hi?'कुल '+cart.total+' रुपये':'Total ' + cart.total + ' rupees',
      hi?'लगभग '+cart.eta_minutes+' मिनट':'About ' + cart.eta_minutes + ' minutes',
    ].join('. ') + '. ' : ''
    try {
      const utterance = new SpeechSynthesisUtterance(summary + result.text)
      utterance.lang = hi?'hi-IN':'en-IN'
      speech.current = utterance
      utterance.onerror = () => {
        if (speech.current === utterance)
          setNotice('Could not read this reply aloud. The text is available above.')
      }
      window.speechSynthesis.speak(utterance)
    } catch {
      setNotice('Read-aloud unavailable. The text is available above.')
    }
  }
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
    if (recognizer.current) {
      try { recognizer.current.stop() } catch { resetAudio() }
      return
    }
    silence()
    setNotice('')
    if (whisper) {
      setListening(true)
      setPhase('Waiting for microphone permission…')
      recognizer.current = recordVoice(setPhase, result => {
        recognizer.current = null
        setListening(false)
        if (result.error) return setNotice(result.error + ' ' + dictationHint)
        const next = (text.trimEnd() + ' ' + result.text).trim()
        if (next.length > 600) return setNotice('That message is too long. Try a shorter phrase.')
        setText(next)
        setNotice('Whisper transcript ready. Review your message before sending.')
      })
      return
    }
    try {
      const rec = new Recognition()
      recognizer.current = rec
      rec.lang = 'en-IN'
      rec.continuous = false
      rec.interimResults = true
      let received = false
      let heardSpeech = false
      let partial = ''
      const noText = () => (heardSpeech
        ? 'Speech detected, but the browser returned no text. '
        : 'No speech detected. Check your default microphone. ') + dictationHint
      rec.onspeechstart = () => {
        if (recognizer.current === rec) heardSpeech = true
      }
      function draft(transcript, provisional = false) {
        if (recognizer.current !== rec || received || !transcript) return
        received = true
        if ((text.trimEnd() + ' ' + transcript).trim().length > 600) {
          setNotice('That message is too long. Try a shorter phrase.')
          return
        }
        setText((text.trimEnd() + ' ' + transcript).trim())
        setNotice(provisional
          ? 'Partial transcript. Check the words before sending.'
          : 'Review your message before sending.')
      }
      rec.onresult = e => {
        if (recognizer.current !== rec || received) return
        const results = Array.from(e.results ?? [])
        partial = results.map(r => r[0]?.transcript?.trim()).filter(Boolean).join(' ')
        if (!partial) return
        heardSpeech = true
        if (results.every(r => r.isFinal !== false)) draft(partial)
      }
      rec.onerror = e => {
        if (recognizer.current !== rec) return
        recognizer.current = null
        setListening(false)
        const messages = {
          'not-allowed': 'Microphone permission denied. Allow access or type instead.',
          'service-not-allowed': 'Voice input is blocked by your browser. Type instead.',
          'no-speech': noText(),
          'language-not-supported': 'Indian English recognition is unavailable. ' + dictationHint,
          'audio-capture': 'No microphone available. Type instead.',
          network: 'Speech service unavailable. Check your connection. ' + dictationHint,
        }
        setNotice(messages[e.error] || 'Voice input unavailable. Type instead.')
      }
      rec.onend = () => {
        if (recognizer.current !== rec) return
        if (!received && partial) draft(partial, true)
        recognizer.current = null
        setListening(false)
        if (!received) setNotice(noText())
      }
      rec.start()
      if (recognizer.current === rec) setListening(true)
    } catch {
      recognizer.current = null
      setListening(false)
      setNotice('Microphone unavailable. Type instead.')
    }
  }
  async function send(message) {
    const msg = message.trim()
    if (!msg || busy || recognizer.current) return
    resetAudio()
    const version = playback.current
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
      if (readEnabled.current && version === playback.current && dialog.current?.open)
        speak(item.result)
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
          resetAudio()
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
                resetAudio()
                setText('')
                setTurns([])
                thread.current = crypto.randomUUID()
                setNotice('Chat reset. Your cart is unchanged.')
              }}
            >
              <RefreshCw size={17} />
            </button>
            {canSpeak && (
              <button
                aria-label="Read replies aloud"
                aria-pressed={voice}
                onClick={() => {
                  readEnabled.current = !voice
                  setVoice(!voice)
                  silence()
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
                    <button key={x} disabled={listening} onClick={() => send(x)}>
                      {x}
                    </button>
                  ))}
                </div>
                <small>
                  Messages may be sent to Gemini or Groq. Leave out personal details.
                  {!whisper && ' Dictation may use the browser speech service.'}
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
                {t.result?.cart && <Bill cart={t.result.cart} hi={t.result.lang==='hi'} />}
                {t.result?.order && open && <Tracker order={t.result.order} />}
                {t.result?.weatherSource && <small><a href="https://open-meteo.com/" target="_blank" rel="noreferrer">{t.result.lang==='hi'?'मौसम':'Weather'} · Open-Meteo</a></small>}
                <p aria-live="polite">
                  {t.answer || describe[t.tools.at(-1)] || 'Thinking…'}
                </p>
              </section>
            ))}
            {last?.choice && !busy && <div className="quick">
              {(last.lang==='hi'?['वही','दूसरा']:['Same restaurant','Different restaurant']).map(x=><button key={x} disabled={listening} onClick={()=>send(x)}>{x}</button>)}
            </div>}
            {last?.kind === 'preview' && !busy && (
              <div className="quick">
                <button disabled={listening} onClick={() => send(last.lang==='hi'?'हाँ':'yes')}>
                  {last.lang==='hi'?(last.cart.second_check?'हाँ, फिर से पुष्टि करें':'हाँ, पुष्टि करें'):last.cart.second_check
                    ? 'Yes, confirm again'
                    : 'Yes, confirm'}
                </button>
                <button disabled={listening} onClick={() => send(last.lang==='hi'?'नहीं':'no')}>{last.lang==='hi'?'नहीं, कार्ट रखें':'No, keep cart'}</button>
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
                <button disabled={busy || listening} onClick={() => send('review cart')}>
                  Review
                </button>
              </div>
            )}
            {whisper && !listening && <small>Mic audio goes to Groq Whisper. Review before sending.</small>}
            {!whisper && !Recognition && !notice && <small role="status">{dictationHint}</small>}
            {(listening || notice) && (
              <small role="status">{listening ? (whisper ? phase : 'Listening… Tap the microphone to stop.') : notice}</small>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                send(text)
              }}
            >
              {(whisper || Recognition) && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={listening ? 'Stop dictation' : 'Dictate message'}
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
                  listening ? 'Listening…' : 'Message Genie'
                }
                value={text}
                maxLength={600}
                onChange={(e) => {
                  if (recognizer.current) resetAudio()
                  setNotice('')
                  setText(e.target.value)
                }}
              />
              <button aria-label="Send message" disabled={busy || listening || !text.trim()}>
                <ArrowUp size={20} />
              </button>
            </form>
          </div>
        </div>
      </dialog>
    </>
  )
}
