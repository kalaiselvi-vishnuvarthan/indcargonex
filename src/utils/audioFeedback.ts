/**
 * Zero-dependency Web Audio API tone feedback for QR checkpoint scans.
 */
export type QrBeepTone = 'valid' | 'warning' | 'invalid'

let sharedAudioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor()
    } catch {
      return null
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => undefined)
  }
  return sharedAudioCtx
}

export function playQrBeep(tone: QrBeepTone): void {
  const ctx = getAudioContext()
  if (!ctx) return

  const now = ctx.currentTime

  const scheduleBeep = (
    startOffset: number,
    freq: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
  ) => {
    try {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, now + startOffset)
      gain.gain.setValueAtTime(0.0001, now + startOffset)
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + startOffset)
      osc.stop(now + startOffset + duration + 0.02)
    } catch {
      // ignore audio playback blocks
    }
  }

  if (tone === 'valid') {
    // Crisp ascending two-note confirmation chime
    scheduleBeep(0, 880, 0.1, 'sine', 0.12)
    scheduleBeep(0.11, 1318.5, 0.14, 'sine', 0.13)
  } else if (tone === 'warning') {
    // Double amber warning pulse
    scheduleBeep(0, 520, 0.1, 'triangle', 0.12)
    scheduleBeep(0.14, 520, 0.12, 'triangle', 0.12)
  } else {
    // Low descending error buzz
    scheduleBeep(0, 240, 0.16, 'sawtooth', 0.09)
    scheduleBeep(0.17, 165, 0.22, 'sawtooth', 0.1)
  }
}
