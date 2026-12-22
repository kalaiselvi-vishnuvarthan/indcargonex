import React, { useState } from 'react'
import { Check, ChevronDown, Copy, Menu, Plus, UserCheck } from 'lucide-react'
import { API_BASE_URL } from '../../services/api'
import type { AuthUser, BackendHealth, NavScreen, ShipmentSummary } from '../../types/cargo'

interface HeaderProps {
  activeScreen: NavScreen
  shipments: ShipmentSummary[]
  activeShipmentId: string
  onSelectShipment: (id: string) => void
  authUser: AuthUser | null
  onOpenAuth: () => void
  onOpenNewShipment: () => void
  onOpenMobileNav: () => void
  totalPackages: number
  hasHydratedActivePackages?: boolean
  backendHealth: BackendHealth
  isInitialLoading?: boolean
  isBackgroundSyncing?: boolean
}

const SCREEN_TITLES: Record<NavScreen, string> = {
  overview: 'Overview Dashboard',
  'network-overview': 'Intermodal Sea Network',
  'load-studio': 'Load Studio',
  'cross-docking': 'Cross-Dock & Seal',
  'qr-verification': 'QR Verification Console',
  'custody-alerts': 'Custody & Alerts',
  'reports-labels': 'Reports & QR Labels',
}

export const Header: React.FC<HeaderProps> = ({
  activeScreen,
  shipments,
  activeShipmentId,
  onSelectShipment,
  authUser,
  onOpenAuth,
  onOpenNewShipment,
  onOpenMobileNav,
  totalPackages,
  hasHydratedActivePackages = true,
  backendHealth,
  isInitialLoading = false,
  isBackgroundSyncing = false,
}) => {
  const [copiedUid, setCopiedUid] = useState(false)

  const handleCopyHeaderUid = async () => {
    if (!authUser?.uid) return
    try {
      await navigator.clipboard.writeText(authUser.uid)
      setCopiedUid(true)
      window.setTimeout(() => setCopiedUid(false), 1600)
    } catch {
      // ignore clipboard denial
    }
  }

  return (
    <header className="no-print flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="rounded-md border border-[#E2E8F0] p-1.5 text-[#475569] hover:bg-[#F1F5F9] lg:hidden"
        >
          <Menu className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="hidden items-center gap-2 sm:flex">
          <span className="text-xs font-medium text-[#94A3B8]">IndCargoNex</span>
          <span className="text-xs text-[#CBD5E1]">/</span>
          <h1 className="text-sm font-semibold whitespace-nowrap text-[#0F172A]">
            {SCREEN_TITLES[activeScreen]}
          </h1>
        </div>

        <div className="relative min-w-0">
          <label htmlFor="active-shipment-select" className="sr-only">
            Active Shipment
          </label>
          <select
            id="active-shipment-select"
            value={activeShipmentId}
            disabled={isInitialLoading || shipments.length === 0}
            onChange={(e) => onSelectShipment(e.target.value)}
            className="max-w-[240px] appearance-none truncate rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-7 pl-2.5 font-mono text-xs font-medium text-[#0F172A] transition-colors hover:border-[#CBD5E1] disabled:text-[#94A3B8] xl:max-w-[360px]"
          >
            {shipments.length === 0 ? (
              <option value="">
                {isInitialLoading ? 'Loading shipments...' : 'No shipments yet'}
              </option>
            ) : (
              shipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id === activeShipmentId && hasHydratedActivePackages
                    ? s.routeLabel.replace(/\(\d+ pkgs\)$/, `(${totalPackages} pkgs)`)
                    : s.routeLabel}
                </option>
              ))
            )}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {authUser ? (
          <div className="hidden items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] sm:flex">
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              title={`Signed in as ${authUser.name} (${authUser.email})`}
            >
              <UserCheck className="h-3.5 w-3.5 text-[#2563EB]" strokeWidth={1.75} />
              <span className="max-w-[110px] truncate">{authUser.name}</span>
              <span className="font-mono text-[11px] font-semibold text-[#475569] tabular-nums">
                UID: {authUser.uid}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyHeaderUid()}
              aria-label="Copy my 10-digit UID"
              title="Copy 10-digit UID"
              className="border-l border-[#E2E8F0] px-2 py-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              {copiedUid ? (
                <Check className="h-3.5 w-3.5 text-[#10B981]" strokeWidth={2} />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="hidden items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:inline-flex"
          >
            <UserCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
            Sign In / Register
          </button>
        )}

        <div
          className="hidden items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 xl:flex"
          title={
            backendHealth.connected
              ? backendHealth.geminiConfigured
                ? 'Turso libSQL connected and Gemini AI extraction ready'
                : 'Turso libSQL connected'
              : `FastAPI backend unreachable at ${API_BASE_URL}`
          }
        >
          <span
            className={`h-2 w-2 rounded-full ${
              backendHealth.connected
                ? backendHealth.geminiConfigured
                  ? 'bg-[#10B981]'
                  : 'bg-[#2563EB]'
                : 'bg-[#EF4444]'
            }`}
            aria-hidden="true"
          />
          <span className="text-xs font-medium text-[#475569]">
            {isBackgroundSyncing
              ? 'Syncing Live API...'
              : backendHealth.connected
                ? backendHealth.geminiConfigured
                  ? 'Turso Connected · Gemini Ready'
                  : 'Turso Connected'
                : 'Cached / Offline Fallback'}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenNewShipment}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E293B]"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          <span>New Shipment</span>
        </button>
      </div>
    </header>
  )
}
