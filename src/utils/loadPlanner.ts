import type {
  CargoCoordinates,
  CargoPackage,
  PlacementResult,
  VehiclePreset,
} from '../types/cargo'

/**
 * Deterministic 3D LIFO zone-aware shelf-packer for IndCargoNex.
 *
 * Coordinate system (cm):
 * - x: 0 (left wall) -> vehicle.widthCm (right wall)
 * - y: 0 (floor) -> vehicle.heightCm (roof)
 * - z: 0 (cab bulkhead) -> vehicle.lengthCm (rear door)
 *
 * Packing order:
 * Stop 3 (deepest toward cab, unloaded last) -> Stop 2 (middle) -> Stop 1 (nearest rear door, unloaded first).
 * Within a stop, heavier/non-fragile items are placed on lower layers before fragile items.
 */
export function computeLoadPlan(
  packages: CargoPackage[],
  vehicle: VehiclePreset,
): PlacementResult {
  const ordered = [...packages].sort((a, b) => {
    // Stop 3 first (z=0), then Stop 2, then Stop 1 (nearest rear door)
    if (a.stopNumber !== b.stopNumber) return b.stopNumber - a.stopNumber
    // Non-fragile / heavier items first so they land on the floor
    if (a.fragile !== b.fragile) return a.fragile ? 1 : -1
    if (a.stackable !== b.stackable) return a.stackable ? -1 : 1
    return b.weightKg - a.weightKg
  })

  const placed: Array<CargoPackage & { placedCoords: CargoCoordinates }> = []
  const unplaced: Array<{ pkg: CargoPackage; reason: string }> = []

  // Shelf state: Z-slices -> X-columns -> Y-stack
  let sliceZ = 0
  let sliceDepth = 0
  let colX = 0
  let colWidth = 0
  let stackY = 0
  let colNonStackable = false
  let currentStop: number | null = null
  let runningWeight = 0

  for (const pkg of ordered) {
    // Check single-package dimensional & weight bounds
    if (
      pkg.lengthCm > vehicle.lengthCm ||
      pkg.widthCm > vehicle.widthCm ||
      pkg.heightCm > vehicle.heightCm
    ) {
      unplaced.push({
        pkg,
        reason: `Exceeds ${vehicle.name} interior dimensions (${vehicle.lengthCm}×${vehicle.widthCm}×${vehicle.heightCm} cm)`,
      })
      continue
    }

    if (runningWeight + pkg.weightKg > vehicle.maxPayloadKg) {
      unplaced.push({
        pkg,
        reason: `Exceeds ${vehicle.name} max payload (${vehicle.maxPayloadKg.toLocaleString()} kg)`,
      })
      continue
    }

    // Start a fresh Z-zone when switching delivery stops so stops never interleave behind each other
    if (currentStop !== null && pkg.stopNumber !== currentStop) {
      sliceZ += sliceDepth
      sliceDepth = 0
      colX = 0
      colWidth = 0
      stackY = 0
      colNonStackable = false
    }
    currentStop = pkg.stopNumber

    const tryFitInCurrentColumn = (): boolean => {
      if (colNonStackable) return false
      if (colWidth === 0) return false
      // Must fit in current column width & slice depth & remaining Y height
      return (
        pkg.widthCm <= colWidth &&
        pkg.lengthCm <= sliceDepth &&
        stackY + pkg.heightCm <= vehicle.heightCm
      )
    }

    if (!tryFitInCurrentColumn()) {
      // Move to next X column in current Z-slice
      const nextX = colX + colWidth
      if (
        nextX + pkg.widthCm <= vehicle.widthCm &&
        sliceZ + Math.max(sliceDepth, pkg.lengthCm) <= vehicle.lengthCm
      ) {
        colX = nextX
        colWidth = pkg.widthCm
        stackY = 0
        colNonStackable = false
        sliceDepth = Math.max(sliceDepth, pkg.lengthCm)
      } else {
        // Start a new Z-slice
        const nextSliceZ = sliceZ + sliceDepth
        if (nextSliceZ + pkg.lengthCm > vehicle.lengthCm) {
          unplaced.push({
            pkg,
            reason: `Insufficient cargo bay length in ${vehicle.name} (${vehicle.lengthCm} cm)`,
          })
          continue
        }
        sliceZ = nextSliceZ
        sliceDepth = pkg.lengthCm
        colX = 0
        colWidth = pkg.widthCm
        stackY = 0
        colNonStackable = false
      }
    }

    // Place package at (colX, stackY, sliceZ)
    const placedCoords: CargoCoordinates = {
      x: colX,
      y: stackY,
      z: sliceZ,
    }

    placed.push({
      ...pkg,
      placedCoords,
    })

    runningWeight += pkg.weightKg
    stackY += pkg.heightCm
    if (!pkg.stackable) {
      colNonStackable = true
    }
  }

  const totalCargoVol = packages.reduce(
    (sum, p) => sum + p.lengthCm * p.widthCm * p.heightCm,
    0,
  )
  const placedVol = placed.reduce(
    (sum, p) => sum + p.lengthCm * p.widthCm * p.heightCm,
    0,
  )
  const vehicleVol = vehicle.lengthCm * vehicle.widthCm * vehicle.heightCm
  const totalWeightKg = packages.reduce((sum, p) => sum + p.weightKg, 0)

  const volumeUtilizationPct =
    vehicleVol > 0 ? Number(((placedVol / vehicleVol) * 100).toFixed(1)) : 0
  const payloadUtilizationPct =
    vehicle.maxPayloadKg > 0
      ? Number(((totalWeightKg / vehicle.maxPayloadKg) * 100).toFixed(1))
      : 0

  // Center of Gravity weighted by mass of placed items
  let cgX = vehicle.widthCm / 2
  let cgY = vehicle.heightCm / 3
  let cgZ = vehicle.lengthCm / 2

  if (runningWeight > 0) {
    let wx = 0
    let wy = 0
    let wz = 0
    for (const p of placed) {
      wx += p.weightKg * (p.placedCoords.x + p.widthCm / 2)
      wy += p.weightKg * (p.placedCoords.y + p.heightCm / 2)
      wz += p.weightKg * (p.placedCoords.z + p.lengthCm / 2)
    }
    cgX = Math.round(wx / runningWeight)
    cgY = Math.round(wy / runningWeight)
    cgZ = Math.round(wz / runningWeight)
  }

  // Front/rear axle split estimate (z=0 is front cab bulkhead, z=lengthCm is rear door)
  const rearRatio = vehicle.lengthCm > 0 ? cgZ / vehicle.lengthCm : 0.5
  const clampedRear = Math.min(0.85, Math.max(0.15, rearRatio))
  const rearAxlePct = Math.round(clampedRear * 100)
  const frontAxlePct = 100 - rearAxlePct

  let cgStatus: PlacementResult['cgStatus'] = 'Balanced CG'
  if (totalWeightKg > vehicle.maxPayloadKg) {
    cgStatus = 'Overweight'
  } else if (frontAxlePct > 62) {
    cgStatus = 'Front Heavy'
  } else if (rearAxlePct > 62) {
    cgStatus = 'Rear Heavy'
  }

  // Keep totalCargoVol available via placedVol
  void totalCargoVol

  return {
    placed,
    unplaced,
    volumeUsedCm3: placedVol,
    volumeUtilizationPct,
    totalWeightKg,
    payloadUtilizationPct,
    centerOfGravity: { x: cgX, y: cgY, z: cgZ },
    frontAxlePct,
    rearAxlePct,
    cgStatus,
  }
}
