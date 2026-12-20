import React, { useEffect, useRef } from 'react'
import { Box, CheckCircle2, Clock, MapPin, ShieldAlert, X } from 'lucide-react'
import type { CargoPackage, ScanEvent } from '../../types/cargo'
import { PackageTagList, StatusBadge, StopBadge } from './Badges'
import { QrGraphic } from './QrGraphic'

interface PackageDetailDrawerProps {
  pkg: CargoPackage | null
  scanEvents: ScanEvent[]
  onClose: () => void
  onNavigateToPlanner?: (pkgId: string) => void
}

export const PackageDetailDrawer: React.FC<PackageDetailDrawerProps> = ({
  pkg,
  scanEvents,
  onClose,
  onNavigateToPlanner,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (pkg && !dialog.open) {
      dialog.showModal()
    } else if (!pkg && dialog.open) {
      dialog.close()
    }
  }, [pkg])

  const pkgEvents = pkg
    ? scanEvents.filter((e) => e.packageId === pkg.id)
    : []

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="drawer-pkg-title"
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
      onClose={onClose}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-[460px] border-l border-[#E2E8F0] bg-white p-0 text-[#0F172A] backdrop:bg-[#0F172A]/40"
    >
      {pkg && (
        <div className="flex h-full flex-col">
          {/* Header */}
          <div className="flex items-start justify-between border-b border-[#E2E8F0] px-6 py-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold text-[#0F172A]">
                  {pkg.id}
                </span>
                <StatusBadge status={pkg.status} />
                <StopBadge stop={pkg.stopNumber} compact />
              </div>
              <h1
                id="drawer-pkg-title"
                className="mt-1 text-base font-semibold text-[#0F172A]"
              >
                {pkg.description}
              </h1>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close package detail drawer"
              className="rounded-md border border-[#E2E8F0] p-1.5 text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            {/* QR + Token */}
            <div className="flex items-center gap-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              {pkg.qrToken ? (
                <QrGraphic value={pkg.qrToken} size={88} />
              ) : (
                <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center rounded border border-dashed border-[#F59E0B] bg-[#FFFBEB] p-2 text-center font-mono text-[10px] font-semibold text-[#B45309]">
                  PENDING LOCK
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-[11px] font-medium tracking-wide text-[#94A3B8] uppercase">
                  Encrypted QR Token
                </div>
                {pkg.qrToken ? (
                  <div className="font-mono text-sm font-semibold text-[#0F172A]">
                    {pkg.qrToken}
                  </div>
                ) : (
                  <div className="inline-flex rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                    Generated after 3D alignment lock
                  </div>
                )}
                <div className="text-xs text-[#475569]">
                  Load Step{' '}
                  <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                    #{pkg.loadStep}
                  </span>{' '}
                  · Coordinates{' '}
                  <span className="font-mono text-[#0F172A] tabular-nums">
                    ({pkg.coordinates.x}, {pkg.coordinates.y}, {pkg.coordinates.z})
                  </span>
                </div>
              </div>
            </div>

            {/* Specs Grid */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border border-[#E2E8F0] p-3">
                <div className="text-[11px] font-medium text-[#94A3B8] uppercase">
                  Dimensions (L×W×H)
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                  {pkg.lengthCm} × {pkg.widthCm} × {pkg.heightCm} cm
                </div>
              </div>
              <div className="rounded-md border border-[#E2E8F0] p-3">
                <div className="text-[11px] font-medium text-[#94A3B8] uppercase">
                  Gross Weight
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                  {pkg.weightKg} kg
                </div>
              </div>
              <div className="rounded-md border border-[#E2E8F0] p-3">
                <div className="text-[11px] font-medium text-[#94A3B8] uppercase">
                  Sender
                </div>
                <div className="mt-1 text-xs font-medium text-[#0F172A]">
                  {pkg.senderName}
                </div>
                <div className="font-mono text-[11px] text-[#94A3B8]">{pkg.senderId}</div>
              </div>
              <div className="rounded-md border border-[#E2E8F0] p-3">
                <div className="text-[11px] font-medium text-[#94A3B8] uppercase">
                  Destination Stop
                </div>
                <div className="mt-1 text-xs font-medium text-[#0F172A]">
                  {pkg.receiverName}
                </div>
                <div className="font-mono text-[11px] text-[#94A3B8]">{pkg.receiverId}</div>
              </div>
            </div>

            {/* Handling Tags */}
            <div className="rounded-md border border-[#E2E8F0] p-3.5">
              <div className="mb-2 text-[11px] font-medium text-[#94A3B8] uppercase">
                Handling Constraints
              </div>
              <PackageTagList pkg={pkg} />
            </div>

            {/* Scan History */}
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-wide text-[#475569] uppercase">
                  Custody Scan History
                </h2>
                <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                  {pkgEvents.length} events
                </span>
              </div>
              {pkgEvents.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#CBD5E1] p-4 text-center text-xs text-[#94A3B8]">
                  No checkpoint scan events recorded yet. Manifested at origin.
                </div>
              ) : (
                <ol className="space-y-3">
                  {pkgEvents.map((ev) => {
                    const isAlert =
                      ev.result === 'wrong_stop' ||
                      ev.result === 'unexpected' ||
                      ev.result === 'missing_flag' ||
                      ev.result === 'invalid_signature'
                    const isWarn = ev.result === 'duplicate'
                    return (
                      <li
                        key={ev.id}
                        className="relative rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] capitalize">
                            {isAlert ? (
                              <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" strokeWidth={1.75} />
                            ) : isWarn ? (
                              <Clock className="h-3.5 w-3.5 text-[#F59E0B]" strokeWidth={1.75} />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" strokeWidth={1.75} />
                            )}
                            {ev.checkpoint.replace('_', ' ')}
                          </span>
                          <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                            {ev.timestamp}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#475569]">{ev.note}</p>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-[#94A3B8]">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" strokeWidth={1.75} />
                            {ev.location}
                          </span>
                          <span>
                            {ev.actorName} ({ev.actorRole})
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
            >
              Close
            </button>
            {onNavigateToPlanner && (
              <button
                type="button"
                onClick={() => {
                  onNavigateToPlanner(pkg.id)
                  onClose()
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B]"
              >
                <Box className="h-3.5 w-3.5" strokeWidth={1.75} />
                Locate in 3D Load Planner
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  )
}
