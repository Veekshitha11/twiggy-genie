// Discard audio on abort, including during the permission prompt.
export function recordVoice(onPhase, onDone) {
  let stream, recorder, timer, finished = false
  const controller = new AbortController()
  const chunks = []
  function release() {
    clearTimeout(timer)
    stream?.getTracks().forEach(track => track.stop())
  }
  function finish(result) {
    if (finished) return
    finished = true
    controller.abort()
    if (recorder?.state === 'recording') recorder.stop()
    release()
    if (result) onDone(result)
  }
  function stop() {
    if (recorder?.state === 'recording') {
      onPhase('Transcribing with Groq Whisper…')
      recorder.stop()
      release()
    } else finish({ error: 'Dictation cancelled.' })
  }
  async function start() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (finished) return release()
      const mimeType = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t))
      if (!mimeType) return finish({ error: 'This browser cannot record supported audio.' })
      recorder = new MediaRecorder(stream, { mimeType })
      recorder.ondataavailable = e => { if (!finished && e.data.size) chunks.push(e.data) }
      recorder.onerror = () => finish({ error: 'Recording failed. Please try again.' })
      recorder.onstop = async () => {
        release()
        if (finished) return
        const audio = new Blob(chunks, { type: mimeType })
        if (!audio.size || audio.size > 4194304)
          return finish({ error: 'No usable audio. Try a shorter recording.' })
        onPhase('Transcribing with Groq Whisper…')
        try {
          const r = await fetch('/api/voice', {
            method: 'POST', body: audio, headers: { 'X-Twiggy-Voice': '1' },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
          })
          const data = await r.json()
          finish(r.ok && data.text ? { text: data.text } : { error: data.error || 'Transcription failed.' })
        } catch {
          finish({ error: 'Whisper unavailable. Type or retry later.' })
        }
      }
      recorder.start()
      onPhase('Recording · Tap the mic to stop and transcribe. Limit 20 seconds.')
      timer = setTimeout(stop, 20000)
    } catch (e) {
      finish({ error: e.name === 'NotAllowedError' ? 'Microphone permission denied. Allow access or type instead.' : 'Microphone unavailable. Type instead.' })
    }
  }
  queueMicrotask(start)
  return { stop, abort: () => finish() }
}
