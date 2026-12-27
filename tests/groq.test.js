import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { interpret } from '../server/intent.js'
import { voiceRouter } from '../server/voice.js'

test('Whisper requires a session, bounds uploads and returns only text', async t => {
  let calls = 0
  const config = { key:'test-voice', model:'whisper-large-v3-turbo', fetch:async (url, options) => {
    calls++
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions')
    assert.equal(options.headers.Authorization, 'Bearer test-voice')
    assert.equal(options.body.get('model'),config.model)
    assert.equal(options.body.get('file').name,'voice.webm')
    if (calls === 2) return Response.json({text:' '})
    if (calls === 3) return Response.json({error:'sensitive'}, {status:429})
    return Response.json({text:' yes ',metadata:'sensitive'})
  }}
  const db = {query:async()=>({rows:[{user_id:'user'}]})}
  const server = express().use(voiceRouter(db,config)).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const url = 'http://127.0.0.1:'+server.address().port
  const headers = {cookie:'twiggy='+'a'.repeat(64),'x-twiggy-voice':'1','content-type':'audio/webm;codecs=opus'}
  const post = (body, extra={})=>fetch(url,{method:'POST', headers:{...headers,...extra},body})
  assert.equal((await fetch(url)).status,401)
  assert.deepEqual(await (await fetch(url,{headers})).json(),{whisper:true})
  assert.equal((await post('data',{cookie:''})).status,401)
  assert.equal((await post('data',{'x-twiggy-voice':''})).status,403)
  assert.equal((await post('data',{'content-type':'text/plain'})).status,415)
  assert.equal((await post('')).status,400)
  assert.equal((await post(Buffer.alloc(4194305))).status,413)
  assert.equal(calls,0)
  assert.deepEqual(await (await post('data')).json(),{text:'yes'})
  assert.equal((await post('data')).status,422)
  const limited = await post('data')
  assert.equal(limited.status,429)
  assert.doesNotMatch(await limited.text(), /sensitive|test-voice/)
})

test('Gemini first, separate Groq fallback and local parsing during cooldowns', async () => {
  const events = []
  let primary = 0, backup = 0
  const content = '{"action":"find","dish":"dosa","quantity":1}'
  const config = {key:'test-google',model:'test', fetch:async () => {
    primary++
    if (primary === 1) return Response.json({candidates:[{content:{parts:[{text:content}]}}]})
    return Response.json({}, {status:429})
  }, groq:{key:'test-groq', fetch:async (url,opts) => {
    assert.equal(url,'https://api.groq.com/openai/v1/chat/completions')
    assert.equal(opts.headers.authorization,'Bearer test-groq')
    assert.doesNotMatch(opts.body,/test-google/)
    backup++
    if (backup === 1) return Response.json({choices:[{message:{content}}]})
    if (backup === 2) return Response.json({choices:[{message:{content:'{"action":"place_order"}'}}]})
    return Response.json({}, {status:429})
  }}}
  for (const expected of ['Gemini','Groq','Local fallback','Local fallback','Local fallback']) {
    const result = await interpret('dosa under 400 without dairy',e=>events.push(e),config)
    assert.equal(events.at(-1).name,expected)
    assert.equal(result.action,'find')
    assert.equal(result.budget,399)
    assert.ok(result.avoid.has('dairy'))
  }
  assert.equal(primary,2)
  assert.equal(backup,3)
  assert.equal(events.at(-1).cooldown,true)
  assert.doesNotMatch(JSON.stringify(events),/test-google|test-groq/)
})
