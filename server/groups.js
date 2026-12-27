import {randomBytes} from 'node:crypto'
import {rateLimit} from 'express-rate-limit'
import {trustedDish, conflict, restrictions} from './guardrails.js'

export function groups(router, pool, auth, checkout) {
  const rooms = new Map()
  const limit = rateLimit({windowMs:60000,limit:60})
  router.get('/groups/current',auth,async(req,res)=>{
    const active=[...rooms].find(([,g])=>g.host===req.userId && g.until>Date.now())
    res.set('Cache-Control','no-store').json({token:active?.[0]||null})
  })
  router.post('/groups', auth, limit, async (req,res)=>{
    for(const [key,g] of rooms) if(g.until<=Date.now() || g.host===req.userId && !g.busy) rooms.delete(key)
    const cart=await checkout(pool,req.userId,'view')
    if(!cart.items.length || cart.blocked || rooms.size>=2000)
      return res.status(409).json({error:'Start with an available dish and try again.'})
    const token=randomBytes(24).toString('hex')
    rooms.set(token,{host:req.userId, restaurant:cart.restaurant_id, picks:{}, until:Date.now()+3600000})
    res.json({token})
  })
  router.post('/groups/room',auth,limit,async(req,res)=>{
    const {token,action,dish}=req.body||{}
    const g=rooms.get(token)
    const fail=(error)=>res.status(409).json({error})
    if(!g || g.until<=Date.now()) return fail('This group link has closed or expired.')
    const host=g.host===req.userId
    if(g.busy) return fail('Group is updating. Please retry.')
    if(action==='close' && host){rooms.delete(token);return res.json({closed:true})}
    g.busy=true
    try {
      const cart=await checkout(pool,g.host,'view')
      if(cart.restaurant_id!==g.restaurant || cart.blocked) return fail('The host cart changed. Ask for a fresh link.')
      const {rows:profiles}=await pool.query('SELECT diet, allergens FROM twiggy.profiles WHERE user_id=$1 OR user_id=$2',[g.host,req.userId])
      const {rows}=await pool.query('SELECT * FROM twiggy.dishes WHERE restaurant_id=$1 ORDER BY name',[g.restaurant])
      const menu=rows.filter(d=>trustedDish(d)&&profiles.every(p=>!conflict(d,p.diet,restrictions(p.allergens))))
        .map(({id,name,price,allergens})=>({id,name,price,allergens}))
      if(action==='merge' && host){
        if(!Object.keys(g.picks).length || req.body.version!==JSON.stringify(g.picks)) return fail('Refresh the picks before adding them.')
        const result=await checkout(pool,g.host,'merge',{picks:g.picks,restaurant:g.restaurant})
        rooms.delete(token)
        return res.json({cart:result})
      }
      if(action==='add' && !host && menu.some(d=>d.id===dish)){
        if(Object.values(g.picks).reduce((a,b)=>a+b,0)>=50)return fail('Group is full.')
        g.picks[dish]=(g.picks[dish]||0)+1
      } else if(action==='remove' && host && Object.hasOwn(g.picks,dish)) delete g.picks[dish]
      else if(action!=='view')return fail('This action is unavailable.')
      const picks=rows.filter(d=>g.picks[d.id]&&trustedDish(d)).map(d=>({id:d.id,name:d.name,quantity:g.picks[d.id],price:d.price}))
      res.json({restaurant:cart.restaurant,host,menu,picks,version:JSON.stringify(g.picks)})
    } finally {g.busy=false}
  })
}
