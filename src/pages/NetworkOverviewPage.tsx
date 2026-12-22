import React, { Suspense, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Anchor,
  Compass,
  Leaf,
  Lock,
  MapPin,
  Navigation,
  PackagePlus,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Ship,
  TrainFront,
  Truck,
  Unlock,
  X,
} from 'lucide-react'
import { RouteSchematicSvg } from '../components/network/RouteSchematicSvg'
import {
  type ActionOutcome,
  toPlannerPackages,
  useLiveContainerBeacon,
} from '../hooks/useContainerNetwork'
import type { ExternalTelemetryProvider } from '../services/telemetryRegistry'
import {
  CONTAINER_TYPE_SPECS,
  type ContainerNode,
  type ContainerSizeType,
  type LocationBeacon,
  type TransportMode,
} from '../types/network'
import { computeLoadPlan } from '../utils/loadPlanner'
import { computeEcoEstimate } from '../utils/networkGeo'

const LazyContainer3DViewer = React.lazy(() =>
  import('../components/Container3DViewer').then((m) => ({
    default: m.Container3DViewer,
  })),
)

const LiveBeaconReadout: React.FC<{ container: ContainerNode }> = ({ container }) => {
  const beacon = useLiveContainerBeacon(container.id, container.location)
  if (!beacon) {
    return (
      <div className="rounded border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 font-mono text-[11px] text-[#64748B]">
        Awaiting first location telemetry sample...
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-[11px] text-[#0F172A] tabular-nums">
      <span className="inline-flex items-center gap-1.5">
        <Compass className="h-3.5 w-3.5 text-[#0891B2]" strokeWidth={1.75} />
        {beacon.lat.toFixed(4)}, {beacon.lng.toFixed(4)}
      </span>
      <span className="text-[#475569]">
        {beacon.speedKnotsOrKmh !== undefined
          ? `${beacon.speedKnotsOrKmh} ${beacon.mode === 'sea' ? 'kn' : 'km/h'}`
          : 'Stationary'}
        {beacon.heading !== undefined ? ` · HDG ${beacon.heading}°` : ''}
      </span>
      <span className="text-[#64748B]">{beacon.label}</span>
    </div>
  )
}

interface NetworkOverviewPageProps {
  containers: ContainerNode[]
  activeContainer: ContainerNode | null
  hasActiveShipment: boolean
  activeShipmentId?: string
  gpsError: string | null
  externalProviders: ExternalTelemetryProvider[]
  onSelectContainer: (id: string) => void
  onAddContainer: (input: {
    name: string
    containerType: ContainerSizeType
    origin: string
    destination: string
  }) => void
  onAddItemToContainer: (
    containerId: string,
    input: {
      description: string
      lengthCm: number
      widthCm: number
      heightCm: number
      weightKg: number
      stopNumber: number
      fragile: boolean
      keepUpright: boolean
      stackable: boolean
    },
  ) => ActionOutcome
  onSwitchToLandLeg: (
    containerId: string,
    mode: 'land_truck' | 'land_rail',
    hubName?: string,
  ) => ActionOutcome
  onAddStop: (containerId: string, stopCity: string, mode: TransportMode) => ActionOutcome
  onRemoveStop: (containerId: string, stopIndex: number) => ActionOutcome
  onSetActiveLeg: (containerId: string, legIndex: number) => void
  onToggleLiveBroadcast: (containerId: string, enabled?: boolean) => void
  onSetBroadcastMode: (
    containerId: string,
    mode: 'simulated' | 'browser_gps' | 'manual',
  ) => void
  onUpdateManualLocation: (containerId: string, beacon: LocationBeacon) => void
  onToggleSeal: (containerId: string) => void
  onFlagIssue: (containerId: string, itemId: string, reason: string) => void
  onVerifyNetworkQr: (
    containerId: string,
    tokenOrId: string,
  ) => { ok: boolean; tone: 'valid' | 'warning' | 'invalid'; message: string }
  onSyncActiveShipment: () => void
  onOpenCrossDock: () => void
}

export const NetworkOverviewPage: React.FC<NetworkOverviewPageProps> = ({
  containers,
  activeContainer,
  hasActiveShipment,
  activeShipmentId,
  gpsError,
  externalProviders,
  onSelectContainer,
  onAddContainer,
  onAddItemToContainer,
  onSwitchToLandLeg,
  onAddStop,
  onRemoveStop,
  onSetActiveLeg,
  onToggleLiveBroadcast,
  onSetBroadcastMode,
  onUpdateManualLocation,
  onToggleSeal,
  onFlagIssue,
  onVerifyNetworkQr,
  onSyncActiveShipment,
  onOpenCrossDock,
}) => {
  const [newStopCity, setNewStopCity] = useState('')
  const [newStopMode, setNewStopMode] = useState<TransportMode>('sea')
  const [landHubName, setLandHubName] = useState('')
  const [manualLat, setManualLat] = useState('13.0827')
  const [manualLng, setManualLng] = useState('80.2707')
  const [manualSpeed, setManualSpeed] = useState('18.5')
  const [manualError, setManualError] = useState<string | null>(null)
  const [networkActionError, setNetworkActionError] = useState<string | null>(null)
  const [quickQrInput, setQuickQrInput] = useState('')
  const [quickQrFeedback, setQuickQrFeedback] = useState<{
    tone: 'valid' | 'warning' | 'invalid'
    message: string
  } | null>(null)
  const [boxDesc, setBoxDesc] = useState('')
  const [boxL, setBoxL] = useState('100')
  const [boxW, setBoxW] = useState('80')
  const [boxH, setBoxH] = useState('80')
  const [boxWt, setBoxWt] = useState('250')
  const [boxStop, setBoxStop] = useState('1')
  const [boxFragile, setBoxFragile] = useState(false)

  const activeSpec = activeContainer
    ? CONTAINER_TYPE_SPECS[activeContainer.containerType]
    : CONTAINER_TYPE_SPECS['40ft_HC']

  const activePlan = useMemo(() => {
    if (!activeContainer) return null
    return computeLoadPlan(toPlannerPackages(activeContainer), activeSpec)
  }, [activeContainer, activeSpec])

  const viewerBoxes = useMemo(() => {
    if (!activeContainer || !activePlan) return []
    const itemById = new Map(activeContainer.items.map((it) => [it.id, it]))
    return activePlan.placed.map((p, idx) => ({
      id: p.id,
      description: p.description,
      stopNumber: p.stopNumber,
      senderId: p.senderId,
      senderName: p.senderName,
      weightKg: p.weightKg,
      fragile: p.fragile,
      keepUpright: p.keepUpright,
      stackable: p.stackable,
      posX: p.placedCoords.x,
      posY: p.placedCoords.y,
      posZ: p.placedCoords.z,
      rotW: p.widthCm,
      rotH: p.heightCm,
      rotL: p.lengthCm,
      loadStep: idx + 1,
      flaggedReason: itemById.get(p.id)?.flaggedReason,
    }))
  }, [activeContainer, activePlan])

  const ecoStats = useMemo(() => {
    if (!activeContainer || !activePlan) return null
    return computeEcoEstimate(activeContainer.legs, activePlan.totalWeightKg)
  }, [activeContainer, activePlan])

  if (!activeContainer) {
    return (
      <div className="p-5 lg:p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-[#A5F3FC] bg-[#ECFEFF]">
            <Ship className="h-6 w-6 text-[#0E7490]" strokeWidth={1.75} />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#0F172A]">
            Sea-First Intermodal Multi-Container Network
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-[#64748B]">
            Provision Direct Port-to-Port Sea containers by default, optionally append Truck/Rail land legs and stops, and stream telemetry only when Live Broadcast is turned ON.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {hasActiveShipment && (
              <button
                type="button"
                onClick={onSyncActiveShipment}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                Manual Sync: {activeShipmentId}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onAddContainer({
                  name: 'Direct Sea Container',
                  containerType: '40ft_HC',
                  origin: 'Chennai / Ennore Port',
                  destination: 'Rotterdam Port',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              Add Direct Sea Container
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5 p-5 lg:p-6">
      {/* Top Fleet Cards Grid */}
      <section aria-label="Container Fleet Overview" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {containers.map((node) => {
          const isSelected = node.id === activeContainer.id
          const isDirectSea = !node.stops || node.stops.length === 0
          const activeLeg = node.legs[node.activeLegIndex] || node.legs[0]
          return (
            <article
              key={node.id}
              onClick={() => onSelectContainer(node.id)}
              className={`cursor-pointer rounded-lg border bg-white p-4 transition-colors ${
                isSelected ? 'border-[#0F172A]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-[#0F172A]">
                      {node.id}
                    </span>
                    <span className="rounded border border-[#A5F3FC] bg-[#ECFEFF] px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7490]">
                      {isDirectSea && activeLeg?.mode === 'sea'
                        ? 'Direct Port-to-Port Sea'
                        : `${node.legs.length}-Leg Intermodal`}
                    </span>
                    {node.isSealed && (
                      <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-semibold text-[#047857]">
                        <Lock className="h-2.5 w-2.5" strokeWidth={1.75} />
                        Sealed
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 truncate text-xs font-semibold text-[#334155]">
                    {node.name}
                  </h3>
                </div>

                <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                  {node.containerType.replace('_', ' ')}
                </span>
              </div>

              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-medium text-[#475569]">
                <Anchor className="h-3.5 w-3.5 shrink-0 text-[#0891B2]" strokeWidth={1.75} />
                <span className="truncate">{node.origin}</span>
                <span className="text-[#94A3B8]">→</span>
                <span className="truncate">{node.destination}</span>
              </div>

              {/* Compact Leg Pills */}
              <div className="mt-2.5 flex flex-wrap gap-1">
                {node.legs.map((leg, idx) => (
                  <span
                    key={leg.id}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      idx === node.activeLegIndex
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                    }`}
                  >
                    {idx + 1}.{' '}
                    {leg.mode === 'sea'
                      ? 'Sea'
                      : leg.mode === 'land_rail'
                        ? 'Rail'
                        : 'Truck'}
                  </span>
                ))}
              </div>
            </article>
          )
        })}
      </section>

      {/* Selected Container Workspace: Schematic + Route Legs + Optional Live Broadcast + 3D Inspector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left 6 cols: Route Schematic, Mode/Stop Controls, Eco Estimator & Live Broadcast */}
        <div className="space-y-4 xl:col-span-6">
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    {activeContainer.name}
                  </h2>
                  <span className="font-mono text-xs text-[#64748B]">
                    ({activeContainer.id})
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  {activeContainer.stops && activeContainer.stops.length > 0
                    ? `Stops: ${activeContainer.stops.join(' · ')}`
                    : 'Direct port-to-port sea corridor'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNetworkActionError(null)
                    onToggleSeal(activeContainer.id)
                  }}
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold ${
                    activeContainer.isSealed
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                  }`}
                >
                  {activeContainer.isSealed ? (
                    <>
                      <Unlock className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Sealed · Unlock
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Lock &amp; Seal
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onOpenCrossDock}
                  className="rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                >
                  Cross-Dock &amp; Seal →
                </button>
              </div>
            </div>

            {(networkActionError || activeContainer.tamperWarning) && (
              <div className="flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{networkActionError || activeContainer.tamperWarning}</span>
              </div>
            )}

            <RouteSchematicSvg container={activeContainer} />

            {/* Interactive Leg Selector + Land Switch / Add Stop Controls */}
            <div className="space-y-2.5 border-t border-[#F1F5F9] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  Active Route Legs
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const res = onSwitchToLandLeg(activeContainer.id, 'land_truck', landHubName)
                      setNetworkActionError(res.ok ? null : res.error || null)
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[11px] font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
                  >
                    <Truck className="h-3 w-3" strokeWidth={1.75} />+ Switch to Land Leg (Truck)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = onSwitchToLandLeg(activeContainer.id, 'land_rail', landHubName)
                      setNetworkActionError(res.ok ? null : res.error || null)
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#F1F5F9]"
                  >
                    <TrainFront className="h-3 w-3" strokeWidth={1.75} />+ Switch to Rail Leg
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {activeContainer.legs.map((leg, idx) => {
                  const isCurrent = idx === activeContainer.activeLegIndex
                  return (
                    <button
                      key={leg.id}
                      type="button"
                      onClick={() => onSetActiveLeg(activeContainer.id, idx)}
                      className={`flex w-full items-center justify-between rounded border px-3 py-2 text-left text-xs transition-colors ${
                        isCurrent
                          ? 'border-[#0F172A] bg-[#F8FAFC]'
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium text-[#0F172A]">
                        <span className="font-mono text-[11px] text-[#64748B]">
                          #{idx + 1}
                        </span>
                        <span>
                          {leg.from} → {leg.to}
                        </span>
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          leg.mode === 'sea'
                            ? 'border-[#A5F3FC] bg-[#ECFEFF] text-[#0E7490]'
                            : leg.mode === 'land_rail'
                              ? 'border-[#CBD5E1] bg-[#F1F5F9] text-[#334155]'
                              : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                        }`}
                      >
                        {leg.mode.replace('land_', '')}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Optional Add Stop + Removable Stop Pills */}
              {activeContainer.stops && activeContainer.stops.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-semibold text-[#64748B]">
                    Intermediate Stops:
                  </span>
                  {activeContainer.stops.map((stopName, sIdx) => (
                    <span
                      key={`${stopName}-${sIdx}`}
                      className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#0F172A]"
                    >
                      {stopName}
                      <button
                        type="button"
                        aria-label={`Remove stop ${stopName}`}
                        onClick={() => {
                          const res = onRemoveStop(activeContainer.id, sIdx)
                          setNetworkActionError(res.ok ? null : res.error || null)
                        }}
                        className="rounded p-0.5 text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#B91C1C]"
                      >
                        <X className="h-2.5 w-2.5" strokeWidth={2} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  placeholder="Intermediate stop / inland hub city..."
                  value={newStopCity}
                  onChange={(e) => {
                    setNewStopCity(e.target.value)
                    setLandHubName(e.target.value)
                  }}
                  className="h-8 min-w-[160px] flex-1 rounded border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A]"
                />
                <select
                  value={newStopMode}
                  onChange={(e) => setNewStopMode(e.target.value as TransportMode)}
                  className="h-8 rounded border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A]"
                >
                  <option value="sea">Onward Sea</option>
                  <option value="land_truck">Onward Truck</option>
                  <option value="land_rail">Onward Rail</option>
                </select>
                <button
                  type="button"
                  disabled={!newStopCity.trim()}
                  onClick={() => {
                    const res = onAddStop(activeContainer.id, newStopCity, newStopMode)
                    setNetworkActionError(res.ok ? null : res.error || null)
                    if (res.ok) {
                      setNewStopCity('')
                      setLandHubName('')
                    }
                  }}
                  className="h-8 rounded-md bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-45"
                >
                  + Add Stop
                </button>
              </div>
            </div>

            {/* Haversine Eco Estimate Strip */}
            {ecoStats && (
              <div className="grid grid-cols-3 gap-2 rounded-md border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 text-xs">
                <div>
                  <div className="text-[10px] font-medium text-[#047857]">Corridor Distance</div>
                  <div className="font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                    {ecoStats.totalDistanceKm.toLocaleString()} km
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-medium text-[#047857]">Est. Intermodal CO₂</div>
                  <div className="font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                    {ecoStats.actualCo2Kg.toLocaleString()} kg
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1 text-[10px] font-medium text-[#047857]">
                    <Leaf className="h-3 w-3" strokeWidth={1.75} />
                    Sea Savings vs Road
                  </div>
                  <div className="font-mono text-sm font-semibold text-[#047857] tabular-nums">
                    -{ecoStats.co2SavingsPct}% ({ecoStats.co2SavedKg.toLocaleString()} kg)
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Optional Live Location Broadcast Card (GPS / AIS-Ready) */}
          <section className="space-y-3 rounded-lg border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]">
                  <Radio
                    className={`h-4 w-4 ${
                      activeContainer.liveBroadcast
                        ? 'animate-pulse text-[#0891B2]'
                        : 'text-[#94A3B8]'
                    }`}
                    strokeWidth={1.75}
                  />
                  Live Location Broadcast (Optional)
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Strictly optional GPS / AIS feed — defaults OFF with zero background overhead.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={Boolean(activeContainer.liveBroadcast)}
                onClick={() => onToggleLiveBroadcast(activeContainer.id)}
                className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeContainer.liveBroadcast
                    ? 'border-[#0891B2] bg-[#ECFEFF] text-[#0E7490]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:bg-[#F1F5F9]'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeContainer.liveBroadcast ? 'bg-[#06B6D4] animate-pulse' : 'bg-[#94A3B8]'
                  }`}
                />
                {activeContainer.liveBroadcast ? 'Broadcast ON' : 'Broadcast OFF'}
              </button>
            </div>

            {activeContainer.liveBroadcast && (
              <div className="space-y-3 border-t border-[#F1F5F9] pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'simulated', label: 'Simulate Voyage (2s)', Icon: Ship },
                      { id: 'browser_gps', label: 'Browser GPS', Icon: Navigation },
                      { id: 'manual', label: 'Manual Coordinates', Icon: MapPin },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const selected = (activeContainer.locationSourceMode || 'simulated') === id
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSetBroadcastMode(activeContainer.id, id)}
                        className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium ${
                          selected
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                        {label}
                      </button>
                    )
                  })}
                </div>

                {gpsError && (
                  <div className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    {gpsError}
                  </div>
                )}

                {(activeContainer.locationSourceMode || 'simulated') === 'manual' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const lat = Number(manualLat)
                      const lng = Number(manualLng)
                      const spd = Number(manualSpeed)
                      if (
                        !Number.isFinite(lat) ||
                        lat < -90 ||
                        lat > 90 ||
                        !Number.isFinite(lng) ||
                        lng < -180 ||
                        lng > 180 ||
                        !Number.isFinite(spd) ||
                        spd < 0
                      ) {
                        setManualError(
                          'Enter valid coordinates (Lat -90..90, Lng -180..180) and non-negative speed.',
                        )
                        return
                      }
                      setManualError(null)
                      onUpdateManualLocation(activeContainer.id, {
                        lat: Number(lat.toFixed(5)),
                        lng: Number(lng.toFixed(5)),
                        mode:
                          activeContainer.legs[activeContainer.activeLegIndex]?.mode || 'sea',
                        source: 'manual',
                        speedKnotsOrKmh: Number(spd.toFixed(1)),
                        updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
                        label: 'Manual Telemetry Entry',
                      })
                    }}
                    className="space-y-2"
                  >
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:items-end">
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-[#64748B]">
                          Lat (-90..90)
                        </label>
                        <input
                          type="number"
                          step="0.0001"
                          min={-90}
                          max={90}
                          required
                          value={manualLat}
                          onChange={(e) => setManualLat(e.target.value)}
                          className="h-8 w-full rounded border border-[#CBD5E1] px-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-[#64748B]">
                          Lng (-180..180)
                        </label>
                        <input
                          type="number"
                          step="0.0001"
                          min={-180}
                          max={180}
                          required
                          value={manualLng}
                          onChange={(e) => setManualLng(e.target.value)}
                          className="h-8 w-full rounded border border-[#CBD5E1] px-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-[#64748B]">
                          Speed (kn / kmh)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          required
                          value={manualSpeed}
                          onChange={(e) => setManualSpeed(e.target.value)}
                          className="h-8 w-full rounded border border-[#CBD5E1] px-2 font-mono text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        className="h-8 rounded bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B]"
                      >
                        Set Beacon
                      </button>
                    </div>
                    {manualError && (
                      <div className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-[11px] text-[#B91C1C]">
                        {manualError}
                      </div>
                    )}
                  </form>
                )}

                <LiveBeaconReadout container={activeContainer} />

                <div className="text-[10px] text-[#64748B]">
                  External Telemetry Providers Attached:{' '}
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {externalProviders.length}
                  </span>{' '}
                  (AIS / GPS hook ready via <code className="font-mono">registerExternalTelemetryProvider</code>)
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right 6 cols: Lazy 3D Stowage Inspector + Quick QR Verification */}
        <div className="flex flex-col gap-4 xl:col-span-6">
          <section className="flex h-[520px] flex-col overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5">
              <div>
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  3D Container Stowage &amp; X-Ray Inspector ({activeSpec.name})
                </h3>
                <p className="font-mono text-[10px] text-[#64748B] tabular-nums">
                  {activePlan?.placed.length || 0} boxes · {activePlan?.volumeUtilizationPct.toFixed(1) || '0.0'}% vol · {activePlan?.totalWeightKg.toLocaleString() || '0'} kg
                </p>
              </div>
              {activeContainer.flaggedIssues.length > 0 && (
                <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#B91C1C]">
                  {activeContainer.flaggedIssues.length} Flagged
                </span>
              )}
            </div>

            <Suspense
              key={`${activeShipmentId || 'none'}-${activeContainer.id}`}
              fallback={
                <div className="flex flex-1 items-center justify-center bg-[#F1F5F9] text-xs font-medium text-[#64748B]">
                  Loading 3D Three.js Container Viewport...
                </div>
              }
            >
              {activePlan && (
                <LazyContainer3DViewer
                  key={`${activeShipmentId || 'none'}-${activeContainer.id}`}
                  vehicle={activeSpec}
                  placedBoxes={viewerBoxes}
                  cg={activePlan.centerOfGravity}
                  totalStops={Math.max(
                    1,
                    ...(activeContainer.items.map((i) => i.stopNumber)),
                  )}
                  onFlagIssue={(box, reason) =>
                    onFlagIssue(activeContainer.id, box.id, reason)
                  }
                />
              )}
            </Suspense>
          </section>

          {/* Add Real Cargo Item Directly to Active Container */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!boxDesc.trim()) return
              const res = onAddItemToContainer(activeContainer.id, {
                description: boxDesc.trim(),
                lengthCm: Number(boxL) || 100,
                widthCm: Number(boxW) || 80,
                heightCm: Number(boxH) || 80,
                weightKg: Number(boxWt) || 100,
                stopNumber: Math.max(1, Number(boxStop) || 1),
                fragile: boxFragile,
                keepUpright: true,
                stackable: !boxFragile,
              })
              setNetworkActionError(res.ok ? null : res.error || null)
              if (res.ok) setBoxDesc('')
            }}
            className="space-y-2 rounded-lg border border-[#E2E8F0] bg-white p-4"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <PackagePlus className="h-4 w-4 text-[#0E7490]" strokeWidth={1.75} />
              Add Cargo Box to {activeContainer.id}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <input
                type="text"
                required
                placeholder="Cargo description..."
                value={boxDesc}
                onChange={(e) => setBoxDesc(e.target.value)}
                className="col-span-2 h-8 rounded border border-[#CBD5E1] px-2 text-xs sm:col-span-3"
              />
              <input
                type="number"
                min={1}
                placeholder="L cm"
                title="Length (cm)"
                value={boxL}
                onChange={(e) => setBoxL(e.target.value)}
                className="h-8 rounded border border-[#CBD5E1] px-2 font-mono text-xs"
              />
              <input
                type="number"
                min={1}
                placeholder="W cm"
                title="Width (cm)"
                value={boxW}
                onChange={(e) => setBoxW(e.target.value)}
                className="h-8 rounded border border-[#CBD5E1] px-2 font-mono text-xs"
              />
              <input
                type="number"
                min={1}
                placeholder="H cm"
                title="Height (cm)"
                value={boxH}
                onChange={(e) => setBoxH(e.target.value)}
                className="h-8 rounded border border-[#CBD5E1] px-2 font-mono text-xs"
              />
              <input
                type="number"
                min={0.5}
                step="0.5"
                placeholder="Kg"
                title="Weight (kg)"
                value={boxWt}
                onChange={(e) => setBoxWt(e.target.value)}
                className="h-8 rounded border border-[#CBD5E1] px-2 font-mono text-xs"
              />
              <input
                type="number"
                min={1}
                placeholder="Stop #"
                title="Stop Number"
                value={boxStop}
                onChange={(e) => setBoxStop(e.target.value)}
                className="h-8 rounded border border-[#CBD5E1] px-2 font-mono text-xs"
              />
              <label className="flex items-center gap-1.5 text-xs text-[#475569]">
                <input
                  type="checkbox"
                  checked={boxFragile}
                  onChange={(e) => setBoxFragile(e.target.checked)}
                />
                Fragile
              </label>
              <button
                type="submit"
                className="col-span-2 h-8 rounded bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B] sm:col-span-3"
              >
                + Add Box to Container
              </button>
            </div>
          </form>

          {/* Network Container QR Check-In with Web Audio Beep + BroadcastChannel */}
          <section className="rounded-lg border border-[#E2E8F0] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
                <span className="text-xs font-semibold text-[#0F172A]">
                  Quick Container QR Verify ({activeContainer.qrVerifiedIds.length}/{activeContainer.items.length})
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {activeContainer.items.slice(0, 4).map((it) => {
                  const done = activeContainer.qrVerifiedIds.includes(it.id)
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        const res = onVerifyNetworkQr(activeContainer.id, it.qrToken)
                        setQuickQrFeedback({ tone: res.tone, message: res.message })
                      }}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        done
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#0F172A]'
                      }`}
                    >
                      {it.id} {done ? '✓' : ''}
                    </button>
                  )
                })}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!quickQrInput.trim()) return
                const res = onVerifyNetworkQr(activeContainer.id, quickQrInput)
                setQuickQrFeedback({ tone: res.tone, message: res.message })
                if (res.ok && res.tone === 'valid') setQuickQrInput('')
              }}
              className="mt-2.5 flex gap-2"
            >
              <input
                type="text"
                placeholder="Scan or type box ID / token (e.g. NET-104)..."
                value={quickQrInput}
                onChange={(e) => setQuickQrInput(e.target.value)}
                className="h-8 flex-1 rounded border border-[#CBD5E1] px-2.5 font-mono text-xs"
              />
              <button
                type="submit"
                className="h-8 rounded bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B]"
              >
                Verify QR
              </button>
            </form>

            {quickQrFeedback && (
              <div
                className={`mt-2 rounded border px-2.5 py-1.5 text-xs font-medium ${
                  quickQrFeedback.tone === 'valid'
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : quickQrFeedback.tone === 'warning'
                      ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                      : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                }`}
              >
                {quickQrFeedback.message}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
