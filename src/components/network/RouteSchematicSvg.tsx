import React, { useMemo } from 'react'
import { useLiveContainerBeacon } from '../../hooks/useContainerNetwork'
import type { ContainerNode } from '../../types/network'
import { resolveLocationCoord } from '../../utils/networkGeo'

interface RouteSchematicSvgProps {
  container: ContainerNode
}

export const RouteSchematicSvg: React.FC<RouteSchematicSvgProps> = ({ container }) => {
  const liveLocation = useLiveContainerBeacon(container.id, container.location)

  const geometry = useMemo(() => {
    const legs = container.legs
    const count = Math.max(1, legs.length)
    const width = 620
    const height = 148
    const padX = 56
    const usableW = width - padX * 2
    const baseY = 92

    const nodeNames: string[] =
      legs.length > 0
        ? [legs[0].from, ...legs.map((l) => l.to)]
        : [container.origin, container.destination]

    const points = nodeNames.map((name, idx) => ({
      name,
      x: nodeNames.length === 1 ? width / 2 : padX + (usableW * idx) / (nodeNames.length - 1),
      y: baseY,
    }))

    const segments = legs.map((leg, idx) => {
      const p1 = points[idx]
      const p2 = points[idx + 1]
      const isSea = leg.mode === 'sea'
      const midX = (p1.x + p2.x) / 2
      const arcLift = isSea ? Math.max(36, 56 - count * 5) : 0
      const pathD = isSea
        ? `M ${p1.x} ${p1.y} Q ${midX} ${p1.y - arcLift} ${p2.x} ${p2.y}`
        : `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`
      return {
        leg,
        idx,
        p1,
        p2,
        isSea,
        pathD,
        labelX: midX,
        labelY: isSea ? p1.y - arcLift * 0.56 - 8 : p1.y - 12,
      }
    })

    // Compute live beacon position along active leg when liveBroadcast is ON
    let beaconPt: { x: number; y: number } | null = null
    if (container.liveBroadcast && segments.length > 0) {
      const activeIdx = Math.min(container.activeLegIndex, segments.length - 1)
      const seg = segments[activeIdx]
      let t = 0.5
      if (liveLocation) {
        const sGeo = resolveLocationCoord(seg.leg.from)
        const eGeo = resolveLocationCoord(seg.leg.to)
        const dLat = eGeo.lat - sGeo.lat
        const dLng = eGeo.lng - sGeo.lng
        const denom = dLat * dLat + dLng * dLng
        if (denom > 0.0001) {
          const rawT =
            ((liveLocation.lat - sGeo.lat) * dLat +
              (liveLocation.lng - sGeo.lng) * dLng) /
            denom
          t = Math.max(0.08, Math.min(0.92, rawT))
        }
      }
      if (seg.isSea) {
        const ctrlY = seg.p1.y - Math.max(36, 56 - count * 5)
        const inv = 1 - t
        beaconPt = {
          x: inv * inv * seg.p1.x + 2 * inv * t * seg.labelX + t * t * seg.p2.x,
          y: inv * inv * seg.p1.y + 2 * inv * t * ctrlY + t * t * seg.p2.y,
        }
      } else {
        beaconPt = {
          x: seg.p1.x + (seg.p2.x - seg.p1.x) * t,
          y: seg.p1.y + (seg.p2.y - seg.p1.y) * t,
        }
      }
    }

    return { width, height, points, segments, beaconPt }
  }, [container.legs, container.origin, container.destination, container.liveBroadcast, container.activeLegIndex, liveLocation])

  return (
    <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-3 font-medium text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-5 border-t-2 border-dashed border-[#0891B2]" />
            Sea Leg (Port-to-Port)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-5 border-t-2 border-[#D97706]" />
            Land Leg (Truck / Rail)
          </span>
        </div>
        <span className="font-mono text-[#64748B]">
          {container.liveBroadcast ? 'LIVE BEACON ACTIVE' : 'Broadcast OFF (Static Corridor)'}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}
        className="h-36 w-full overflow-visible"
        role="img"
        aria-label={`Intermodal route schematic for ${container.name}`}
      >
        {/* Segments */}
        {geometry.segments.map((seg) => {
          const isCurrent = seg.idx === container.activeLegIndex
          const stroke = seg.isSea ? '#0891B2' : '#D97706'
          return (
            <g key={seg.leg.id}>
              <path
                d={seg.pathD}
                fill="none"
                stroke={stroke}
                strokeWidth={isCurrent ? 3 : 2}
                strokeDasharray={seg.isSea ? '6 5' : undefined}
                strokeLinecap="round"
                opacity={isCurrent ? 1 : 0.65}
              />
              <text
                x={seg.labelX}
                y={seg.labelY}
                textAnchor="middle"
                className="fill-[#475569] font-mono text-[9px] font-semibold"
              >
                {seg.leg.mode === 'sea'
                  ? 'SEA'
                  : seg.leg.mode === 'land_rail'
                    ? 'RAIL'
                    : 'TRUCK'}
              </text>
            </g>
          )
        })}

        {/* Waypoint Nodes */}
        {geometry.points.map((pt, idx) => {
          const isFirst = idx === 0
          const isLast = idx === geometry.points.length - 1
          return (
            <g key={`${pt.name}-${idx}`}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isFirst || isLast ? 6 : 5}
                fill={isFirst || isLast ? '#0F172A' : '#FFFFFF'}
                stroke="#0F172A"
                strokeWidth={2}
              />
              <text
                x={pt.x}
                y={pt.y + 20}
                textAnchor="middle"
                className="fill-[#0F172A] font-sans text-[10px] font-semibold"
              >
                {pt.name.length > 20 ? `${pt.name.slice(0, 18)}…` : pt.name}
              </text>
            </g>
          )
        })}

        {/* Pulsing Beacon Dot ONLY when Live Broadcast is ON */}
        {container.liveBroadcast && geometry.beaconPt && (
          <g>
            <circle
              cx={geometry.beaconPt.x}
              cy={geometry.beaconPt.y}
              r={10}
              fill="#06B6D4"
              opacity={0.25}
              className="animate-ping"
              style={{ transformOrigin: `${geometry.beaconPt.x}px ${geometry.beaconPt.y}px` }}
            />
            <circle
              cx={geometry.beaconPt.x}
              cy={geometry.beaconPt.y}
              r={5.5}
              fill="#0891B2"
              stroke="#FFFFFF"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>
    </div>
  )
}
