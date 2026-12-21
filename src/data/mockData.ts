import type { CargoPackage, ReceiverStop, StopConfig, VehiclePreset } from '../types/cargo'

export const VEHICLE_PRESETS: VehiclePreset[] = [
  {
    id: 'tata-ace',
    name: 'Tata Ace Gold',
    code: 'LCV-075',
    lengthCm: 210,
    widthCm: 150,
    heightCm: 150,
    maxPayloadKg: 750,
    axleBaseCm: 210,
  },
  {
    id: 'eicher-14ft',
    name: '14ft Eicher Truck',
    code: 'MCV-350',
    lengthCm: 420,
    widthCm: 200,
    heightCm: 200,
    maxPayloadKg: 3500,
    axleBaseCm: 330,
  },
  {
    id: 'container-20ft',
    name: '20ft Freight Container',
    code: 'ISO-20F',
    lengthCm: 590,
    widthCm: 235,
    heightCm: 239,
    maxPayloadKg: 18000,
    axleBaseCm: 480,
  },
]

export interface StopColorTokens {
  hex: string
  bg: string
  text: string
  border: string
}

// Industrial non-purple palette supporting unlimited 1..N stops with strong Stop 1 vs Stop 4 contrast
const STOP_COLOR_PALETTE: StopColorTokens[] = [
  { hex: '#2563EB', bg: '#EFF6FF', text: '#1D4ED8', border: '#BFDBFE' }, // Stop 1 Royal Blue
  { hex: '#0D9488', bg: '#F0FDFA', text: '#0F766E', border: '#99F6E4' }, // Stop 2 Teal
  { hex: '#EA580C', bg: '#FFF7ED', text: '#C2410C', border: '#FED7AA' }, // Stop 3 Orange
  { hex: '#475569', bg: '#F1F5F9', text: '#334155', border: '#CBD5E1' }, // Stop 4 Deep Slate
  { hex: '#059669', bg: '#ECFDF5', text: '#047857', border: '#A7F3D0' }, // Stop 5 Emerald
  { hex: '#D97706', bg: '#FFFBEB', text: '#B45309', border: '#FDE68A' }, // Stop 6 Amber
  { hex: '#DC2626', bg: '#FEF2F2', text: '#B91C1C', border: '#FECACA' }, // Stop 7 Crimson
  { hex: '#0284C7', bg: '#F0F9FF', text: '#0369A1', border: '#BAE6FD' }, // Stop 8 Sky
]

export function getStopColorTokens(stopNumber: number): StopColorTokens {
  const idx = Math.max(0, stopNumber - 1) % STOP_COLOR_PALETTE.length
  return STOP_COLOR_PALETTE[idx]
}

export function getStopColorHex(stopNumber: number): string {
  return getStopColorTokens(stopNumber).hex
}

export function buildDynamicStopZones(
  totalStops: number,
  stopsConfig?: StopConfig[],
  packages?: CargoPackage[],
): ReceiverStop[] {
  const maxPkgStop = packages?.reduce((m, p) => Math.max(m, p.stopNumber || 0), 0) || 0
  const maxCfgStop = stopsConfig?.reduce((m, s) => Math.max(m, s.stopNumber || 0), 0) || 0
  const count = Math.max(1, totalStops || 1, maxPkgStop, maxCfgStop)

  const byNum = new Map<number, StopConfig>()
  for (const c of stopsConfig || []) {
    byNum.set(c.stopNumber, c)
  }

  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1
    const cfg = byNum.get(n)
    const city = cfg?.city?.trim() || `Stop ${n}`
    const zoneLabel =
      n === 1
        ? 'Rear Door Zone (Unload 1st)'
        : n === count
          ? `Cab Bulkhead Zone (Unload ${n}th)`
          : `Middle Zone #${n}`
    return {
      id: `STOP-${n}`,
      stopNumber: n,
      name: city === `Stop ${n}` ? `Stop ${n}` : `Stop ${n} · ${city}`,
      city,
      zoneLabel,
      colorHex: getStopColorHex(n),
    }
  })
}

export const STOP_ZONES: ReceiverStop[] = buildDynamicStopZones(3)
