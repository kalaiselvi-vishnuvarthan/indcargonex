import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { Grid, Html, Line, OrbitControls } from '@react-three/drei'
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  Flag,
  Layers,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { getStopColorHex } from '../data/mockData'
import type { StopNumber, VehiclePreset } from '../types/cargo'

export interface ViewerPlacedBox {
  id: string
  description: string
  stopNumber: StopNumber
  senderId: string
  senderName: string
  weightKg: number
  fragile: boolean
  keepUpright: boolean
  stackable: boolean
  posX: number
  posY: number
  posZ: number
  rotW: number
  rotH: number
  rotL: number
  loadStep: number
  flaggedReason?: string
}

export interface Container3DViewerProps {
  vehicle: VehiclePreset
  placedBoxes: ViewerPlacedBox[]
  cg: { x: number; y: number; z: number }
  totalStops?: number
  focusedPkgId?: string | null
  flaggedIds?: string[]
  onSelectBox?: (box: ViewerPlacedBox) => void
  onFlagIssue?: (box: ViewerPlacedBox, reason: string) => void
}

type ColorMode = 'stop' | 'weight' | 'fragility' | 'sender'
type CameraPreset = 'iso' | 'side' | 'top' | 'rear'

const SENDER_PALETTE = [
  '#475569',
  '#0284C7',
  '#059669',
  '#B45309',
  '#0D9488',
  '#334155',
]

// Shared Three.js geometries reused across ALL boxes & markers to eliminate per-box allocations
const SHARED_UNIT_BOX_GEO = new THREE.BoxGeometry(1, 1, 1)
const SHARED_UNIT_EDGES_GEO = new THREE.EdgesGeometry(SHARED_UNIT_BOX_GEO, 15)
const SHARED_UNIT_PLANE_GEO = new THREE.PlaneGeometry(1, 1)
const SHARED_UNIT_RING_GEO = new THREE.RingGeometry(0.02, 0.045, 16)
const SHARED_CG_SPHERE_GEO = new THREE.SphereGeometry(0.075, 20, 20)
const SHARED_CG_RING_GEO = new THREE.RingGeometry(0.06, 0.095, 20)

const EDGE_MAT_DEFAULT = new THREE.LineBasicMaterial({ color: '#0F172A' })
const EDGE_MAT_ACTIVE = new THREE.LineBasicMaterial({ color: '#FACC15' })
const EDGE_MAT_FLAGGED = new THREE.LineBasicMaterial({ color: '#EF4444' })
const EDGE_MAT_GHOST = new THREE.LineBasicMaterial({
  color: '#94A3B8',
  transparent: true,
  opacity: 0.45,
})

const MARKER_MAT_FRAGILE = new THREE.MeshBasicMaterial({ color: '#F59E0B' })
const MARKER_MAT_UPRIGHT = new THREE.MeshBasicMaterial({
  color: '#FFFFFF',
  side: THREE.DoubleSide,
})
const MARKER_MAT_FLAGGED = new THREE.MeshBasicMaterial({ color: '#EF4444' })

const standardMatCache = new Map<string, THREE.MeshStandardMaterial>()
const ghostMatCache = new Map<string, THREE.MeshBasicMaterial>()

function getCachedStandardMaterial(
  color: string,
  isCurrent: boolean,
  isSelected: boolean,
  isFlagged: boolean,
): THREE.MeshStandardMaterial {
  const key = `${color}|${isCurrent ? 1 : 0}|${isSelected ? 1 : 0}|${isFlagged ? 1 : 0}`
  let mat = standardMatCache.get(key)
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.55,
      metalness: 0.05,
      emissive: isFlagged ? '#EF4444' : isCurrent ? '#F59E0B' : isSelected ? '#FFFFFF' : '#000000',
      emissiveIntensity: isFlagged ? 0.28 : isCurrent ? 0.35 : isSelected ? 0.2 : 0,
    })
    standardMatCache.set(key, mat)
  }
  return mat
}

function getCachedGhostMaterial(color: string, opacity = 0.07): THREE.MeshBasicMaterial {
  const key = `${color}|${opacity}`
  let mat = ghostMatCache.get(key)
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    })
    ghostMatCache.set(key, mat)
  }
  return mat
}

function getWeightHeatColor(weightKg: number, maxWeightKg: number): string {
  const ratio = maxWeightKg > 0 ? Math.min(1, weightKg / maxWeightKg) : 0
  if (ratio >= 0.72) return '#DC2626' // Heavy (Crimson)
  if (ratio >= 0.4) return '#D97706' // Medium (Amber)
  return '#0284C7' // Light (Sky Slate)
}

function getFragilityColor(box: ViewerPlacedBox): string {
  if (box.fragile) return '#D97706' // Fragile Amber
  if (box.keepUpright && !box.stackable) return '#0D9488' // Upright Non-stackable Teal
  if (box.keepUpright) return '#2563EB' // Keep Upright Blue
  return '#475569' // Standard Stackable Slate
}

function buildSenderColorMap(
  boxes: ViewerPlacedBox[],
): Map<string, { label: string; color: string }> {
  const map = new Map<string, { label: string; color: string }>()
  for (const b of boxes) {
    const key = b.senderId || 'USER'
    if (!map.has(key)) {
      map.set(key, {
        label: b.senderName || key,
        color: SENDER_PALETTE[map.size % SENDER_PALETTE.length],
      })
    }
  }
  return map
}

interface CameraRigProps {
  preset: CameraPreset
  presetTick: number
  vehicle: VehiclePreset
  invalidateSignal: string
}

const CameraRig: React.FC<CameraRigProps> = ({
  preset,
  presetTick,
  vehicle,
  invalidateSignal,
}) => {
  const { camera, invalidate } = useThree()
  const controlsRef = useRef<OrbitControlsImpl | null>(null)

  useEffect(() => {
    const L = vehicle.lengthCm / 100
    const W = vehicle.widthCm / 100
    const H = vehicle.heightCm / 100
    const maxDim = Math.max(L, W, H)

    let pos: [number, number, number] = [maxDim * 1.26, maxDim * 0.9, maxDim * 1.26]
    let targetY = H * 0.48
    if (preset === 'side') {
      pos = [maxDim * 1.72, H * 0.65, 0.01]
      targetY = H * 0.5
    } else if (preset === 'top') {
      pos = [-0.08, H + maxDim * 1.9, 0]
      targetY = H * 0.45
    } else if (preset === 'rear') {
      pos = [0, H * 0.72, L / 2 + maxDim * 1.28]
      targetY = H * 0.52
    }

    camera.position.set(pos[0], pos[1], pos[2])
    camera.lookAt(0, targetY, 0)
    if (controlsRef.current) {
      controlsRef.current.target.set(0, targetY, 0)
      controlsRef.current.update()
    }
    invalidate()
  }, [preset, presetTick, vehicle, camera, invalidate])

  useEffect(() => {
    invalidate()
  }, [invalidateSignal, invalidate])

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI / 2 - 0.02}
      minDistance={1.2}
      maxDistance={24}
    />
  )
}

interface CargoMeshProps {
  box: ViewerPlacedBox
  offsetX: number
  offsetZ: number
  colorMode: ColorMode
  maxWeightKg: number
  senderColor?: string
  isCurrent: boolean
  isSelected: boolean
  isGhost: boolean
  isFlagged: boolean
  onHover: (box: ViewerPlacedBox | null) => void
  onClick: (box: ViewerPlacedBox) => void
}

const CargoMesh: React.FC<CargoMeshProps> = React.memo(
  ({
    box,
    offsetX,
    offsetZ,
    colorMode,
    maxWeightKg,
    senderColor,
    isCurrent,
    isSelected,
    isGhost,
    isFlagged,
    onHover,
    onClick,
  }) => {
    const w = box.rotW / 100
    const h = box.rotH / 100
    const l = box.rotL / 100
    const cx = (box.posX + box.rotW / 2) / 100 - offsetX
    const cy = (box.posY + box.rotH / 2) / 100
    const cz = (box.posZ + box.rotL / 2) / 100 - offsetZ

    let baseColor = getStopColorHex(box.stopNumber || 1)
    if (colorMode === 'sender') {
      baseColor = senderColor || '#475569'
    } else if (colorMode === 'weight') {
      baseColor = getWeightHeatColor(box.weightKg, maxWeightKg)
    } else if (colorMode === 'fragility') {
      baseColor = getFragilityColor(box)
    }

    if (isGhost) {
      return (
        <group position={[cx, cy, cz]}>
          <mesh
            geometry={SHARED_UNIT_BOX_GEO}
            material={getCachedGhostMaterial(baseColor, 0.07)}
            scale={[w, h, l]}
          />
          <lineSegments
            geometry={SHARED_UNIT_EDGES_GEO}
            material={EDGE_MAT_GHOST}
            scale={[w, h, l]}
          />
        </group>
      )
    }

    const boxMat = getCachedStandardMaterial(baseColor, isCurrent, isSelected, isFlagged)
    const edgeMat = isFlagged
      ? EDGE_MAT_FLAGGED
      : isCurrent || isSelected
        ? EDGE_MAT_ACTIVE
        : EDGE_MAT_DEFAULT

    return (
      <group position={[cx, cy, cz]}>
        <mesh
          geometry={SHARED_UNIT_BOX_GEO}
          material={boxMat}
          scale={[w, h, l]}
          castShadow
          receiveShadow
          onPointerOver={(e) => {
            e.stopPropagation()
            onHover(box)
          }}
          onPointerOut={(e) => {
            e.stopPropagation()
            onHover(null)
          }}
          onClick={(e) => {
            e.stopPropagation()
            onClick(box)
          }}
        />
        <lineSegments
          geometry={SHARED_UNIT_EDGES_GEO}
          material={edgeMat}
          scale={[w, h, l]}
        />

        {box.fragile && (
          <mesh
            geometry={SHARED_UNIT_PLANE_GEO}
            material={MARKER_MAT_FRAGILE}
            position={[0, h / 2 + 0.004, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            scale={[Math.min(w * 0.45, 0.22), Math.min(l * 0.45, 0.22), 1]}
          />
        )}
        {box.keepUpright && (
          <mesh
            geometry={SHARED_UNIT_RING_GEO}
            material={MARKER_MAT_UPRIGHT}
            position={[w * 0.25, h / 2 + 0.005, -l * 0.25]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        )}
        {isFlagged && (
          <mesh
            geometry={SHARED_UNIT_PLANE_GEO}
            material={MARKER_MAT_FLAGGED}
            position={[-w * 0.25, h / 2 + 0.006, l * 0.25]}
            rotation={[-Math.PI / 2, 0, 0]}
            scale={[Math.min(w * 0.25, 0.14), Math.min(l * 0.25, 0.14), 1]}
          />
        )}
      </group>
    )
  },
)

CargoMesh.displayName = 'CargoMesh'

export const Container3DViewer: React.FC<Container3DViewerProps> = ({
  vehicle,
  placedBoxes,
  cg,
  totalStops = 1,
  focusedPkgId,
  flaggedIds = [],
  onSelectBox,
  onFlagIssue,
}) => {
  const [colorMode, setColorMode] = useState<ColorMode>('stop')
  const [showCg, setShowCg] = useState(true)
  const [showGhost, setShowGhost] = useState(true)
  const [unloadMode, setUnloadMode] = useState(false)
  const [xrayStopFilter, setXrayStopFilter] = useState<number | 'all'>('all')
  const [preset, setPreset] = useState<CameraPreset>('iso')
  const [presetTick, setPresetTick] = useState(0)
  const [hoveredBox, setHoveredBox] = useState<ViewerPlacedBox | null>(null)
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [flagDraft, setFlagDraft] = useState('')
  const [localFlagged, setLocalFlagged] = useState<Record<string, string>>({})
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  )

  useEffect(() => {
    const onVisibility = () => setIsPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const totalSteps = placedBoxes.length
  const focusedIdx = useMemo(
    () => (focusedPkgId ? placedBoxes.findIndex((b) => b.id === focusedPkgId) : -1),
    [focusedPkgId, placedBoxes],
  )

  const [stepOverride, setStepOverride] = useState<{
    focusKey: string | null
    value: number
    totalAtSet: number
  } | null>(null)

  const currentStep = useMemo(() => {
    if (
      stepOverride &&
      stepOverride.focusKey === (focusedPkgId ?? null) &&
      stepOverride.totalAtSet === totalSteps
    ) {
      return Math.max(0, Math.min(totalSteps, stepOverride.value))
    }
    if (focusedIdx !== -1) return focusedIdx + 1
    return totalSteps
  }, [stepOverride, focusedPkgId, focusedIdx, totalSteps])

  const setStep = (updater: number | ((prev: number) => number)) => {
    const nextVal = typeof updater === 'function' ? updater(currentStep) : updater
    setStepOverride({
      focusKey: focusedPkgId ?? null,
      value: Math.max(0, Math.min(totalSteps, nextVal)),
      totalAtSet: totalSteps,
    })
  }

  useEffect(() => {
    if (!isPlaying || totalSteps === 0 || !isPageVisible) return
    const timer = window.setInterval(() => {
      setStepOverride((prev) => {
        const cur =
          prev &&
          prev.focusKey === (focusedPkgId ?? null) &&
          prev.totalAtSet === totalSteps
            ? prev.value
            : currentStep
        if (unloadMode) {
          if (cur <= 0) {
            setIsPlaying(false)
            return { focusKey: focusedPkgId ?? null, value: 0, totalAtSet: totalSteps }
          }
          return { focusKey: focusedPkgId ?? null, value: cur - 1, totalAtSet: totalSteps }
        }
        if (cur >= totalSteps) {
          setIsPlaying(false)
          return {
            focusKey: focusedPkgId ?? null,
            value: totalSteps,
            totalAtSet: totalSteps,
          }
        }
        return {
          focusKey: focusedPkgId ?? null,
          value: cur + 1,
          totalAtSet: totalSteps,
        }
      })
    }, 340)
    return () => window.clearInterval(timer)
  }, [isPlaying, unloadMode, totalSteps, focusedPkgId, currentStep, isPageVisible])

  const senderColorMap = useMemo(() => buildSenderColorMap(placedBoxes), [placedBoxes])

  const maxWeightKg = useMemo(
    () => placedBoxes.reduce((m, b) => Math.max(m, b.weightKg || 1), 1),
    [placedBoxes],
  )

  const maxStop = useMemo(() => {
    const pkgMax = placedBoxes.reduce((m, b) => Math.max(m, b.stopNumber || 1), 1)
    return Math.max(1, totalStops || 1, pkgMax)
  }, [placedBoxes, totalStops])

  const dynamicStops = useMemo(
    () => Array.from({ length: maxStop }, (_, idx) => idx + 1),
    [maxStop],
  )

  // CG balance percentages & deterministic swap suggestion (memoized)
  const cgBalance = useMemo(() => {
    const frontRearPct =
      vehicle.lengthCm > 0
        ? Math.min(100, Math.max(0, Math.round((cg.z / vehicle.lengthCm) * 100)))
        : 50
    const frontPct = 100 - frontRearPct
    const rearPct = frontRearPct
    const rightPct =
      vehicle.widthCm > 0
        ? Math.min(100, Math.max(0, Math.round((cg.x / vehicle.widthCm) * 100)))
        : 50
    const leftPct = 100 - rightPct

    let swapSuggestion: string | null = null
    if (placedBoxes.length >= 2) {
      if (rearPct > 62) {
        const rearHeavy = [...placedBoxes]
          .filter((b) => b.posZ + b.rotL / 2 > vehicle.lengthCm * 0.55)
          .sort((a, b) => b.weightKg - a.weightKg)[0]
        const frontLight = [...placedBoxes]
          .filter((b) => b.posZ + b.rotL / 2 < vehicle.lengthCm * 0.45 && b.stopNumber === (rearHeavy?.stopNumber ?? b.stopNumber))
          .sort((a, b) => a.weightKg - b.weightKg)[0]
        if (rearHeavy && frontLight && rearHeavy.weightKg > frontLight.weightKg * 1.25) {
          swapSuggestion = `Rear-heavy (${rearPct}%): swap ${rearHeavy.id} (${rearHeavy.weightKg}kg) ↔ ${frontLight.id} (${frontLight.weightKg}kg)`
        } else {
          swapSuggestion = `Rear-heavy (${rearPct}%): shift heavy Stop ${maxStop} cargo forward toward cab`
        }
      } else if (frontPct > 62) {
        swapSuggestion = `Front-heavy (${frontPct}%): shift heavy non-fragile pallets slightly aft`
      } else if (Math.abs(leftPct - rightPct) > 22) {
        const heavySide = leftPct > rightPct ? 'left' : 'right'
        swapSuggestion = `Lateral offset (${leftPct}% L / ${rightPct}% R): move dense crate off ${heavySide} wall`
      }
    }

    return { frontPct, rearPct, leftPct, rightPct, swapSuggestion }
  }, [cg.x, cg.z, vehicle.lengthCm, vehicle.widthCm, placedBoxes, maxStop])

  const V_W = vehicle.widthCm / 100
  const V_H = vehicle.heightCm / 100
  const V_L = vehicle.lengthCm / 100
  const offsetX = V_W / 2
  const offsetZ = V_L / 2

  const cgWorld: [number, number, number] = [
    cg.x / 100 - offsetX,
    cg.y / 100,
    cg.z / 100 - offsetZ,
  ]

  const currentStepBox =
    currentStep > 0 ? placedBoxes[currentStep - 1] ?? null : null
  const activeDetailBox =
    (selectedBoxId ? placedBoxes.find((b) => b.id === selectedBoxId) : null) ||
    currentStepBox
  const inspectedBox = selectedBoxId
    ? placedBoxes.find((b) => b.id === selectedBoxId) ?? null
    : null

  const triggerPreset = (next: CameraPreset) => {
    setPreset(next)
    setPresetTick((t) => t + 1)
  }

  const flaggedSet = useMemo(() => {
    const s = new Set(flaggedIds)
    for (const id of Object.keys(localFlagged)) s.add(id)
    for (const b of placedBoxes) {
      if (b.flaggedReason) s.add(b.id)
    }
    return s
  }, [flaggedIds, localFlagged, placedBoxes])

  const invalidateSignal = `${placedBoxes.length}|${currentStep}|${colorMode}|${showCg}|${showGhost}|${xrayStopFilter}|${selectedBoxId}|${hoveredBox?.id}|${flaggedSet.size}|${vehicle.id}|${vehicle.lengthCm}|${vehicle.widthCm}|${vehicle.heightCm}`

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-[#F1F5F9]">
      {/* Floating Top Toolbar */}
      <div className="pointer-events-auto absolute top-3 left-3 z-10 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white/95 p-1">
        {(
          [
            { id: 'iso', label: 'Iso' },
            { id: 'top', label: 'Top' },
            { id: 'rear', label: 'Door' },
            { id: 'side', label: 'Side' },
          ] as const
        ).map((cam) => (
          <button
            key={cam.id}
            type="button"
            onClick={() => triggerPreset(cam.id)}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              preset === cam.id
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
            }`}
          >
            {cam.label}
          </button>
        ))}

        <span className="h-4 w-px bg-[#E2E8F0]" aria-hidden="true" />

        {/* Color Mode Switcher */}
        {(
          [
            { id: 'stop', label: 'Stop' },
            { id: 'weight', label: 'Weight' },
            { id: 'fragility', label: 'Fragility' },
            { id: 'sender', label: 'Sender' },
          ] as const
        ).map((cm) => (
          <button
            key={cm.id}
            type="button"
            onClick={() => setColorMode(cm.id)}
            className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors ${
              colorMode === cm.id
                ? 'border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                : 'text-[#475569] hover:bg-[#F1F5F9]'
            }`}
          >
            {cm.label}
          </button>
        ))}

        <span className="h-4 w-px bg-[#E2E8F0]" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setShowCg((v) => !v)}
          aria-pressed={showCg}
          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
            showCg
              ? 'border-[#0F172A] bg-[#0F172A] text-white'
              : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
          }`}
        >
          <Crosshair className="h-3 w-3" strokeWidth={1.75} />
          CG
        </button>

        <button
          type="button"
          onClick={() => setShowGhost((g) => !g)}
          aria-pressed={showGhost}
          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
            showGhost
              ? 'border-[#CBD5E1] bg-[#F1F5F9] text-[#0F172A]'
              : 'border-[#E2E8F0] bg-white text-[#64748B]'
          }`}
        >
          <Eye className="h-3 w-3" strokeWidth={1.75} />
          Ghost
        </button>

        {maxStop > 1 && (
          <>
            <span className="h-4 w-px bg-[#E2E8F0]" aria-hidden="true" />
            <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#64748B]">
              <Layers className="h-3 w-3" strokeWidth={1.75} />
              <span className="hidden sm:inline">X-Ray:</span>
              <button
                type="button"
                onClick={() => setXrayStopFilter('all')}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  xrayStopFilter === 'all'
                    ? 'bg-[#0F172A] text-white'
                    : 'bg-[#F8FAFC] text-[#475569] hover:bg-[#E2E8F0]'
                }`}
              >
                All
              </button>
              {dynamicStops.map((sn) => (
                <button
                  key={sn}
                  type="button"
                  onClick={() =>
                    setXrayStopFilter((prev) => (prev === sn ? 'all' : sn))
                  }
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    xrayStopFilter === sn
                      ? 'text-white'
                      : 'bg-[#F8FAFC] text-[#475569] hover:bg-[#E2E8F0]'
                  }`}
                  style={
                    xrayStopFilter === sn
                      ? { backgroundColor: getStopColorHex(sn) }
                      : undefined
                  }
                >
                  S{sn}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Floating Legend Top-Right */}
      <div className="pointer-events-auto absolute top-3 right-3 z-10 hidden max-w-[260px] flex-wrap items-center justify-end gap-2 rounded-lg border border-[#E2E8F0] bg-white/95 px-3 py-1.5 text-[11px] xl:flex">
        {colorMode === 'stop' &&
          dynamicStops.map((stopNum) => (
            <span key={stopNum} className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: getStopColorHex(stopNum) }}
              />
              Stop {stopNum}
            </span>
          ))}
        {colorMode === 'weight' && (
          <>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#0284C7]" /> Light
            </span>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#D97706]" /> Med
            </span>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#DC2626]" /> Heavy
            </span>
          </>
        )}
        {colorMode === 'fragility' && (
          <>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#D97706]" /> Fragile
            </span>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#2563EB]" /> Upright
            </span>
            <span className="inline-flex items-center gap-1 text-[#0F172A]">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#475569]" /> Stackable
            </span>
          </>
        )}
        {colorMode === 'sender' &&
          Array.from(senderColorMap.entries()).map(([key, info]) => (
            <span key={key} className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: info.color }}
              />
              <span className="max-w-[90px] truncate">{info.label}</span>
            </span>
          ))}
      </div>

      {/* Click-to-Inspect Floating Card with Flag Issue */}
      {inspectedBox && (
        <div className="pointer-events-auto absolute right-3 bottom-24 z-20 w-72 rounded-lg border border-[#CBD5E1] bg-white p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-bold text-[#0F172A]">
                  {inspectedBox.id}
                </span>
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                  style={{ backgroundColor: getStopColorHex(inspectedBox.stopNumber || 1) }}
                >
                  Stop {inspectedBox.stopNumber}
                </span>
                {flaggedSet.has(inspectedBox.id) && (
                  <span className="inline-flex items-center gap-0.5 rounded border border-[#FECACA] bg-[#FEF2F2] px-1 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
                    <AlertTriangle className="h-2.5 w-2.5" strokeWidth={1.75} />
                    Flagged
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-xs font-medium text-[#334155]">
                {inspectedBox.description}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedBoxId(null)}
              aria-label="Close box inspector"
              className="rounded p-0.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1.5 font-mono text-[10px] text-[#475569] tabular-nums">
            <div>Dims: {inspectedBox.rotW}×{inspectedBox.rotH}×{inspectedBox.rotL} cm</div>
            <div>Weight: {inspectedBox.weightKg} kg</div>
            <div>Coords: {inspectedBox.posX},{inspectedBox.posY},{inspectedBox.posZ}</div>
            <div>Step: #{inspectedBox.loadStep}</div>
          </div>

          {(localFlagged[inspectedBox.id] || inspectedBox.flaggedReason) && (
            <div className="mt-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[10px] font-medium text-[#B91C1C]">
              Issue: {localFlagged[inspectedBox.id] || inspectedBox.flaggedReason}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              const reason = flagDraft.trim() || 'Visual / stowage inspection flagged'
              setLocalFlagged((prev) => ({ ...prev, [inspectedBox.id]: reason }))
              onFlagIssue?.(inspectedBox, reason)
              setFlagDraft('')
            }}
            className="mt-2 flex items-center gap-1.5"
          >
            <input
              type="text"
              placeholder="Issue note (optional)..."
              value={flagDraft}
              onChange={(e) => setFlagDraft(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded border border-[#CBD5E1] px-2 text-[11px] text-[#0F172A]"
            />
            <button
              type="submit"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-[#B91C1C] px-2 text-[11px] font-semibold text-white hover:bg-[#991B1B]"
            >
              <Flag className="h-3 w-3" strokeWidth={1.75} />
              Flag Issue
            </button>
          </form>
        </div>
      )}

      {/* Three.js Studio Canvas */}
      <div className="relative h-[320px] sm:h-[360px] lg:h-auto lg:min-h-[280px] lg:flex-1">
        <Canvas
          shadows
          frameloop={isPageVisible ? (isPlaying ? 'always' : 'demand') : 'never'}
          dpr={[1, 2]}
          camera={{ position: [4.6, 3.3, 4.8], fov: 40, near: 0.1, far: 100 }}
        >
          <color attach="background" args={['#F1F5F9']} />
          <ambientLight intensity={0.75} />
          <directionalLight
            position={[6, 10, 6]}
            intensity={0.95}
            castShadow
            shadow-mapSize={[1024, 1024]}
          />
          <directionalLight position={[-5, 6, -4]} intensity={0.35} />

          <Grid
            position={[0, -0.002, 0]}
            args={[14, 14]}
            cellSize={0.5}
            cellThickness={0.6}
            cellColor="#CBD5E1"
            sectionSize={2}
            sectionThickness={1}
            sectionColor="#94A3B8"
            fadeDistance={18}
          />

          <CameraRig
            preset={preset}
            presetTick={presetTick}
            vehicle={vehicle}
            invalidateSignal={invalidateSignal}
          />

          {/* Container Shell */}
          <group>
            <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[V_W, V_L]} />
              <meshStandardMaterial color="#FFFFFF" roughness={0.9} />
            </mesh>

            {dynamicStops.map((stopNum) => {
              const sliceLen = V_L / maxStop
              const cabOrderIdx = maxStop - stopNum
              const centerZ = -V_L / 2 + sliceLen * (cabOrderIdx + 0.5)
              return (
                <mesh
                  key={stopNum}
                  position={[0, 0.003, centerZ]}
                  rotation={[-Math.PI / 2, 0, 0]}
                >
                  <planeGeometry args={[V_W * 0.96, sliceLen * 0.92]} />
                  <meshBasicMaterial
                    color={getStopColorHex(stopNum)}
                    transparent
                    opacity={xrayStopFilter === 'all' || xrayStopFilter === stopNum ? 0.14 : 0.04}
                  />
                </mesh>
              )
            })}

            <mesh
              geometry={SHARED_UNIT_BOX_GEO}
              scale={[V_W, V_H, V_L]}
              position={[0, V_H / 2, 0]}
            >
              <meshPhysicalMaterial
                color="#E2E8F0"
                transparent
                opacity={0.08}
                depthWrite={false}
              />
            </mesh>
            <lineSegments
              geometry={SHARED_UNIT_EDGES_GEO}
              material={EDGE_MAT_DEFAULT}
              scale={[V_W, V_H, V_L]}
              position={[0, V_H / 2, 0]}
            />

            <Html position={[0, V_H + 0.14, -V_L / 2 - 0.12]} center zIndexRange={[10, 0]}>
              <div className="pointer-events-none rounded border border-[#FED7AA] bg-[#FFF7ED]/95 px-2 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-[#C2410C]">
                CAB · Front (Stop {maxStop})
              </div>
            </Html>
            <Html position={[0, 0.12, V_L / 2 + 0.22]} center zIndexRange={[10, 0]}>
              <div className="pointer-events-none rounded border border-[#BFDBFE] bg-[#EFF6FF]/95 px-2 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-[#1D4ED8]">
                REAR DOOR · Unload First (Stop 1)
              </div>
            </Html>
          </group>

          {/* Placed Cargo Boxes */}
          {placedBoxes.map((box) => {
            const hiddenByStep = box.loadStep > currentStep
            const hiddenByXray =
              xrayStopFilter !== 'all' && box.stopNumber !== xrayStopFilter
            if (hiddenByStep && !showGhost) return null

            return (
              <CargoMesh
                key={box.id}
                box={box}
                offsetX={offsetX}
                offsetZ={offsetZ}
                colorMode={colorMode}
                maxWeightKg={maxWeightKg}
                senderColor={senderColorMap.get(box.senderId || 'USER')?.color}
                isCurrent={box.loadStep === currentStep}
                isSelected={box.id === selectedBoxId}
                isGhost={hiddenByStep || hiddenByXray}
                isFlagged={flaggedSet.has(box.id)}
                onHover={setHoveredBox}
                onClick={(b) => {
                  setSelectedBoxId(b.id)
                  setStep(b.loadStep)
                  onSelectBox?.(b)
                }}
              />
            )
          })}

          {hoveredBox && (
            <Html
              position={[
                (hoveredBox.posX + hoveredBox.rotW / 2) / 100 - offsetX,
                (hoveredBox.posY + hoveredBox.rotH) / 100 + 0.18,
                (hoveredBox.posZ + hoveredBox.rotL / 2) / 100 - offsetZ,
              ]}
              center
              zIndexRange={[40, 0]}
            >
              <div className="pointer-events-none rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] whitespace-nowrap text-[#0F172A]">
                <div className="font-mono font-semibold">
                  {hoveredBox.id} · Stop {hoveredBox.stopNumber}
                </div>
                <div className="text-[#475569]">{hoveredBox.description}</div>
                <div className="font-mono text-[10px] text-[#64748B]">
                  {hoveredBox.rotW}×{hoveredBox.rotH}×{hoveredBox.rotL} cm ·{' '}
                  {hoveredBox.weightKg} kg
                </div>
              </div>
            </Html>
          )}

          {showCg && placedBoxes.length > 0 && (
            <group>
              <mesh
                geometry={SHARED_CG_SPHERE_GEO}
                material={MARKER_MAT_FLAGGED}
                position={cgWorld}
              />
              <Line
                points={[cgWorld, [cgWorld[0], 0.004, cgWorld[2]]]}
                color="#EF4444"
                lineWidth={1.5}
                dashed
                dashSize={0.08}
                gapSize={0.05}
              />
              <mesh
                geometry={SHARED_CG_RING_GEO}
                material={MARKER_MAT_FLAGGED}
                position={[cgWorld[0], 0.005, cgWorld[2]]}
                rotation={[-Math.PI / 2, 0, 0]}
              />
            </group>
          )}
        </Canvas>
      </div>

      {/* Bottom Loading Sequence Strip + CG Balance & Swap Strip */}
      <div className="shrink-0 space-y-2 border-t border-[#E2E8F0] bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false)
                setStep((s) => (unloadMode ? Math.min(totalSteps, s + 1) : Math.max(0, s - 1)))
              }}
              aria-label="Previous step"
              className="rounded border border-[#E2E8F0] p-1 text-[#475569] hover:bg-[#F1F5F9]"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (unloadMode && currentStep <= 0) setStep(totalSteps)
                if (!unloadMode && currentStep >= totalSteps) setStep(0)
                setIsPlaying((p) => !p)
              }}
              className="inline-flex items-center gap-1 rounded bg-[#0F172A] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1E293B]"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3 w-3" strokeWidth={1.75} />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" strokeWidth={1.75} />
                  {unloadMode ? 'Play Unload' : 'Play'}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false)
                setStep((s) => (unloadMode ? Math.max(0, s - 1) : Math.min(totalSteps, s + 1)))
              }}
              aria-label="Next step"
              className="rounded border border-[#E2E8F0] p-1 text-[#475569] hover:bg-[#F1F5F9]"
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false)
                setUnloadMode((u) => {
                  const next = !u
                  setStep(next ? totalSteps : 0)
                  return next
                })
              }}
              aria-pressed={unloadMode}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                unloadMode
                  ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-[#F1F5F9]'
              }`}
              title="Toggle between LIFO loading order and Rear-Door-First unloading sequence"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
              {unloadMode ? 'Unload Mode' : 'Load Mode'}
            </button>
          </div>

          <input
            type="range"
            aria-label="Loading sequence step"
            min={0}
            max={totalSteps}
            value={currentStep}
            onChange={(e) => {
              setIsPlaying(false)
              setStep(Number(e.target.value))
            }}
            className="min-w-[120px] flex-1 accent-[#0F172A]"
          />

          <div className="font-mono text-[11px] text-[#0F172A] tabular-nums">
            {activeDetailBox ? (
              <span>
                Step {currentStep}/{totalSteps} · <strong>{activeDetailBox.id}</strong> ·{' '}
                {activeDetailBox.rotW}×{activeDetailBox.rotH}×{activeDetailBox.rotL} cm ·{' '}
                {activeDetailBox.weightKg} kg · S{activeDetailBox.stopNumber}
              </span>
            ) : (
              <span>Step 0/{totalSteps} · Container Empty</span>
            )}
          </div>
        </div>

        {/* CG Lateral Balance + Deterministic Swap Suggestion */}
        {placedBoxes.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-1.5 text-[10px]">
            <div className="flex items-center gap-3 font-mono text-[#64748B] tabular-nums">
              <span>
                F/R Balance: <strong className="text-[#0F172A]">{cgBalance.frontPct}% / {cgBalance.rearPct}%</strong>
              </span>
              <span>
                L/R Balance: <strong className="text-[#0F172A]">{cgBalance.leftPct}% / {cgBalance.rightPct}%</strong>
              </span>
            </div>
            {cgBalance.swapSuggestion ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#B45309]">
                <ArrowLeftRight className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                {cgBalance.swapSuggestion}
              </span>
            ) : (
              <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-medium text-[#047857]">
                Balanced Load Distribution
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
