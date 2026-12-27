import React,{useState,useEffect} from 'react'
import {api} from './Account'

export default function Group({invite='',onMerge,onExit}){
 const [token,setToken]=useState(invite)
 const [room,setRoom]=useState(null)
 const [busy,setBusy]=useState(false)
 const [note,setNote]=useState('')
 const url=location.origin+'/#group='+token
 async function run(action,dish,existing){
   setBusy(true)
   setNote('')
   try{
     let key=existing||token
     if(!key){
       key=(await api('groups',{})).token
       setToken(key)
     }
     const r=await api('groups/room',{token:key,action,dish,version:room?.version})
     if(r.closed||r.cart){
       setToken('')
       setRoom(null)
       if(r.cart)onMerge?.(r.cart)
       onExit?.()
     }else {
       setRoom(r)
       if(action==='add')setNote('Added to group picks for the host to review.')
     }
   }catch(e){setNote(e.message)}
   finally{setBusy(false)}
 }
 useEffect(()=>{
   if(invite){run('view');return}
   let active=true
   setBusy(true)
   api('groups/current').then(r=>{
     if(!active)return
     if(r?.token){setToken(r.token);run('view',undefined,r.token)}
     else setBusy(false)
   }).catch(()=>{if(active)setBusy(false)})
   return ()=>{active=false}
 },[invite])
 return <section className="groupBox">
  <strong>{invite?'Group order':'Ordering together?'}</strong>
  {!token?<button disabled={busy} onClick={()=>run('view')}>Create group link</button>:<>
   {!invite&&!room&&<button disabled={busy} onClick={()=>run('close')}>End group</button>}
   {room?.host && <><p>Share with friends for one hour. Only you can review picks and check out. A new link replaces this one.</p>
   <input aria-label="Group link" readOnly value={url} onFocus={e=>e.target.select()}/>
   <button onClick={async()=>{try{await navigator.clipboard.writeText(url);setNote('Link copied.')}catch{setNote('Select the link and copy it manually.')}}}>Copy link</button></>}
   <button disabled={busy} onClick={()=>run('view')}>Refresh picks</button>
   {room && <><h3>{room.restaurant} · Shared picks</h3>
   {!room.picks.length && <p>Waiting for the first pick.</p>}
   {room.picks.map(p=><div key={p.id}>{p.quantity} × {p.name} · ₹{p.price*p.quantity}
   {room.host&&<button disabled={busy} onClick={()=>run('remove',p.id)}>Remove</button>}</div>)}
   {room.host?<><button disabled={busy||!room.picks.length} onClick={()=>run('merge')}>Add picks to cart & close link</button>
   <button disabled={busy} onClick={()=>run('close')}>End group</button></>:<>
   <h3>Add a dish</h3>{room.menu.map(d=><div key={d.id}><b>{d.name} · ₹{d.price}</b>
   <button disabled={busy} onClick={()=>run('add',d.id)}>+ Add</button>
   <small>Listed allergens · {d.allergens.join(', ')||'None listed'}</small></div>)}</>}
   </>}
  </>}
  <p role="status">{note}</p>
  {invite&&<button onClick={onExit}>Leave group view</button>}
 </section>
}
