import { useCallback, useEffect, useRef, useState } from 'react'
import { VOICE_MAX_SECONDS, pickRecordingType } from './voiceBillDraft'

/**
 * Records one short clip while the voice sheet is open. The microphone is released as soon as recording stops, the sheet
 * closes or the page unmounts. Nothing is kept: the clip goes once to /voice-bill/read and is dropped.
 * state: 'idle' | 'recording' | 'done' | 'error'; error: 'mic_denied' | 'mic_missing' | null.
 */
export function useVoiceRecorder ({ maxSeconds = VOICE_MAX_SECONDS } = {}) {
  const [state, setState] = useState('idle')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState(null)
  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const chunksRef = useRef([])
  const timerRef = useRef(null)
  const audioCtxRef = useRef(null)
  const rafRef = useRef(null)
  const resolveRef = useRef(null)

  const supported = typeof window !== 'undefined' && !!navigator?.mediaDevices?.getUserMedia && typeof window.MediaRecorder !== 'undefined'

  const release = useCallback(() => {
    clearInterval(timerRef.current)
    cancelAnimationFrame(rafRef.current)
    try { audioCtxRef.current?.close() } catch { /* already closed */ }
    audioCtxRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  useEffect(() => () => {
    try { if (recorderRef.current?.state === 'recording') recorderRef.current.stop() } catch { /* stopped */ }
    release()
  }, [release])

  const stop = useCallback(() => new Promise((resolve) => {
    const rec = recorderRef.current
    if (!rec || rec.state !== 'recording') { resolve(null); return }
    const waiting = resolveRef.current // a waitForClip() caller gets the clip too
    resolveRef.current = (blob) => { waiting?.(blob); resolve(blob) }
    try { rec.stop() } catch { resolve(null) }
  }), [])

  const start = useCallback(async () => {
    setError(null)
    setSeconds(0)
    chunksRef.current = []
    if (!supported) { setError('mic_missing'); setState('error'); return false }
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (e) {
      setError(e?.name === 'NotFoundError' ? 'mic_missing' : 'mic_denied')
      setState('error')
      return false
    }
    streamRef.current = stream
    const type = pickRecordingType((t) => window.MediaRecorder.isTypeSupported?.(t))
    const rec = type ? new window.MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 }) : new window.MediaRecorder(stream)
    recorderRef.current = rec
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data) }
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || type || 'audio/webm' })
      release()
      setState('done')
      resolveRef.current?.(blob)
      resolveRef.current = null
    }
    // A simple level meter so the driver sees the phone is hearing them.
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (Ctx) {
        const ctx = new Ctx()
        audioCtxRef.current = ctx
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        ctx.createMediaStreamSource(stream).connect(analyser)
        const data = new Uint8Array(analyser.frequencyBinCount)
        const tick = () => {
          analyser.getByteTimeDomainData(data)
          let peak = 0
          for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128))
          setLevel(Math.min(1, peak / 64))
          rafRef.current = requestAnimationFrame(tick)
        }
        tick()
      }
    } catch { /* level meter is optional */ }
    rec.start()
    setState('recording')
    const started = Date.now()
    timerRef.current = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000)
      setSeconds(s)
      if (s >= maxSeconds) { clearInterval(timerRef.current); try { rec.stop() } catch { /* stopped */ } }
    }, 250)
    try { navigator.vibrate?.(40) } catch { /* no vibration */ }
    return true
  }, [maxSeconds, release, supported])

  /** Resolves with the clip when recording ends (by stop() or the time limit). */
  const waitForClip = useCallback(() => new Promise((resolve) => {
    const rec = recorderRef.current
    if (!rec || rec.state !== 'recording') { resolve(null); return }
    resolveRef.current = resolve
  }), [])

  const cancel = useCallback(() => {
    resolveRef.current = null
    try { if (recorderRef.current?.state === 'recording') { recorderRef.current.onstop = null; recorderRef.current.stop() } } catch { /* stopped */ }
    release()
    setState('idle')
  }, [release])

  return { supported, state, seconds, level, error, start, stop, waitForClip, cancel }
}
