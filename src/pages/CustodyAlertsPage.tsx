import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Search,
  ShieldAlert,
  UserCheck,
} from 'lucide-react'
import { StatusBadge, StopBadge } from '../components/ui/Badges'
import type { ApiCustodyStopSummary } from '../services/api'
import type {
  CargoPackage,
  DiscrepancyAlert,
  DiscrepancyStatus,
  ScanEvent,
  StopConfig,
} from '../types/cargo'

interface CustodyAlertsPageProps {
  shipmentId?: string
  hasShipment: boolean
  packages: CargoPackage[]
  scanEvents: ScanEvent[]
  discrepancies: DiscrepancyAlert[]
  stopSummary?: ApiCustodyStopSummary[]
  totalStops?: number
  stopsConfig?: StopConfig[]
  onUpdateDiscrepancyStatus: (id: string, status: DiscrepancyStatus) => void
  onSelectPackage: (pkg: CargoPackage) => void
  onNavigate?: (screen: 'load-studio') => void
}

export const CustodyAlertsPage: React.FC<CustodyAlertsPageProps> = ({
  shipmentId = '',
  hasShipment,
  packages,
  scanEvents,
  discrepancies,
  stopSummary = [],
  totalStops = 1,
  stopsConfig = [],
  onUpdateDiscrepancyStatus,
  onSelectPackage,
  onNavigate,
}) => {
  const [activeTab, setActiveTab] = useState<'queue' | 'timeline'>('queue')
  const [selectedPkgId, setSelectedPkgId] = useState<string>('')
  const [pkgSearch, setPkgSearch] = useState('')
  void shipmentId

  const scopedStopSummary = useMemo(() => {
    const validStopNumbers = new Set<number>()
    for (let n = 1; n <= Math.max(1, totalStops); n++) validStopNumbers.add(n)
    for (const c of stopsConfig) {
      if (c.stopNumber >= 1) validStopNumbers.add(c.stopNumber)
    }
    for (const p of packages) {
      if (p.stopNumber >= 1) validStopNumbers.add(p.stopNumber)
    }
    const cityByStop = new Map(stopsConfig.map((s) => [s.stopNumber, s.city]))
    return stopSummary
      .filter((st) => validStopNumbers.has(st.stop_number))
      .map((st) => {
        const cfgCity = cityByStop.get(st.stop_number)
        return cfgCity && (!st.receiver_name || st.receiver_name.startsWith('Stop '))
          ? { ...st, receiver_name: `Stop ${st.stop_number} · ${cfgCity}` }
          : st
      })
  }, [stopSummary, totalStops, stopsConfig, packages])

  const counts = useMemo(() => {
    const active = discrepancies.filter((d) => d.status !== 'resolved')
    return {
      totalOpen: discrepancies.filter((d) => d.status === 'open').length,
      missing: active.filter((d) => d.type === 'missing_package').length,
      wrongStop: active.filter(
        (d) =>
          d.type === 'wrong_stop_scan' ||
          d.type === 'unexpected_qr' ||
          d.type === 'invalid_signature',
      ).length,
      rbacDenied: active.filter(
        (d) =>
          d.type === 'unauthorized_sender' ||
          d.type === 'unauthorized_receiver',
      ).length,
      duplicate: active.filter((d) => d.type === 'duplicate_scan').length,
    }
  }, [discrepancies])

  const filteredPackages = useMemo(() => {
    const q = pkgSearch.trim().toLowerCase()
    if (!q) return packages
    return packages.filter((p) =>
      `${p.id} ${p.description} ${p.qrToken}`.toLowerCase().includes(q),
    )
  }, [packages, pkgSearch])

  const selectedPkg =
    packages.find((p) => p.id === selectedPkgId) || packages[0] || null

  const custodyEvents = useMemo(() => {
    if (!selectedPkg) return []
    return scanEvents.filter((e) => e.packageId === selectedPkg.id)
  }, [selectedPkg, scanEvents])

  if (!hasShipment) {
    return (
      <div className="p-5 lg:p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-[#94A3B8]" strokeWidth={1.5} />
          <h2 className="mt-3 text-base font-semibold text-[#0F172A]">
            No Shipment Selected for Custody Audit
          </h2>
          <p className="mt-1 text-xs text-[#64748B]">
            Create a shipment, finalize 3D container alignment, and perform QR scans to monitor chain of custody.
          </p>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('load-studio')}
              className="mt-4 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
            >
              Go to Load Studio
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5 p-5 lg:p-6">
      {/* Top Alert Summary Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4 ${
          counts.totalOpen > 0
            ? 'border-[#FECACA] bg-[#FEF2F2]'
            : 'border-[#A7F3D0] bg-[#ECFDF5]'
        }`}
      >
        <div className="flex items-start gap-3">
          {counts.totalOpen > 0 ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" strokeWidth={1.75} />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#047857]" strokeWidth={1.75} />
          )}
          <div>
            <h2
              className={`text-sm font-semibold ${
                counts.totalOpen > 0 ? 'text-[#B91C1C]' : 'text-[#047857]'
              }`}
            >
              {counts.totalOpen > 0
                ? `${counts.totalOpen} Open Critical Discrepancies Require Custody Sign-off`
                : 'All Custody Discrepancies Resolved'}
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Active breakdown: <span className="font-mono font-semibold">{counts.missing}</span> missing ·{' '}
              <span className="font-mono font-semibold">{counts.wrongStop}</span> wrong/tampered/unexpected ·{' '}
              <span className="font-mono font-semibold">{counts.rbacDenied}</span> unauthorized UID ·{' '}
              <span className="font-mono font-semibold">{counts.duplicate}</span> duplicate warning
            </p>
          </div>
        </div>

        {/* 2-Tab Switcher */}
        <div
          role="tablist"
          aria-label="Custody view tabs"
          className="flex items-center rounded-md border border-[#E2E8F0] bg-white p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            onClick={() => setActiveTab('queue')}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              activeTab === 'queue'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Discrepancy Queue ({discrepancies.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timeline'}
            onClick={() => setActiveTab('timeline')}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              activeTab === 'timeline'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Chain-of-Custody Timeline
          </button>
        </div>
      </div>

      {/* Turso Stop Delivery & Short-Delivered Summary */}
      {scopedStopSummary.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {scopedStopSummary.map((st) => (
            <div
              key={st.stop_number}
              className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3"
            >
              <div className="flex items-center justify-between gap-2">
                <StopBadge stop={st.stop_number} compact />
                <span className="font-mono text-[11px] font-semibold text-[#0F172A] tabular-nums">
                  {st.delivered} / {st.total} delivered
                </span>
              </div>
              <div className="mt-1.5 truncate text-xs font-medium text-[#475569]">
                {st.receiver_name}
              </div>
              <div className="mt-1 flex items-center gap-3 font-mono text-[11px] text-[#64748B] tabular-nums">
                <span>Missing: <strong className={st.missing > 0 ? 'text-[#B91C1C]' : 'text-[#0F172A]'}>{st.missing}</strong></span>
                <span>Pending/Short: <strong>{st.short_delivered}</strong></span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 1: Discrepancy Queue */}
      {activeTab === 'queue' && (
        <section className="space-y-3">
          {discrepancies.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-xs text-[#64748B]">
              No discrepancies flagged for this shipment. All scan checkpoints are clear.
            </div>
          ) : (
          discrepancies.map((alert) => {
            const pkg = packages.find((p) => p.id === alert.packageId)
            return (
              <article
                key={alert.id}
                className="rounded-lg border border-[#E2E8F0] bg-white p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold break-all text-[#64748B]">
                        {alert.id}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${
                          alert.severity === 'critical'
                            ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                            : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                        {alert.severity}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${
                          alert.status === 'resolved'
                            ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                            : alert.status === 'under_review'
                              ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                              : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                        }`}
                      >
                        {alert.status.replace('_', ' ')}
                      </span>
                      <span className="max-w-full rounded bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-xs font-semibold break-all text-[#0F172A]">
                        {alert.packageId}
                      </span>
                      {alert.expectedStop && (
                        <StopBadge stop={alert.expectedStop} compact />
                      )}
                    </div>

                    <h3 className="text-sm font-semibold break-all text-[#0F172A]">
                      {alert.title}
                    </h3>
                    {alert.qrToken && alert.qrToken !== alert.packageId && (
                      <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[11px] break-all text-[#475569]">
                        Token: {alert.qrToken}
                      </div>
                    )}
                    <p className="max-w-3xl text-xs leading-relaxed text-[#475569]">
                      {alert.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-[#64748B]">
                      <span>
                        Sender: <strong className="text-[#0F172A]">{alert.senderName}</strong>
                      </span>
                      <span>
                        Expected Receiver:{' '}
                        <strong className="text-[#0F172A]">{alert.receiverName}</strong>
                      </span>
                      <span>
                        Checkpoint:{' '}
                        <strong className="font-mono text-[#0F172A] uppercase">
                          {alert.actualCheckpoint.replace('_', ' ')}
                        </strong>
                      </span>
                      <span className="font-mono tabular-nums">{alert.reportedAt}</span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {pkg && (
                      <button
                        type="button"
                        onClick={() => onSelectPackage(pkg)}
                        className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                      >
                        Inspect Package
                      </button>
                    )}
                    {alert.status !== 'under_review' && alert.status !== 'resolved' && (
                      <button
                        type="button"
                        onClick={() => onUpdateDiscrepancyStatus(alert.id, 'under_review')}
                        className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-xs font-medium text-[#B45309] hover:bg-[#FEF3C7]"
                      >
                        Mark Under Review
                      </button>
                    )}
                    {alert.status !== 'resolved' ? (
                      <button
                        type="button"
                        onClick={() => onUpdateDiscrepancyStatus(alert.id, 'resolved')}
                        className="rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B]"
                      >
                        Resolve
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onUpdateDiscrepancyStatus(alert.id, 'open')}
                        className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })
          )}
        </section>
      )}

      {/* Tab 2: Chain-of-Custody Timeline */}
      {activeTab === 'timeline' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Package Picker */}
          <section className="flex flex-col rounded-lg border border-[#E2E8F0] bg-white lg:col-span-4">
            <div className="border-b border-[#E2E8F0] p-4">
              <label htmlFor="custody-pkg-search" className="sr-only">
                Search packages for custody timeline
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]"
                  strokeWidth={1.75}
                />
                <input
                  id="custody-pkg-search"
                  type="search"
                  placeholder="Select or search package ID..."
                  value={pkgSearch}
                  onChange={(e) => setPkgSearch(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-2.5 pl-8 text-xs text-[#0F172A]"
                />
              </div>
            </div>
            <div className="max-h-[480px] divide-y divide-[#F1F5F9] overflow-y-auto">
              {filteredPackages.map((p) => {
                const selected = selectedPkg?.id === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPkgId(p.id)}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors ${
                      selected ? 'bg-[#F1F5F9]' : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0F172A]">
                          {p.id}
                        </span>
                        <StopBadge stop={p.stopNumber} compact />
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#475569]">
                        {p.description}
                      </div>
                    </div>
                    <StatusBadge status={p.status} />
                  </button>
                )
              })}
            </div>
          </section>

          {/* Right Vertical Timeline */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-6 lg:col-span-8">
            {selectedPkg ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-[#0F172A]">
                        {selectedPkg.id}
                      </span>
                      <span
                        title={selectedPkg.qrToken || undefined}
                        className="max-w-[220px] truncate font-mono text-xs text-[#64748B]"
                      >
                        {selectedPkg.qrToken || 'PENDING ALIGNMENT'}
                      </span>
                      <StatusBadge status={selectedPkg.status} />
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-[#0F172A]">
                      {selectedPkg.description}
                    </h3>
                  </div>
                  <StopBadge stop={selectedPkg.stopNumber} />
                </div>

                {custodyEvents.length === 0 ? (
                  <div className="mt-6 rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                    No QR scan events recorded in Turso yet for {selectedPkg.id}. Scan this package in QR Verification to build its chain of custody.
                  </div>
                ) : (
                <ol className="relative mt-6 space-y-5 border-l-2 border-[#E2E8F0] pl-6">
                  {custodyEvents.map((ev) => {
                    const isErr =
                      ev.result === 'wrong_stop' ||
                      ev.result === 'unexpected' ||
                      ev.result === 'missing_flag' ||
                      ev.result === 'invalid_signature' ||
                      ev.result === 'unauthorized_sender' ||
                      ev.result === 'unauthorized_receiver'
                    const isWarn = ev.result === 'duplicate'
                    return (
                      <li key={ev.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={`absolute top-1 -left-[31px] flex h-4 w-4 items-center justify-center rounded-full border-2 border-white ${
                            isErr
                              ? 'bg-[#EF4444]'
                              : isWarn
                                ? 'bg-[#F59E0B]'
                                : 'bg-[#10B981]'
                          }`}
                        />
                        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-[#0F172A] capitalize">
                                {ev.checkpoint.replace('_', ' ')} Checkpoint
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  isErr
                                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                                    : isWarn
                                      ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                                      : 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                }`}
                              >
                                {ev.result.replace('_', ' ')}
                              </span>
                            </div>
                            <span className="inline-flex items-center gap-1 font-mono text-xs text-[#64748B] tabular-nums">
                              <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                              {ev.timestamp}
                            </span>
                          </div>

                          <p className="mt-1.5 text-xs text-[#475569]">{ev.note}</p>

                          <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-[#64748B]">
                            <span className="inline-flex items-center gap-1">
                              <UserCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <strong className="text-[#0F172A]">{ev.actorName}</strong>
                              <span className="rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-[10px] font-medium">
                                {ev.actorRole}
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} />
                              {ev.location}
                            </span>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ol>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[#94A3B8]">
                Select a package to inspect its chain of custody.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
