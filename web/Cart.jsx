import React, { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ShoppingBag, X, Minus, Plus, Trash2 } from 'lucide-react'
import { api } from './Account'
import './cart.css'
import Group from './Group'

const empty = { items: [], total: 0 }
const stages = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
]

export default function Cart({ ref }) {
  const drawer = useRef()
  const [cart, setCart] = useState(empty)
  const [history, setHistory] = useState([])
  const [tab, setTab] = useState('cart')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cancel, setCancel] = useState(null)
  const pending = useRef(false)
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0)

  useEffect(() => {
    let active = true
    if (!open)
      api('cart')
        .then((value) => {
          if (active && value) setCart(value)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [open])

  useEffect(() => {
    if (!open || tab !== 'orders' || busy) return
    let active = true,
      timer
    async function refresh() {
      try {
        const orders = await api('orders')
        if (!active) return
        if (!orders) throw new Error('Please sign in again.')
        setHistory(orders)
        if (orders.some((o) => !['CANCELLED', 'DELIVERED'].includes(o.status)))
          timer = setTimeout(refresh, 5000)
      } catch (e) {
        if (active) setError(e.message)
      }
    }
    refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [open, tab, busy])

  async function run(path, body, method) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api(path, body, method)
      if (!result) throw new Error('Please sign in again.')
      if (result.order_id) {
        setHistory((old) => [
          result,
          ...old.filter((o) => o.order_id !== result.order_id),
        ])
        if (path === 'orders') setCart(empty)
        setTab('orders')
        setCancel(null)
      } else {
        setCart(result)
        setTab('cart')
      }
    } catch (e) {
      setError(e.message)
      setCart((c) => ({ ...c, confirmation_id: null }))
      if (path !== 'orders') {
        const current = await api('cart').catch(() => null)
        if (current) setCart(current)
      }
    } finally {
      setBusy(false)
      pending.current = false
    }
  }
  function show(dish_id) {
    setOpen(true)
    setTab('cart')
    setCancel(null)
    drawer.current.showModal()
    if (dish_id) run('cart/items', { dish_id })
    else run('cart')
  }
  useImperativeHandle(ref, () => ({
    add: show,
    refresh: async () => {
      const next = await api('cart')
      if (next) setCart(next)
    },
  }))
  function change(item, n) {
    run('cart/items/' + item.dish_id, { quantity: n }, 'PUT')
  }
  function switchTab(next) {
    setError('')
    setCancel(null)
    setTab(next)
    if (next === 'cart') run('cart')
  }

  return (
    <>
      <button className="bag" onClick={() => show()}>
        <ShoppingBag size={19} />
        Cart · {count}
        {count > 0 && ' · ₹' + cart.total}
      </button>
      <dialog
        className="drawer"
        ref={drawer}
        aria-label="Cart and orders"
        onClose={() => setOpen(false)}
        onCancel={(e) => {
          if (busy) e.preventDefault()
        }}
        onClick={(e) => {
          if (!busy && e.target === drawer.current) drawer.current.close()
        }}
      >
        <div className="basket">
          <header>
            <button
              disabled={busy}
              aria-pressed={tab === 'cart'}
              onClick={() => switchTab('cart')}
            >
              Cart ({count})
            </button>
            <button
              disabled={busy}
              aria-pressed={tab === 'orders'}
              onClick={() => switchTab('orders')}
            >
              Orders
            </button>
            <button
              disabled={busy}
              aria-label="Close cart"
              onClick={() => drawer.current.close()}
            >
              <X />
            </button>
          </header>
          {error && (
            <p className="warning" role="alert">
              {error}
            </p>
          )}
          {busy && <p role="status">Updating…</p>}
          {tab === 'cart' ? (
            <>
              <h2>
                {cart.confirmation_id ? 'Review your order' : 'Your cart'}
              </h2>
              {!count ? (
                <p>Open a restaurant menu and add a dish to get started.</p>
              ) : (
                <>
                  <div className="pair">
                    <strong>{cart.restaurant}</strong>
                    <button
                      disabled={busy}
                      onClick={() => run('cart', {}, 'DELETE')}
                    >
                      Clear cart
                    </button>
                  </div>
                  {!cart.confirmation_id && !cart.blocked && !busy && <Group onMerge={setCart}/>}
                  {cart.items.map((item) => (
                    <div className="line" key={item.dish_id}>
                      <div className="pair">
                        <strong>{item.name}</strong>
                        <span>₹{item.quantity * item.price}</span>
                      </div>
                      <small>
                        {item.allergens === null
                          ? 'Allergen information unavailable'
                          : 'Listed allergens · ' +
                            (item.allergens
                              .map((a) => a.replaceAll('_', ' '))
                              .join(', ') || 'none listed')}
                      </small>
                      <div className="pair">
                        <small>₹{item.price} each</small>
                        <div className="stepper">
                          <button
                            disabled={busy}
                            aria-label={'Decrease ' + item.name}
                            onClick={() => change(item, item.quantity - 1)}
                          >
                            {item.quantity === 1 ? (
                              <Trash2 size={15} />
                            ) : (
                              <Minus size={15} />
                            )}
                          </button>
                          {item.quantity}
                          <button
                            disabled={busy || item.quantity >= 99}
                            aria-label={'Increase ' + item.name}
                            onClick={() => change(item, item.quantity + 1)}
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="pair total">
                    Total <span>₹{cart.total}</span>
                  </div>
                  <p>
                    {[cart.address, cart.city].filter(Boolean).join(', ')}{' '}
                    {cart.eta_minutes && ' · ~' + cart.eta_minutes + ' min'}
                  </p>
                  {cart.blocked && <p className="warning">{cart.blocked}</p>}
                  {cart.confirmation_id && (
                    <p>
                      Confirm by{' '}
                      {new Date(cart.expires_at).toLocaleTimeString()}.
                    </p>
                  )}
                  {cart.confirmation_id &&
                    cart.requires_second_confirmation && (
                      <p className="warning">
                        Total exceeds ₹2,000.{' '}
                        {cart.second_check
                          ? 'Confirm once more to place this order.'
                          : 'A second confirmation will be required.'}
                      </p>
                    )}
                  <p className="meta">
                    Simulation only. No charge or real delivery.
                  </p>
                  <button
                    className="dark checkout"
                    disabled={busy || !!cart.blocked}
                    onClick={() => {
                      if (cart.confirmation_id)
                        run('orders', { confirmation_id: cart.confirmation_id })
                      else run('orders/preview', {})
                    }}
                  >
                    {!cart.confirmation_id
                      ? 'Review order'
                      : cart.second_check
                        ? 'Confirm again · ₹' + cart.total
                        : cart.requires_second_confirmation
                          ? 'Confirm total · ₹' + cart.total
                          : 'Place order · ₹' + cart.total}
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <h2>Recent orders</h2>
              {!history.length && <p>No orders yet.</p>}
              {history.map((order) => (
                <article className="line" key={order.order_id}>
                  <div className="pair">
                    <strong>{order.restaurant}</strong>₹{order.total}
                  </div>
                  <small>{new Date(order.placed_at).toLocaleString()}</small>
                  <p>
                    {order.items
                      .map((i) => i.quantity + ' × ' + i.name)
                      .join(', ')}
                  </p>
                  <strong aria-live="polite">
                    {order.status.replaceAll('_', ' ')}
                  </strong>
                  {order.status !== 'CANCELLED' && (
                    <progress
                      aria-label="Order progress"
                      max="5"
                      value={stages.indexOf(order.status) + 1}
                    />
                  )}
                  {['PLACED', 'ACCEPTED'].includes(order.status) &&
                    (cancel === order.order_id ? (
                      <div className="pair">
                        <button
                          disabled={busy}
                          onClick={() =>
                            run('orders/' + order.order_id + '/cancel', {})
                          }
                        >
                          Confirm cancellation
                        </button>
                        <button onClick={() => setCancel(null)}>
                          Keep order
                        </button>
                      </div>
                    ) : (
                      <button onClick={() => setCancel(order.order_id)}>
                        Cancel order
                      </button>
                    ))}
                </article>
              ))}
            </>
          )}
        </div>
      </dialog>
    </>
  )
}
