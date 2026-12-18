import { useCallback, useEffect, useRef, useState } from 'react'
import { pickSupportedRecorderMime } from './recorderConstants.js'

const MAX_PEAKS = 160

async function decodeWaveformPeaks(blob) {
  try {
    const buf = await blob.arrayBuffer()
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return { peaks: [], duration: 0 }
    const ctx = new AudioCtx()
    try {
      const decoded = await ctx.decodeAudioData(buf)
      const data = decoded.getChannelData(0)
      const step = Math.max(1, Math.floor(data.length / MAX_PEAKS))
      const peaks = []
      for (let i = 0; i < MAX_PEAKS; i += 1) {
        const start = i * step
        const end = Math.min(data.length, start + step)
        let peak = 0
        for (let j = start; j < end; j += 1) {
          const v = Math.abs(data[j])
          if (v > peak) peak = v
        }
        peaks.push(Math.min(1, peak))
      }
      return { peaks, duration: decoded.duration || 0 }
    } finally {
      await ctx.close().catch(() => {})
    }
  } catch {
    return { peaks: [], duration: 0 }
  }
}

export function useAudioRecorder() {
  const [devices, setDevices] = useState([])
  const [deviceId, setDeviceId] = useState('')
  const [studioRawMic, setStudioRawMic] = useState(true)
  const [countdownSec, setCountdownSec] = useState(0)
  const [countdownEnabled, setCountdownEnabled] = useState(false)

  const [status, setStatus] = useState('idle') // idle | countdown | recording | paused | recorded
  const [elapsedSec, setElapsedSec] = useState(0)
  const [levelDb, setLevelDb] = useState(-60)
  const [peakClipped, setPeakClipped] = useState(false)
  const [livePeaks, setLivePeaks] = useState([])

  const [recordedBlob, setRecordedBlob] = useState(null)
  const [recordedUrl, setRecordedUrl] = useState('')
  const [recordedDuration, setRecordedDuration] = useState(0)
  const [recordedPeaks, setRecordedPeaks] = useState([])
  const [error, setError] = useState('')

  const streamRef = useRef(null)
  const recorderRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const rafRef = useRef(0)
  const chunksRef = useRef([])
  const startWallRef = useRef(0)
  const accMsRef = useRef(0)
  const countdownTimerRef = useRef(null)
  const lastSampleMsRef = useRef(0)

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      const inputs = list.filter((d) => d.kind === 'audioinput')
      setDevices(inputs)
      setDeviceId((prev) => {
        if (prev && inputs.some((d) => d.deviceId === prev)) return prev
        return inputs[0]?.deviceId || ''
      })
    } catch {
      // Ignore permission-gated labels before capture
    }
  }, [])

  useEffect(() => {
    refreshDevices()
    const md = navigator.mediaDevices
    if (!md?.addEventListener) return undefined
    md.addEventListener('devicechange', refreshDevices)
    return () => md.removeEventListener('devicechange', refreshDevices)
  }, [refreshDevices])

  const cleanupGraph = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
    analyserRef.current = null
  }, [])

  useEffect(() => () => cleanupGraph(), [cleanupGraph])

  useEffect(() => {
    if (!recordedUrl) return undefined
    return () => URL.revokeObjectURL(recordedUrl)
  }, [recordedUrl])

  const pumpMeter = useCallback(() => {
    const analyser = analyserRef.current
    const rec = recorderRef.current
    if (!analyser || !rec) return

    const buf = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(buf)
    let peak = 0
    let sumSq = 0
    for (let i = 0; i < buf.length; i += 1) {
      const v = Math.abs(buf[i])
      if (v > peak) peak = v
      sumSq += buf[i] * buf[i]
    }
    const rms = Math.sqrt(sumSq / buf.length)
    const db = rms > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60
    setLevelDb(db)
    if (peak >= 0.985) setPeakClipped(true)

    const now = performance.now()
    if (rec.state === 'recording') {
      const totalMs = accMsRef.current + (now - startWallRef.current)
      setElapsedSec(totalMs / 1000)
      if (now - lastSampleMsRef.current >= 90) {
        lastSampleMsRef.current = now
        setLivePeaks((prev) => [...prev.slice(-119), Math.min(1, peak * 1.4)])
      }
    }
    rafRef.current = requestAnimationFrame(pumpMeter)
  }, [])

  const beginMediaCapture = useCallback(async () => {
    setError('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is not supported in this browser.')
      setStatus('idle')
      return false
    }

    try {
      const audioConstraints = {
        echoCancellation: !studioRawMic,
        noiseSuppression: !studioRawMic,
        autoGainControl: !studioRawMic,
        channelCount: 1,
        sampleRate: 48000,
      }
      if (deviceId) audioConstraints.deviceId = { exact: deviceId }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints })
      streamRef.current = stream
      await refreshDevices()

      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (AudioCtx) {
        const actx = new AudioCtx()
        const src = actx.createMediaStreamSource(stream)
        const analyser = actx.createAnalyser()
        analyser.fftSize = 1024
        src.connect(analyser)
        audioCtxRef.current = actx
        analyserRef.current = analyser
      }

      const mimeType = pickSupportedRecorderMime()
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 256000 }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      chunksRef.current = []
      accMsRef.current = 0
      startWallRef.current = performance.now()
      lastSampleMsRef.current = 0
      setPeakClipped(false)
      setLivePeaks([])
      setElapsedSec(0)

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data)
      }

      recorder.onstop = async () => {
        const finalElapsed = accMsRef.current / 1000
        cleanupGraph()
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        if (blob.size === 0) {
          setStatus('idle')
          setError('No audio captured. Check microphone permissions and input device.')
          return
        }
        const url = URL.createObjectURL(blob)
        const { peaks, duration } = await decodeWaveformPeaks(blob)
        setRecordedBlob(blob)
        setRecordedUrl(url)
        setRecordedPeaks(peaks)
        setRecordedDuration(duration > 0.05 ? duration : Math.max(0.1, finalElapsed))
        setStatus('recorded')
      }

      recorder.start(200)
      setStatus('recording')
      rafRef.current = requestAnimationFrame(pumpMeter)
      return true
    } catch (err) {
      cleanupGraph()
      setStatus('idle')
      setError(err?.message || 'Microphone access denied or unavailable.')
      return false
    }
  }, [cleanupGraph, deviceId, pumpMeter, refreshDevices, studioRawMic])

  const startRecording = useCallback(async () => {
    if (status === 'recording' || status === 'paused' || status === 'countdown') return
    setRecordedBlob(null)
    setRecordedUrl('')
    setRecordedPeaks([])
    setRecordedDuration(0)
    setError('')

    if (!countdownEnabled) {
      await beginMediaCapture()
      return
    }
    setStatus('countdown')
    setCountdownSec(3)
    let left = 3
    countdownTimerRef.current = setInterval(() => {
      left -= 1
      if (left <= 0) {
        clearInterval(countdownTimerRef.current)
        countdownTimerRef.current = null
        setCountdownSec(0)
        beginMediaCapture()
      } else {
        setCountdownSec(left)
      }
    }, 850)
  }, [beginMediaCapture, countdownEnabled, status])

  const pauseOrResume = useCallback(() => {
    const rec = recorderRef.current
    if (!rec) return
    if (rec.state === 'recording') {
      accMsRef.current += performance.now() - startWallRef.current
      rec.pause()
      setStatus('paused')
    } else if (rec.state === 'paused') {
      startWallRef.current = performance.now()
      rec.resume()
      setStatus('recording')
    }
  }, [])

  const stopRecording = useCallback(() => {
    if (status === 'countdown') {
      cleanupGraph()
      setCountdownSec(0)
      setStatus('idle')
      return
    }
    const rec = recorderRef.current
    if (!rec) return
    if (rec.state === 'recording') {
      accMsRef.current += performance.now() - startWallRef.current
    }
    if (rec.state !== 'inactive') {
      rec.stop()
    }
  }, [cleanupGraph, status])

  const discardTake = useCallback(() => {
    cleanupGraph()
    setRecordedBlob(null)
    setRecordedUrl('')
    setRecordedPeaks([])
    setRecordedDuration(0)
    setElapsedSec(0)
    setLivePeaks([])
    setLevelDb(-60)
    setPeakClipped(false)
    setError('')
    setStatus('idle')
  }, [cleanupGraph])

  return {
    devices,
    deviceId,
    setDeviceId,
    studioRawMic,
    setStudioRawMic,
    countdownEnabled,
    setCountdownEnabled,
    countdownSec,
    status,
    elapsedSec,
    levelDb,
    peakClipped,
    livePeaks,
    recordedBlob,
    recordedUrl,
    recordedDuration,
    recordedPeaks,
    error,
    setError,
    refreshDevices,
    startRecording,
    pauseOrResume,
    stopRecording,
    discardTake,
  }
}
