import type { RouteLeg } from '../types/network'

export interface PortCoordinate {
  name: string
  lat: number
  lng: number
  isPort: boolean
}

const KNOWN_LOCATIONS: PortCoordinate[] = [
  { name: 'Chennai / Ennore Port', lat: 13.2186, lng: 80.3267, isPort: true },
  { name: 'Chennai', lat: 13.0827, lng: 80.2707, isPort: true },
  { name: 'Ennore', lat: 13.2186, lng: 80.3267, isPort: true },
  { name: 'Tuticorin Port', lat: 8.7642, lng: 78.1348, isPort: true },
  { name: 'Kochi Port', lat: 9.9674, lng: 76.2673, isPort: true },
  { name: 'Kochi', lat: 9.9312, lng: 76.2673, isPort: true },
  { name: 'Nhava Sheva (JNPT)', lat: 18.9499, lng: 72.9492, isPort: true },
  { name: 'Mumbai', lat: 18.9388, lng: 72.8354, isPort: true },
  { name: 'Mundra Port', lat: 22.7396, lng: 69.7113, isPort: true },
  { name: 'Colombo Port', lat: 6.9522, lng: 79.8442, isPort: true },
  { name: 'Singapore Port', lat: 1.2644, lng: 103.822, isPort: true },
  { name: 'Jebel Ali Port', lat: 24.9857, lng: 55.0273, isPort: true },
  { name: 'Rotterdam Port', lat: 51.9244, lng: 4.4777, isPort: true },
  { name: 'Hamburg Port', lat: 53.5461, lng: 9.9661, isPort: true },
  { name: 'ICD Tughlakabad', lat: 28.5045, lng: 77.2797, isPort: false },
  { name: 'Coimbatore', lat: 11.0168, lng: 76.9558, isPort: false },
  { name: 'Thrissur', lat: 10.5276, lng: 76.2144, isPort: false },
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946, isPort: false },
  { name: 'Vellore', lat: 12.9165, lng: 79.1325, isPort: false },
  { name: 'Hyderabad', lat: 17.385, lng: 78.4867, isPort: false },
]

export function resolveLocationCoord(label: string): { lat: number; lng: number } {
  const norm = label.trim().toLowerCase()
  const exact = KNOWN_LOCATIONS.find(
    (loc) =>
      loc.name.toLowerCase() === norm ||
      norm.includes(loc.name.toLowerCase()) ||
      loc.name.toLowerCase().includes(norm),
  )
  if (exact) return { lat: exact.lat, lng: exact.lng }

  // Deterministic pseudo-geo fallback inside Indian Ocean / Eurasian corridor
  let hash = 0
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) | 0
  }
  const lat = 8 + (Math.abs(hash) % 2400) / 100
  const lng = 68 + (Math.abs(hash >> 4) % 2600) / 100
  return { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)) }
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

export function computeBearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI
  const dLng = toRad(lng2 - lng1)
  const y = Math.sin(dLng) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng)
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360)
}

export interface EcoEstimate {
  totalDistanceKm: number
  seaDistanceKm: number
  railDistanceKm: number
  truckDistanceKm: number
  actualCo2Kg: number
  allTruckCo2Kg: number
  co2SavedKg: number
  co2SavingsPct: number
}

// Freight emission factors (g CO2 / tonne-km): Sea ~16g, Rail ~28g, Road Truck ~96g
export function computeEcoEstimate(legs: RouteLeg[], totalWeightKg: number): EcoEstimate {
  const tonnes = Math.max(0.5, totalWeightKg / 1000)
  let seaKm = 0
  let railKm = 0
  let truckKm = 0

  for (const leg of legs) {
    const a = resolveLocationCoord(leg.from)
    const b = resolveLocationCoord(leg.to)
    // Maritime arc multiplier (~1.18x great-circle) for realistic port-to-port sea lane
    const dist = Math.max(25, haversineDistanceKm(a.lat, a.lng, b.lat, b.lng) * (leg.mode === 'sea' ? 1.18 : 1.12))
    if (leg.mode === 'sea') seaKm += dist
    else if (leg.mode === 'land_rail') railKm += dist
    else truckKm += dist
  }

  const totalDistanceKm = Math.round(seaKm + railKm + truckKm)
  const actualCo2Kg = Number(
    ((seaKm * 0.016 + railKm * 0.028 + truckKm * 0.096) * tonnes).toFixed(1),
  )
  const allTruckCo2Kg = Number((totalDistanceKm * 0.096 * tonnes).toFixed(1))
  const co2SavedKg = Math.max(0, Number((allTruckCo2Kg - actualCo2Kg).toFixed(1)))
  const co2SavingsPct =
    allTruckCo2Kg > 0 ? Math.round((co2SavedKg / allTruckCo2Kg) * 100) : 0

  return {
    totalDistanceKm,
    seaDistanceKm: Math.round(seaKm),
    railDistanceKm: Math.round(railKm),
    truckDistanceKm: Math.round(truckKm),
    actualCo2Kg,
    allTruckCo2Kg,
    co2SavedKg,
    co2SavingsPct,
  }
}
