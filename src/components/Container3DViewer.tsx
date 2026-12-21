import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { Edges, Grid, Html, Line, OrbitControls } from '@react-three/drei'
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  Pause,
  Play,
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
}

export interface Container3DViewerProps {
  vehicle: VehiclePreset
  placedBoxes: ViewerPlacedBox[]
  cg: { x: number; y: number; z: number }
  totalStops?: number
  focusedPkgId?: string | null
  onSelectBox?: (box: ViewerPlacedBox) => void
}

type ColorMode = 'stop' | 'sender'
type CameraPreset = 'iso' | 'side' | 'top' | 'rear'

const SENDER_PALETTE = [
  '#475569',
  '#0284C7',
  '#059669',
  '#B45309',
  '#0D9488',
  '#334155',
]

function buildSenderColorMap(boxes: ViewerPlacedBox[]): Map<string, { label: string; color: string }> {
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
}

const CameraRig: React.FC<CameraRigProps> = ({ preset, presetTick, vehicle }) => {
  const { camera } = useThree()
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
      // Negative X offset keeps container length (-Z Cab to +Z Rear) horizontal across landscape canvas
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
  }, [preset, presetTick, vehicle, camera])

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
  senderColor?: string
  isCurrent: boolean
  isSelected: boolean
  isGhost: boolean
  onHover: (box: ViewerPlacedBox | null) => void
  onClick: (box: ViewerPlacedBox) => void
}

const CargoMesh: React.FC<CargoMeshProps> = ({
  box,
  offsetX,
  offsetZ,
  colorMode,
  senderColor,
  isCurrent,
  isSelected,
  isGhost,
  onHover,
  onClick,
}) => {
  const w = box.rotW / 100
  const h = box.rotH / 100
  const l = box.rotL / 100
  const cx = (box.posX + box.rotW / 2) / 100 - offsetX
  const cy = (box.posY + box.rotH / 2) / 100
  const cz = (box.posZ + box.rotL / 2) / 100 - offsetZ

  const baseColor =
    colorMode === 'stop'
      ? getStopColorHex(box.stopNumber || 1)
      : senderColor || '#475569'

  if (isGhost) {
    return (
      <group position={[cx, cy, cz]}>
        <mesh>
          <boxGeometry args={[w, h, l]} />
          <meshBasicMaterial color={baseColor} transparent opacity={0.06} depthWrite={false} />
          <Edges color="#94A3B8" threshold={15} />
        </mesh>
      </group>
    )
  }

  return (
    <group position={[cx, cy, cz]}>
      <mesh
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
      >
        <boxGeometry args={[w, h, l]} />
        <meshStandardMaterial
          color={baseColor}
          roughness={0.55}
          metalness={0.05}
          emissive={isCurrent ? '#F59E0B' : isSelected ? '#FFFFFF' : '#000000'}
          emissiveIntensity={isCurrent ? 0.35 : isSelected ? 0.2 : 0}
        />
        <Edges
          color={isCurrent || isSelected ? '#FACC15' : '#0F172A'}
          threshold={15}
        />
      </mesh>

      {/* Subtle top markers for Fragile / Keep Upright */}
      {box.fragile && (
        <mesh position={[0, h / 2 + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[Math.min(w * 0.45, 0.22), Math.min(l * 0.45, 0.22)]} />
          <meshBasicMaterial color="#F59E0B" />
        </mesh>
      )}
      {box.keepUpright && (
        <mesh position={[w * 0.25, h / 2 + 0.005, -l * 0.25]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.02, 0.045, 16]} />
          <meshBasicMaterial color="#FFFFFF" side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  )
}

export const Container3DViewer: React.FC<Container3DViewerProps> = ({
  vehicle,
  placedBoxes,
  cg,
  totalStops = 1,
  focusedPkgId,
  onSelectBox,
}) => {
  const [colorMode, setColorMode] = useState<ColorMode>('stop')
  const [showCg, setShowCg] = useState(true)
  const [showGhost, setShowGhost] = useState(true)
  const [preset, setPreset] = useState<CameraPreset>('iso')
  const [presetTick, setPresetTick] = useState(0)
  const [hoveredBox, setHoveredBox] = useState<ViewerPlacedBox | null>(null)
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  const totalSteps = placedBoxes.length
  const focusedIdx = focusedPkgId
    ? placedBoxes.findIndex((b) => b.id === focusedPkgId)
    : -1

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
    if (!isPlaying || totalSteps === 0) return
    const timer = window.setInterval(() => {
      setStepOverride((prev) => {
        const cur =
          prev &&
          prev.focusKey === (focusedPkgId ?? null) &&
          prev.totalAtSet === totalSteps
            ? prev.value
            : currentStep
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
  }, [isPlaying, totalSteps, focusedPkgId, currentStep])

  const senderColorMap = useMemo(() => buildSenderColorMap(placedBoxes), [placedBoxes])

  const maxStop = useMemo(() => {
    const pkgMax = placedBoxes.reduce((m, b) => Math.max(m, b.stopNumber || 1), 1)
    return Math.max(1, totalStops || 1, pkgMax)
  }, [placedBoxes, totalStops])

  const dynamicStops = useMemo(
    () => Array.from({ length: maxStop }, (_, idx) => idx + 1),
    [maxStop],
  )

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

  const triggerPreset = (next: CameraPreset) => {
    setPreset(next)
    setPresetTick((t) => t + 1)
  }

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-[#F1F5F9]">
      {/* Floating Top Toolbar */}
      <div className="pointer-events-auto absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white/95 p-1">
        {(
          [
            { id: 'iso', label: 'Iso' },
            { id: 'side', label: 'Side' },
            { id: 'top', label: 'Top' },
            { id: 'rear', label: 'Rear Door' },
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

        <button
          type="button"
          onClick={() => setColorMode((m) => (m === 'stop' ? 'sender' : 'stop'))}
          className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
        >
          {colorMode === 'stop' ? 'By Stop' : 'By Sender'}
        </button>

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
      </div>

      {/* Floating Legend Top-Right */}
      <div className="pointer-events-auto absolute top-3 right-3 z-10 hidden max-w-[320px] flex-wrap items-center justify-end gap-2 rounded-lg border border-[#E2E8F0] bg-white/95 px-3 py-1.5 text-[11px] sm:flex">
        {colorMode === 'stop' ? (
          dynamicStops.map((stopNum) => (
            <span key={stopNum} className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: getStopColorHex(stopNum) }}
              />
              Stop {stopNum}
            </span>
          ))
        ) : (
          Array.from(senderColorMap.entries()).map(([key, info]) => (
            <span key={key} className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
              <span
                className="h-2.5 w-2.5 rounded-xs"
                style={{ backgroundColor: info.color }}
              />
              <span className="max-w-[90px] truncate">{info.label}</span>
            </span>
          ))
        )}
      </div>

      {/* Three.js Studio Canvas */}
      <div className="relative h-[320px] sm:h-[360px] lg:h-auto lg:min-h-[280px] lg:flex-1">
        <Canvas
          shadows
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

          <CameraRig preset={preset} presetTick={presetTick} vehicle={vehicle} />

          {/* Container Shell */}
          <group>
            {/* Floor plate */}
            <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[V_W, V_L]} />
              <meshStandardMaterial color="#FFFFFF" roughness={0.9} />
            </mesh>

            {/* Dynamic Floor Zone Strips: Stop N (Cab Z=0) -> ... -> Stop 1 (Rear Door) */}
            {dynamicStops.map((stopNum) => {
              // Deepest stop (maxStop) near -V_L/2 (Cab); Stop 1 near +V_L/2 (Rear Door)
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
                    opacity={0.12}
                  />
                </mesh>
              )
            })}

            {/* Translucent glass walls + dark slate wireframe */}
            <mesh position={[0, V_H / 2, 0]}>
              <boxGeometry args={[V_W, V_H, V_L]} />
              <meshPhysicalMaterial
                color="#E2E8F0"
                transparent
                opacity={0.08}
                depthWrite={false}
              />
              <Edges color="#334155" threshold={15} />
            </mesh>

            {/* Compact Cab & Rear Door Html Pills (framed clearly across Iso/Side/Top/Rear Door) */}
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
            if (box.loadStep > currentStep && !showGhost) return null
            return (
              <CargoMesh
                key={box.id}
                box={box}
                offsetX={offsetX}
                offsetZ={offsetZ}
                colorMode={colorMode}
                senderColor={senderColorMap.get(box.senderId || 'USER')?.color}
                isCurrent={box.loadStep === currentStep}
                isSelected={box.id === selectedBoxId}
                isGhost={box.loadStep > currentStep}
                onHover={setHoveredBox}
                onClick={(b) => {
                  setSelectedBoxId(b.id)
                  setStep(b.loadStep)
                  onSelectBox?.(b)
                }}
              />
            )
          })}

          {/* Hover Tooltip in 3D */}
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

          {/* Toggleable Center of Gravity Sphere & Drop Line to Floor */}
          {showCg && placedBoxes.length > 0 && (
            <group>
              <mesh position={cgWorld}>
                <sphereGeometry args={[0.075, 20, 20]} />
                <meshStandardMaterial color="#EF4444" roughness={0.3} />
              </mesh>
              <Line
                points={[
                  cgWorld,
                  [cgWorld[0], 0.004, cgWorld[2]],
                ]}
                color="#EF4444"
                lineWidth={1.5}
                dashed
                dashSize={0.08}
                gapSize={0.05}
              />
              <mesh position={[cgWorld[0], 0.005, cgWorld[2]]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.06, 0.095, 20]} />
                <meshBasicMaterial color="#EF4444" side={THREE.DoubleSide} />
              </mesh>
            </group>
          )}
        </Canvas>
      </div>

      {/* Bottom Loading Sequence Strip + Selected Box Details */}
      <div className="shrink-0 border-t border-[#E2E8F0] bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false)
                setStep((s) => Math.max(0, s - 1))
              }}
              aria-label="Previous step"
              className="rounded border border-[#E2E8F0] p-1 text-[#475569] hover:bg-[#F1F5F9]"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (currentStep >= totalSteps) setStep(0)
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
                  Play
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false)
                setStep((s) => Math.min(totalSteps, s + 1))
              }}
              aria-label="Next step"
              className="rounded border border-[#E2E8F0] p-1 text-[#475569] hover:bg-[#F1F5F9]"
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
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
            className="min-w-[140px] flex-1 accent-[#0F172A]"
          />

          <div className="font-mono text-[11px] text-[#0F172A] tabular-nums">
            {activeDetailBox ? (
              <span>
                Step {currentStep} / {totalSteps} · <strong>{activeDetailBox.id}</strong> ·{' '}
                {activeDetailBox.rotW}×{activeDetailBox.rotH}×{activeDetailBox.rotL} cm ·{' '}
                {activeDetailBox.weightKg} kg · Stop {activeDetailBox.stopNumber}
              </span>
            ) : (
              <span>Step 0 / {totalSteps} · Container Empty</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
