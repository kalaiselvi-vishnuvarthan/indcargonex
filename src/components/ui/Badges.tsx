import React from 'react'
import { AlertTriangle, ArrowUp, Layers } from 'lucide-react'
import { getStopColorTokens } from '../../data/mockData'
import type { CargoPackage, PackageStatus, StopNumber } from '../../types/cargo'

export const StopBadge: React.FC<{
  stop: StopNumber
  compact?: boolean
  city?: string
}> = ({ stop, compact = false, city }) => {
  if (!stop || stop <= 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium whitespace-nowrap text-[#B45309]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" aria-hidden="true" />
        Unassigned
      </span>
    )
  }

  const tokens = getStopColorTokens(stop)
  const label = city?.trim()
    ? `Stop ${stop} · ${city.trim()}`
    : stop === 1
      ? 'Stop 1 · Unload 1st'
      : `Stop ${stop}`

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{
        backgroundColor: tokens.bg,
        color: tokens.text,
        borderColor: tokens.border,
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: tokens.hex }}
        aria-hidden="true"
      />
      {compact ? `Stop ${stop}` : label}
    </span>
  )
}

const STATUS_STYLES: Record<
  PackageStatus,
  { label: string; classes: string; dot: string }
> = {
  expected: {
    label: 'Expected',
    classes: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
    dot: 'bg-[#64748B]',
  },
  collected: {
    label: 'Collected',
    classes: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dot: 'bg-[#2563EB]',
  },
  loaded: {
    label: 'Loaded',
    classes: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dot: 'bg-[#2563EB]',
  },
  in_transit: {
    label: 'In Transit',
    classes: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dot: 'bg-[#2563EB]',
  },
  delivered: {
    label: 'Delivered',
    classes: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    dot: 'bg-[#10B981]',
  },
  missing: {
    label: 'Missing',
    classes: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dot: 'bg-[#EF4444]',
  },
  unexpected: {
    label: 'Unexpected',
    classes: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dot: 'bg-[#EF4444]',
  },
  damaged: {
    label: 'Damaged',
    classes: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    dot: 'bg-[#F59E0B]',
  },
}

export const StatusBadge: React.FC<{ status: PackageStatus }> = ({ status }) => {
  const cfg = STATUS_STYLES[status] ?? {
    label: String(status || 'Unknown'),
    classes: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
    dot: 'bg-[#64748B]',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${cfg.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {cfg.label}
    </span>
  )
}

export const PackageTagList: React.FC<{ pkg: Pick<CargoPackage, 'fragile' | 'keepUpright' | 'stackable'> }> = ({
  pkg,
}) => {
  if (!pkg.fragile && !pkg.keepUpright && pkg.stackable) {
    return <span className="text-xs text-[#94A3B8]">Standard</span>
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {pkg.fragile && (
        <span
          className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-1.5 py-0.5 text-[11px] font-medium text-[#B45309]"
          title="Fragile cargo"
        >
          <AlertTriangle className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
          Fragile
        </span>
      )}
      {pkg.keepUpright && (
        <span
          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[11px] font-medium text-[#475569]"
          title="Keep upright"
        >
          <ArrowUp className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
          Upright
        </span>
      )}
      {!pkg.stackable && (
        <span
          className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[11px] font-medium text-[#B91C1C]"
          title="Do not stack on top"
        >
          <Layers className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
          No-Stack
        </span>
      )}
    </div>
  )
}
