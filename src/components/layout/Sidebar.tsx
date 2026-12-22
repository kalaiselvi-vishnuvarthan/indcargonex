import React from 'react'
import {
  ArrowLeftRight,
  Box,
  FileText,
  KeyRound,
  LayoutDashboard,
  QrCode,
  ShieldAlert,
  Ship,
  X,
} from 'lucide-react'
import type { AuthUser, NavScreen } from '../../types/cargo'

interface SidebarProps {
  activeScreen: NavScreen
  onSelectScreen: (screen: NavScreen) => void
  cargoReviewCount: number
  openDiscrepancyCount: number
  authUser: AuthUser | null
  onOpenAuth: () => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

interface NavItemConfig {
  id: NavScreen
  label: string
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'network-overview', label: 'Intermodal Network', icon: Ship },
  { id: 'load-studio', label: 'Load Studio', icon: Box },
  { id: 'cross-docking', label: 'Cross-Dock & Seal', icon: ArrowLeftRight },
  { id: 'qr-verification', label: 'QR Verification', icon: QrCode },
  { id: 'custody-alerts', label: 'Custody & Alerts', icon: ShieldAlert },
  { id: 'reports-labels', label: 'Reports & Labels', icon: FileText },
]

export const Sidebar: React.FC<SidebarProps> = ({
  activeScreen,
  onSelectScreen,
  cargoReviewCount,
  openDiscrepancyCount,
  authUser,
  onOpenAuth,
  mobileOpen,
  onCloseMobile,
}) => {
  const renderContent = (isMobile: boolean) => (
    <div className="flex h-full w-[240px] flex-col justify-between bg-white">
      <div>
        <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-4">
          <div className="flex items-center gap-2.5">
            <svg
              role="img"
              aria-label="IndCargoNex mark"
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              className="shrink-0"
            >
              <rect width="28" height="28" rx="6" fill="#0F172A" />
              <path
                d="M14 5.5L21.5 9.75V18.25L14 22.5L6.5 18.25V9.75L14 5.5Z"
                stroke="#FFFFFF"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path
                d="M14 14L21.5 9.75M14 14V22.5M14 14L6.5 9.75"
                stroke="#94A3B8"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <circle cx="14" cy="14" r="1.75" fill="#10B981" />
            </svg>
            <div>
              <div className="text-sm font-bold tracking-tight text-[#0F172A]">
                IndCargoNex
              </div>
              <div className="font-mono text-[10px] font-medium tracking-wider text-[#94A3B8]">
                TURSO LIVE
              </div>
            </div>
          </div>

          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-md p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <nav aria-label="Primary" className="space-y-1 p-3">
          <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-[#94A3B8] uppercase">
            Operations
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activeScreen === item.id

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectScreen(item.id)
                  if (isMobile) onCloseMobile()
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#F1F5F9] text-[#0F172A]'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-1.5 left-0 w-[2px] rounded-r bg-[#0F172A]"
                  />
                )}
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-[18px] w-[18px] shrink-0 ${
                      isActive ? 'text-[#0F172A]' : 'text-[#64748B]'
                    }`}
                    strokeWidth={1.75}
                  />
                  <span>{item.label}</span>
                </span>

                {item.id === 'load-studio' && cargoReviewCount > 0 && (
                  <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                    {cargoReviewCount}
                  </span>
                )}

                {item.id === 'custody-alerts' && openDiscrepancyCount > 0 && (
                  <span className="rounded-full border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B91C1C] tabular-nums">
                    {openDiscrepancyCount}
                  </span>
                )}
              </button>
            )
          })}
        </nav>
      </div>

      {/* Bottom Authenticated User Card */}
      <div className="border-t border-[#E2E8F0] p-3">
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          {authUser ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-[#1D4ED8] uppercase">
                  UID ACCOUNT
                </span>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#475569] hover:bg-[#E2E8F0]/60 hover:text-[#0F172A]"
                >
                  <KeyRound className="h-3 w-3" strokeWidth={1.75} />
                  Account
                </button>
              </div>
              <div className="mt-2 truncate text-xs font-semibold text-[#0F172A]">
                {authUser.name}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[#64748B]">
                {authUser.organization}
              </div>
              <div className="mt-1 font-mono text-[10px] font-semibold text-[#475569] tabular-nums">
                UID: {authUser.uid}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="w-full rounded-md bg-[#0F172A] py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
            >
              Sign In / Register
            </button>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <>
      <aside className="no-print hidden h-full w-[240px] shrink-0 border-r border-[#E2E8F0] bg-white lg:block">
        {renderContent(false)}
      </aside>

      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile Navigation"
            className="relative z-10 h-full border-r border-[#E2E8F0] bg-white"
          >
            {renderContent(true)}
          </aside>
        </div>
      )}
    </>
  )
}
