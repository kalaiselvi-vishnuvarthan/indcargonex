import type {
  CargoCoordinates,
  CargoPackage,
  PlacementResult,
  VehiclePreset,
} from '../types/cargo'

export interface BalanceBoxInput {
  id: string
  weightKg: number
  stopNumber?: number
  posX: number
  posY: number
  posZ: number
  rotW: number
  rotH: number
  rotL: number
}

export interface ContainerBalanceResult {
  cg: { x: number; y: number; z: number }
  frontPct: number
  rearPct: number
  leftPct: number
  rightPct: number
  cgStatus: PlacementResult['cgStatus']
  swapSuggestion: string | null
}

/**
 * Single source of truth for Front/Rear and Left/Right Center-of-Gravity calculations.
 * Convention across backend optimizer, 3D viewer, Overview, and Load Studio:
 * - z = 0 is Cab / Front bulkhead
 * - z = lengthCm is Rear Door (Stop 1 unload side)
 * - rearPct = (cg.z / lengthCm) * 100
 * - frontPct = 100 - rearPct
 */
export function computeContainerBalanceFromCg(
  cg: { x: number; y: number; z: number },
  vehicleLengthCm: number,
  vehicleWidthCm: number,
  maxPayloadKg: number,
  totalWeightKg: number,
  placedBoxes: BalanceBoxInput[] = [],
): ContainerBalanceResult {
  const safeL = vehicleLengthCm > 0 ? vehicleLengthCm : 1
  const safeW = vehicleWidthCm > 0 ? vehicleWidthCm : 1

  const rawRearPct = Math.min(100, Math.max(0, (cg.z / safeL) * 100))
  const rawFrontPct = 100 - rawRearPct
  const frontPct = Math.round(rawFrontPct)
  const rearPct = 100 - frontPct

  const rawRightPct = Math.min(100, Math.max(0, (cg.x / safeW) * 100))
  const rawLeftPct = 100 - rawRightPct
  const leftPct = Math.round(rawLeftPct)
  const rightPct = 100 - leftPct

  let cgStatus: PlacementResult['cgStatus'] = 'Balanced CG'
  if (maxPayloadKg > 0 && totalWeightKg > maxPayloadKg) {
    cgStatus = 'Overweight'
  } else if (frontPct > 62) {
    cgStatus = 'Front Heavy'
  } else if (rearPct > 62) {
    cgStatus = 'Rear Heavy'
  }

  let swapSuggestion: string | null = null
  if (placedBoxes.length >= 2) {
    const maxStop = placedBoxes.reduce((m, b) => Math.max(m, b.stopNumber || 1), 1)
    if (rearPct > 62) {
      const rearHeavy = [...placedBoxes]
        .filter((b) => b.posZ + b.rotL / 2 > safeL * 0.55)
        .sort((a, b) => b.weightKg - a.weightKg)[0]
      const frontLight = [...placedBoxes]
        .filter(
          (b) =>
            b.posZ + b.rotL / 2 < safeL * 0.45 &&
            (b.stopNumber || 1) === (rearHeavy?.stopNumber || 1),
        )
        .sort((a, b) => a.weightKg - b.weightKg)[0]
      if (rearHeavy && frontLight && rearHeavy.weightKg > frontLight.weightKg * 1.25) {
        swapSuggestion = `Rear-heavy (${rearPct.toFixed(0)}%): swap ${rearHeavy.id} (${rearHeavy.weightKg}kg) ↔ ${frontLight.id} (${frontLight.weightKg}kg)`
      } else {
        swapSuggestion = `Rear-heavy (${rearPct.toFixed(0)}%): shift heavy Stop ${maxStop} cargo forward toward cab`
      }
    } else if (frontPct > 62) {
      const frontHeavy = [...placedBoxes]
        .filter((b) => b.posZ + b.rotL / 2 < safeL * 0.45)
        .sort((a, b) => b.weightKg - a.weightKg)[0]
      const rearLight = [...placedBoxes]
        .filter(
          (b) =>
            b.posZ + b.rotL / 2 > safeL * 0.55 &&
            (b.stopNumber || 1) === (frontHeavy?.stopNumber || 1),
        )
        .sort((a, b) => a.weightKg - b.weightKg)[0]
      if (frontHeavy && rearLight && frontHeavy.weightKg > rearLight.weightKg * 1.25) {
        swapSuggestion = `Front-heavy (${frontPct.toFixed(0)}%): swap ${frontHeavy.id} (${frontHeavy.weightKg}kg) ↔ ${rearLight.id} (${rearLight.weightKg}kg)`
      } else {
        swapSuggestion = `Front-heavy (${frontPct.toFixed(0)}%): shift heavy pallets aft toward rear zone`
      }
    } else if (Math.abs(leftPct - rightPct) > 22) {
      const heavySide = leftPct > rightPct ? 'left' : 'right'
      swapSuggestion = `Lateral offset (${leftPct.toFixed(0)}% L / ${rightPct.toFixed(0)}% R): move dense crate off ${heavySide} wall`
    }
  }

  return {
    cg,
    frontPct,
    rearPct,
    leftPct,
    rightPct,
    cgStatus,
    swapSuggestion,
  }
}

export function computeContainerBalance(
  placedBoxes: BalanceBoxInput[],
  vehicleLengthCm: number,
  vehicleWidthCm: number,
  vehicleHeightCm: number,
  maxPayloadKg: number,
  explicitTotalWeightKg?: number,
): ContainerBalanceResult {
  const placedWeight = placedBoxes.reduce((sum, b) => sum + (b.weightKg || 0), 0)
  const effectiveWeight = explicitTotalWeightKg ?? placedWeight

  const cg =
    placedWeight > 0
      ? {
          x:
            Math.round(
              (placedBoxes.reduce((s, b) => s + b.weightKg * (b.posX + b.rotW / 2), 0) /
                placedWeight) *
                10,
            ) / 10,
          y:
            Math.round(
              (placedBoxes.reduce((s, b) => s + b.weightKg * (b.posY + b.rotH / 2), 0) /
                placedWeight) *
                10,
            ) / 10,
          z:
            Math.round(
              (placedBoxes.reduce((s, b) => s + b.weightKg * (b.posZ + b.rotL / 2), 0) /
                placedWeight) *
                10,
            ) / 10,
        }
      : {
          x: Math.round((vehicleWidthCm / 2) * 10) / 10,
          y: Math.round((vehicleHeightCm / 3) * 10) / 10,
          z: Math.round((vehicleLengthCm / 2) * 10) / 10,
        }

  return computeContainerBalanceFromCg(
    cg,
    vehicleLengthCm,
    vehicleWidthCm,
    maxPayloadKg,
    effectiveWeight,
    placedBoxes,
  )
}

/**
 * Deterministic 3D LIFO zone-aware shelf-packer for IndCargoNex.
 *
 * Coordinate system (cm):
 * - x: 0 (left wall) -> vehicle.widthCm (right wall)
 * - y: 0 (floor) -> vehicle.heightCm (roof)
 * - z: 0 (cab bulkhead) -> vehicle.lengthCm (rear door)
 */
export function computeLoadPlan(
  packages: CargoPackage[],
  vehicle: VehiclePreset,
): PlacementResult {
  const ordered = [...packages].sort((a, b) => {
    if (a.stopNumber !== b.stopNumber) return b.stopNumber - a.stopNumber
    if (a.fragile !== b.fragile) return a.fragile ? 1 : -1
    if (a.stackable !== b.stackable) return a.stackable ? -1 : 1
    return b.weightKg - a.weightKg
  })

  const placed: Array<CargoPackage & { placedCoords: CargoCoordinates }> = []
  const unplaced: Array<{ pkg: CargoPackage; reason: string }> = []

  let sliceZ = 0
  let sliceDepth = 0
  let colX = 0
  let colWidth = 0
  let stackY = 0
  let colNonStackable = false
  let currentStop: number | null = null
  let runningWeight = 0

  for (const pkg of ordered) {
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
      return (
        pkg.widthCm <= colWidth &&
        pkg.lengthCm <= sliceDepth &&
        stackY + pkg.heightCm <= vehicle.heightCm
      )
    }

    if (!tryFitInCurrentColumn()) {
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

  const balance = computeContainerBalance(
    placed.map((p) => ({
      id: p.id,
      weightKg: p.weightKg,
      stopNumber: p.stopNumber,
      posX: p.placedCoords.x,
      posY: p.placedCoords.y,
      posZ: p.placedCoords.z,
      rotW: p.widthCm,
      rotH: p.heightCm,
      rotL: p.lengthCm,
    })),
    vehicle.lengthCm,
    vehicle.widthCm,
    vehicle.heightCm,
    vehicle.maxPayloadKg,
    totalWeightKg,
  )

  void totalCargoVol

  return {
    placed,
    unplaced,
    volumeUsedCm3: placedVol,
    volumeUtilizationPct,
    totalWeightKg,
    payloadUtilizationPct,
    centerOfGravity: balance.cg,
    frontAxlePct: balance.frontPct,
    rearAxlePct: balance.rearPct,
    cgStatus: balance.cgStatus,
  }
}
