import React, { useMemo, useState } from 'react'
import {
  Anchor,
  Lock,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Shield,
  TrainFront,
  Truck,
  X,
} from 'lucide-react'
import { toPlannerPackages } from '../../hooks/useContainerNetwork'
import {
  CONTAINER_TYPE_SPECS,
  type ContainerNode,
  type ContainerSizeType,
  type NetworkRole,
  type TransportMode,
} from '../../types/network'
import { computeLoadPlan } from '../../utils/loadPlanner'

interface ContainerSwitcherBarProps {
  containers: ContainerNode[]
  activeContainerId: string
  activeRole: NetworkRole
  hasActiveShipment: boolean
  activeShipmentId?: string
  onSelectContainer: (id: string) => void
  onChangeRole: (role: NetworkRole) => void
  onAddContainer: (input: {
    name: string
    containerType: ContainerSizeType
    origin: string
    destination: string
  }) => void
  onSyncActiveShipment: () => void
  onNavigateToNetwork: () => void
}

const MODE_META: Record<
  TransportMode,
  { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  sea: {
    label: 'Sea',
    badgeClass: 'border-[#A5F3FC] bg-[#ECFEFF] text-[#0E7490]',
    Icon: Anchor,
  },
  land_truck: {
    label: 'Truck',
    badgeClass: 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]',
    Icon: Truck,
  },
  land_rail: {
    label: 'Rail',
    badgeClass: 'border-[#CBD5E1] bg-[#F1F5F9] text-[#334155]',
    Icon: TrainFront,
  },
}

const NETWORK_ROLES: NetworkRole[] = ['Dispatcher', 'Loader', 'Driver', 'Receiver']

export const ContainerSwitcherBar: React.FC<ContainerSwitcherBarProps> = ({
  containers,
  activeContainerId,
  activeRole,
  hasActiveShipment,
  activeShipmentId,
  onSelectContainer,
  onChangeRole,
  onAddContainer,
  onSyncActiveShipment,
  onNavigateToNetwork,
}) => {
  const [addOpen, setAddOpen] = useState(false)
  const [name, setName] = useState('')
  const [sizeType, setSizeType] = useState<ContainerSizeType>('40ft_HC')
  const [origin, setOrigin] = useState('Chennai / Ennore Port')
  const [destination, setDestination] = useState('Rotterdam Port')

  const containerStats = useMemo(() => {
    return containers.map((c) => {
      const spec = CONTAINER_TYPE_SPECS[c.containerType]
      const plan = computeLoadPlan(toPlannerPackages(c), spec)
      const activeMode: TransportMode = c.legs[c.activeLegIndex]?.mode || 'sea'
      return {
        node: c,
        activeMode,
        volPct: plan.volumeUtilizationPct,
        totalWeightKg: plan.totalWeightKg,
        verifiedCount: c.qrVerifiedIds.length,
        totalItems: c.items.length,
      }
    })
  }, [containers])

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault()
    onAddContainer({
      name: name.trim() || `${origin.split('/')[0].trim()} Sea Box`,
      containerType: sizeType,
      origin,
      destination,
    })
    setName('')
    setAddOpen(false)
    onNavigateToNetwork()
  }

  return (
    <div className="no-print border-b border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Container Pills */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 font-mono text-[10px] font-semibold tracking-wide text-[#475569] uppercase">
            <Anchor className="h-3 w-3 text-[#0E7490]" strokeWidth={1.75} />
            Intermodal Fleet
          </span>

          {containerStats.map(({ node, activeMode, volPct, totalWeightKg, verifiedCount, totalItems }) => {
            const active = node.id === activeContainerId
            const modeMeta = MODE_META[activeMode]
            const ModeIcon = modeMeta.Icon
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => {
                  onSelectContainer(node.id)
                  onNavigateToNetwork()
                }}
                className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-left transition-colors ${
                  active
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:border-[#CBD5E1] hover:bg-white'
                }`}
              >
                <span
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    active
                      ? 'border-[#334155] bg-[#1E293B] text-[#38BDF8]'
                      : modeMeta.badgeClass
                  }`}
                >
                  <ModeIcon className="h-2.5 w-2.5" strokeWidth={1.75} />
                  {modeMeta.label}
                </span>

                <span className="font-mono text-[11px] font-semibold">
                  {node.id}
                </span>

                <span
                  className={`rounded px-1 py-0.5 font-mono text-[10px] ${
                    active ? 'bg-[#1E293B] text-[#CBD5E1]' : 'bg-white text-[#475569] border border-[#E2E8F0]'
                  }`}
                >
                  {node.containerType.replace('_', ' ')}
                </span>

                <span
                  className={`hidden font-mono text-[10px] tabular-nums sm:inline ${
                    active ? 'text-[#CBD5E1]' : 'text-[#64748B]'
                  }`}
                >
                  {volPct.toFixed(0)}% · {totalWeightKg.toLocaleString()} kg
                </span>

                <span
                  className={`inline-flex items-center gap-1 font-mono text-[10px] tabular-nums ${
                    active ? 'text-[#A7F3D0]' : 'text-[#047857]'
                  }`}
                  title="QR Verified / Total Items"
                >
                  <QrCode className="h-2.5 w-2.5" strokeWidth={1.75} />
                  {verifiedCount}/{totalItems}
                </span>

                {node.isSealed && (
                  <Lock
                    className={`h-3 w-3 ${active ? 'text-[#10B981]' : 'text-[#047857]'}`}
                    strokeWidth={2}
                  />
                )}

                {node.liveBroadcast && (
                  <Radio
                    className="h-3 w-3 animate-pulse text-[#06B6D4]"
                    strokeWidth={2}
                    aria-label="Live location broadcast active"
                  />
                )}
              </button>
            )
          })}

          <button
            type="button"
            onClick={() => setAddOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:border-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <Plus className="h-3 w-3" strokeWidth={2} />
            Add Container
          </button>

          {hasActiveShipment && (
            <button
              type="button"
              onClick={() => {
                onSyncActiveShipment()
                onNavigateToNetwork()
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#A5F3FC] bg-[#ECFEFF] px-2.5 py-1 text-[11px] font-semibold text-[#0E7490] hover:bg-[#CFFAFE]"
              title={`Manual pull: import ${activeShipmentId || 'active shipment'} containers and packages into fleet`}
            >
              <RefreshCw className="h-3 w-3" strokeWidth={2} />
              Manual Sync: {activeShipmentId || 'Shipment'}
            </button>
          )}
        </div>

        {/* Right: Multi-Role Switcher */}
        <div className="flex items-center gap-1.5">
          <span className="hidden items-center gap-1 text-[10px] font-semibold text-[#64748B] uppercase md:inline-flex">
            <Shield className="h-3 w-3" strokeWidth={1.75} />
            Role:
          </span>
          <div
            role="group"
            aria-label="Active operational role"
            className="flex items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
          >
            {NETWORK_ROLES.map((role) => {
              const selected = activeRole === role
              return (
                <button
                  key={role}
                  type="button"
                  onClick={() => onChangeRole(role)}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    selected
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {role}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Inline Quick Add Direct Sea Container Drawer */}
      {addOpen && (
        <form
          onSubmit={handleCreate}
          className="mt-2 flex flex-wrap items-end gap-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3"
        >
          <div className="min-w-[150px] flex-1">
            <label className="mb-1 block text-[10px] font-semibold text-[#475569]">
              Container Name
            </label>
            <input
              type="text"
              placeholder="e.g. Bay of Bengal Vessel Box"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A]"
            />
          </div>
          <div className="w-28">
            <label className="mb-1 block text-[10px] font-semibold text-[#475569]">
              Size
            </label>
            <select
              value={sizeType}
              onChange={(e) => setSizeType(e.target.value as ContainerSizeType)}
              className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A]"
            >
              <option value="20ft">20ft ISO</option>
              <option value="40ft">40ft ISO</option>
              <option value="40ft_HC">40ft HC</option>
            </select>
          </div>
          <div className="min-w-[140px] flex-1">
            <label className="mb-1 block text-[10px] font-semibold text-[#475569]">
              Origin Port (Sea Default)
            </label>
            <input
              type="text"
              required
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A]"
            />
          </div>
          <div className="min-w-[140px] flex-1">
            <label className="mb-1 block text-[10px] font-semibold text-[#475569]">
              Destination Port
            </label>
            <input
              type="text"
              required
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A]"
            />
          </div>
          <button
            type="submit"
            className="h-8 rounded-md bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            Create Direct Sea Container
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(false)}
            aria-label="Close add container form"
            className="h-8 rounded border border-[#E2E8F0] bg-white px-2 text-[#64748B] hover:text-[#0F172A]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </form>
      )}
    </div>
  )
}
