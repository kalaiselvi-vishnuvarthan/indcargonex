import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  Package,
  PackagePlus,
  Plus,
  Search,
  ShieldAlert,
  Truck,
} from 'lucide-react'
import { PackageTagList, StatusBadge, StopBadge } from '../components/ui/Badges'
import { buildDynamicStopZones } from '../data/mockData'
import { API_BASE_URL } from '../services/api'
import type {
  AuthUser,
  BackendHealth,
  CargoPackage,
  DiscrepancyAlert,
  NavScreen,
  PlacementResult,
  ScanEvent,
  StopConfig,
  VehiclePreset,
} from '../types/cargo'

interface OverviewPageProps {
  shipmentId?: string
  hasShipment: boolean
  isInitialLoading?: boolean
  isLoadingShipment?: boolean
  packages: CargoPackage[]
  scanEvents: ScanEvent[]
  discrepancies: DiscrepancyAlert[]
  placement: PlacementResult
  activeVehicle: VehiclePreset
  totalStops?: number
  stopsConfig?: StopConfig[]
  authUser: AuthUser | null
  backendHealth: BackendHealth
  onSelectPackage: (pkg: CargoPackage) => void
  onNavigate: (screen: NavScreen) => void
  onOpenNewShipment: () => void
  onOpenAuth: () => void
}

type ManifestTab = 'all' | 'flagged' | number
type SortKey = 'id' | 'description' | 'senderName' | 'stopNumber' | 'weightKg' | 'status'

export const OverviewPage: React.FC<OverviewPageProps> = ({
  shipmentId = '',
  hasShipment,
  isInitialLoading = false,
  isLoadingShipment = false,
  packages,
  scanEvents,
  discrepancies,
  placement,
  activeVehicle,
  totalStops = 1,
  stopsConfig,
  authUser,
  backendHealth,
  onSelectPackage,
  onNavigate,
  onOpenNewShipment,
  onOpenAuth,
}) => {
  const [tab, setTab] = useState<ManifestTab>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [senderFilter, setSenderFilter] = useState<string>('all')
  const [sortKey, setSortKey] = useState<SortKey>('id')
  const [sortAsc, setSortAsc] = useState(true)

  const dynamicStops = useMemo(
    () => buildDynamicStopZones(totalStops, stopsConfig, packages),
    [totalStops, stopsConfig, packages],
  )

  const openDiscrepancies = discrepancies.filter((d) => d.status === 'open')
  const flaggedCount = packages.filter(
    (p) => p.status === 'missing' || p.status === 'unexpected' || p.status === 'damaged',
  ).length

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = packages.filter((p) => {
      if (typeof tab === 'number' && p.stopNumber !== tab) return false
      if (
        tab === 'flagged' &&
        p.status !== 'missing' &&
        p.status !== 'unexpected' &&
        p.status !== 'damaged'
      ) {
        return false
      }
      if (senderFilter !== 'all' && p.senderId !== senderFilter) return false
      if (q) {
        const hay = `${p.id} ${p.qrToken || ''} ${p.description} ${p.senderName} ${p.receiverName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      const av = a[sortKey]
      const bv = b[sortKey]
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortAsc ? av - bv : bv - av
      }
      return sortAsc
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av))
    })
  }, [packages, tab, senderFilter, searchQuery, sortKey, sortAsc])

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev)
    } else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const uniqueSenders = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of packages) {
      if (!map.has(p.senderId)) map.set(p.senderId, p.senderName)
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [packages])

  // Stop verification progress breakdown
  const stopStats = useMemo(() => {
    return dynamicStops.map((stop) => {
      const stopPkgs = packages.filter((p) => p.stopNumber === stop.stopNumber)
      const verified = stopPkgs.filter(
        (p) =>
          p.status !== 'expected' &&
          p.status !== 'missing' &&
          p.status !== 'damaged',
      ).length
      const delivered = stopPkgs.filter((p) => p.status === 'delivered').length
      const missing = stopPkgs.filter((p) => p.status === 'missing').length
      return {
        ...stop,
        total: stopPkgs.length,
        verified,
        delivered,
        missing,
      }
    })
  }, [dynamicStops, packages])

  return (
    <div className="space-y-5 p-5 lg:p-6">
      {backendHealth.checked && !backendHealth.connected && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C]"
        >
          <span>
            <strong>API Disconnected:</strong> Live FastAPI backend is unreachable at{' '}
            <code className="font-mono text-[11px]">{API_BASE_URL}</code>. Ensure the backend service is running for Gemini AI extraction, alignment locking, and QR verification.
          </span>
        </div>
      )}

      {authUser && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">
              Verified Account
            </span>
            <span className="text-xs font-medium text-[#0F172A]">
              {authUser.name} · {authUser.organization}
            </span>
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              UID: {authUser.uid}
            </span>
            {authUser.email ? (
              <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                {authUser.email}
              </span>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
              >
                Bind Email / Gmail
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenNewShipment}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E293B]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              <span>New Shipment</span>
            </button>
            {hasShipment && (
              <button
                type="button"
                onClick={() => onNavigate('load-studio')}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F1F5F9]"
              >
                <PackagePlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Open Load Studio</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top KPI Row */}
      <section aria-label="Shipment KPIs" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* KPI 1 */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#64748B]">Total Packages</span>
            <Package className="h-4 w-4 text-[#94A3B8]" strokeWidth={1.75} />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
            {packages.length}
          </div>
          <div className="mt-1.5 text-xs text-[#64748B]">
            {uniqueSenders.length} senders · {dynamicStops.length} delivery stop{dynamicStops.length > 1 ? 's' : ''}
          </div>
        </div>

        {/* KPI 2 */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#64748B]">Volume Utilization</span>
            <span className="font-mono text-[11px] font-medium text-[#64748B]">
              {activeVehicle.code}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
              {placement.volumeUtilizationPct.toFixed(1)}%
            </span>
            <span className="text-xs text-[#64748B]">{activeVehicle.name}</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#F1F5F9]">
            <div
              className="h-full rounded-full bg-[#0F172A] transition-all"
              style={{ width: `${Math.min(100, placement.volumeUtilizationPct)}%` }}
            />
          </div>
        </div>

        {/* KPI 3 */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#64748B]">Payload Used</span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                placement.cgStatus === 'Balanced CG'
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : placement.cgStatus === 'Overweight'
                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                    : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
              }`}
            >
              {placement.cgStatus} ({placement.frontAxlePct.toFixed(0)}% F / {placement.rearAxlePct.toFixed(0)}% R)
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-[#0F172A]">
              {placement.totalWeightKg.toLocaleString()}
            </span>
            <span className="text-xs text-[#64748B]">
              / {activeVehicle.maxPayloadKg.toLocaleString()} kg
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#F1F5F9]">
            <div
              className={`h-full rounded-full transition-all ${
                placement.payloadUtilizationPct > 100 ? 'bg-[#EF4444]' : 'bg-[#0D9488]'
              }`}
              style={{ width: `${Math.min(100, placement.payloadUtilizationPct)}%` }}
            />
          </div>
        </div>

        {/* KPI 4 */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#64748B]">Open Discrepancies</span>
            <ShieldAlert
              className={`h-4 w-4 ${
                openDiscrepancies.length > 0 ? 'text-[#EF4444]' : 'text-[#10B981]'
              }`}
              strokeWidth={1.75}
            />
          </div>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
              {openDiscrepancies.length}
            </span>
            {openDiscrepancies.length > 0 ? (
              <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-medium text-[#B91C1C]">
                Action Required
              </span>
            ) : (
              <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                All Clear
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('custody-alerts')}
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
          >
            Inspect Custody & Alerts
            <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
          </button>
        </div>
      </section>

      {!hasShipment ? (
        isInitialLoading ? (
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
              <Loader2 className="h-5 w-5 animate-spin text-[#0F172A]" strokeWidth={1.75} />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-[#0F172A]">
              Loading shipments from Turso...
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-[#64748B]">
              Syncing manifests, 3D container layouts, and custody timelines.
            </p>
          </section>
        ) : (
        <section className="rounded-lg border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
            <Truck className="h-6 w-6 text-[#64748B]" strokeWidth={1.75} />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#0F172A]">
            No shipments yet — create your first shipment.
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-[#64748B]">
            Create a shipment, allot 10-digit Sender/Receiver UIDs, add cargo via Gemini AI / file upload / manual entry, and finalize 3D container alignment.
          </p>
          <button
            type="button"
            onClick={onOpenNewShipment}
            className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            <span>New Shipment</span>
          </button>
        </section>
        )
      ) : isLoadingShipment && packages.length === 0 ? (
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-10 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
            <Loader2 className="h-5 w-5 animate-spin text-[#0F172A]" strokeWidth={1.75} />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-[#0F172A]">
            Loading {shipmentId} manifest &amp; 3D placement...
          </h2>
        </section>
      ) : (
      /* Main Grid: 8 cols left / 4 cols right */
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Manifest Summary Table */}
        <section className="flex flex-col rounded-lg border border-[#E2E8F0] bg-white xl:col-span-8">
          <div className="border-b border-[#E2E8F0] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Active Shipment Manifest
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Click any package row to inspect QR token, placement coordinates, and scan custody log.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('load-studio')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                >
                  <Truck className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Load Studio
                </button>
              </div>
            </div>

            {/* Filter Tabs + Search + Sender Select */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
                {[
                  { id: 'all' as const, label: `All ${packages.length}` },
                  ...dynamicStops.map((s) => ({
                    id: s.stopNumber as ManifestTab,
                    label: `Stop ${s.stopNumber}`,
                  })),
                  { id: 'flagged' as const, label: `Flagged (${flaggedCount})` },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                      tab === item.id
                        ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                        : 'border border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <search className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]"
                    strokeWidth={1.75}
                  />
                  <input
                    type="search"
                    aria-label="Search manifest packages"
                    placeholder="Search ID, QR, item..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-44 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-2.5 pl-8 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white sm:w-52"
                  />
                </div>
                <select
                  aria-label="Filter by sender"
                  value={senderFilter}
                  onChange={(e) => setSenderFilter(e.target.value)}
                  className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#0F172A]"
                >
                  <option value="all">All Senders</option>
                  {uniqueSenders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </search>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-semibold tracking-wide text-[#475569] uppercase">
                  <th scope="col" className="px-3.5 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('id')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Package ID
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th scope="col" className="px-3.5 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('description')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Item
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th scope="col" className="px-3.5 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('senderName')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Sender
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th scope="col" className="px-3.5 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('stopNumber')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Stop
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th scope="col" className="px-3.5 py-3">Dimensions</th>
                  <th scope="col" className="px-3.5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('weightKg')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Weight
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                  <th scope="col" className="px-3.5 py-3">Tags</th>
                  <th scope="col" className="min-w-[116px] px-3.5 py-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('status')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Status
                      <ArrowDownUp className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredPackages.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-10 text-center text-xs text-[#94A3B8]"
                    >
                      No packages match the current filter criteria.
                    </td>
                  </tr>
                ) : (
                  filteredPackages.map((pkg) => (
                    <tr
                      key={pkg.id}
                      onClick={() => onSelectPackage(pkg)}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onSelectPackage(pkg)
                        }
                      }}
                      className="cursor-pointer transition-colors hover:bg-[#F8FAFC] focus-visible:bg-[#EFF6FF]"
                    >
                      <td className="px-3.5 py-3 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                        <div>{pkg.id}</div>
                        <div
                          title={pkg.qrToken || undefined}
                          className="max-w-[165px] truncate text-[10px] font-normal text-[#94A3B8]"
                        >
                          {pkg.qrToken || (
                            <span className="text-[#B45309]">PENDING ALIGNMENT</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3 font-medium text-[#0F172A]">
                        {pkg.description}
                      </td>
                      <td className="px-3.5 py-3 text-[#475569] whitespace-nowrap">
                        {pkg.senderName}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <StopBadge stop={pkg.stopNumber} compact />
                      </td>
                      <td className="px-3.5 py-3 font-mono text-[#475569] tabular-nums whitespace-nowrap">
                        {pkg.lengthCm}×{pkg.widthCm}×{pkg.heightCm} cm
                      </td>
                      <td className="px-3.5 py-3 text-right font-mono font-medium text-[#0F172A] tabular-nums whitespace-nowrap">
                        {pkg.weightKg} kg
                      </td>
                      <td className="px-3.5 py-3">
                        <PackageTagList pkg={pkg} />
                      </td>
                      <td className="min-w-[116px] px-3.5 py-3 whitespace-nowrap">
                        <StatusBadge status={pkg.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Stop Progress + Recent QR Scan Feed */}
        <div className="space-y-5 xl:col-span-4">
          {/* Mini Stop Progress Card */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Stop Verification Progress
              </h2>
              <span className="font-mono text-[11px] text-[#94A3B8]">LIFO Route</span>
            </div>

            <div className="mt-4 space-y-3.5">
              {stopStats.map((s) => {
                const countText =
                  s.stopNumber === 1
                    ? `${s.delivered}/${s.total}`
                    : `${s.verified}/${s.total}`
                const pct =
                  s.total > 0
                    ? Math.round(
                        ((s.stopNumber === 1 ? s.delivered : s.verified) / s.total) * 100,
                      )
                    : 0

                return (
                  <div
                    key={s.id}
                    className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StopBadge stop={s.stopNumber} />
                      <span className="font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
                        {countText}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748B]">
                      <span>{s.name}</span>
                      <span>
                        {s.missing > 0
                          ? `${s.missing} missing`
                          : s.stopNumber === 1
                            ? 'Unloading'
                            : 'Verified'}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: s.colorHex }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          {/* Recent QR Scan Feed */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Recent QR Scan Feed
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('qr-verification')}
                className="text-xs font-medium text-[#2563EB] hover:underline"
              >
                Open Scanner
              </button>
            </div>

            <ol className="mt-4 space-y-3">
              {scanEvents.length === 0 ? (
                <li className="rounded-md border border-dashed border-[#CBD5E1] p-4 text-center text-xs text-[#94A3B8]">
                  No QR scan events recorded yet.
                </li>
              ) : (
              scanEvents.slice(0, 7).map((ev) => {
                const isErr =
                  ev.result === 'wrong_stop' ||
                  ev.result === 'unexpected' ||
                  ev.result === 'missing_flag' ||
                  ev.result === 'invalid_signature'
                const isDup = ev.result === 'duplicate'
                const timeShort = ev.timestamp.split(' ')[1] || ev.timestamp

                return (
                  <li
                    key={ev.id}
                    className="flex items-start gap-3 border-b border-[#F1F5F9] pb-3 last:border-b-0 last:pb-0"
                  >
                    <div className="mt-0.5 shrink-0">
                      {isErr ? (
                        <AlertTriangle
                          className="h-4 w-4 text-[#EF4444]"
                          strokeWidth={1.75}
                        />
                      ) : isDup ? (
                        <Clock
                          className="h-4 w-4 text-[#F59E0B]"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <CheckCircle2
                          className="h-4 w-4 text-[#10B981]"
                          strokeWidth={1.75}
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0F172A]">
                          {ev.packageId}
                        </span>
                        <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                          {timeShort}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[#475569]">
                        {ev.note}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[#94A3B8]">
                        <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-medium text-[#475569] capitalize">
                          {ev.checkpoint.replace('_', ' ')}
                        </span>
                        <span>· {ev.actorRole}</span>
                      </div>
                    </div>
                  </li>
                )
              })
              )}
            </ol>
          </section>
        </div>
      </div>
      )}
    </div>
  )
}
