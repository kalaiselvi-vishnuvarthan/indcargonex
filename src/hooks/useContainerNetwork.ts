import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  getExternalTelemetryProviders,
  subscribeTelemetryRegistry,
} from '../services/telemetryRegistry'
import type { CargoPackage, ShipmentSummary } from '../types/cargo'
import {
  CONTAINER_TYPE_SPECS,
  type AuditEntry,
  type ContainerNode,
  type ContainerSizeType,
  type LocationBeacon,
  type NetworkCargoItem,
  type NetworkRole,
  type RouteLeg,
  type TransportMode,
} from '../types/network'
import { playQrBeep } from '../utils/audioFeedback'
import { computeLoadPlan } from '../utils/loadPlanner'
import { computeBearingDeg, resolveLocationCoord } from '../utils/networkGeo'

const STORAGE_KEY = 'indcargonex_network_state_v1'
const CHANNEL_NAME = 'indcargonex-network'
const TAB_ID = `tab-${Math.random().toString(36).slice(2, 10)}`

export interface ActionOutcome {
  ok: boolean
  error?: string
}

interface PersistedNetworkState {
  containers: ContainerNode[]
  activeContainerId: string
  activeRole: NetworkRole
}

type BroadcastMessagePayload =
  | {
      type: 'NETWORK_SYNC'
      senderTabId: string
      fromRemote?: boolean
      state: PersistedNetworkState
    }
  | {
      type: 'LOCATION_BEACON'
      senderTabId: string
      fromRemote?: boolean
      containerId: string
      beacon: LocationBeacon
    }
  | {
      type: 'QR_SCAN_EVENT'
      senderTabId: string
      fromRemote?: boolean
      containerId: string
      itemId: string
      verified: boolean
    }

// Isolated telemetry beacon store so 2s live location updates do NOT re-render App/3D trees
let liveBeaconMap: Record<string, LocationBeacon> = {}
const beaconListeners = new Set<() => void>()

function emitBeaconListeners() {
  beaconListeners.forEach((fn) => fn())
}

function setLiveBeaconInStore(containerId: string, beacon: LocationBeacon) {
  liveBeaconMap = { ...liveBeaconMap, [containerId]: beacon }
  emitBeaconListeners()
}

function hydrateLiveBeaconsFromContainers(containers: ContainerNode[]) {
  const next: Record<string, LocationBeacon> = { ...liveBeaconMap }
  for (const c of containers) {
    if (c.location) next[c.id] = c.location
  }
  liveBeaconMap = next
  emitBeaconListeners()
}

export function useLiveContainerBeacon(
  containerId: string,
  fallback?: LocationBeacon,
): LocationBeacon | undefined {
  const storeBeacon = useSyncExternalStore(
    (listener) => {
      beaconListeners.add(listener)
      return () => {
        beaconListeners.delete(listener)
      }
    },
    () => (containerId ? liveBeaconMap[containerId] : undefined),
    () => undefined,
  )
  return storeBeacon ?? fallback
}

function nowIsoShort(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19)
}

function makeAudit(role: NetworkRole, action: string, details?: string): AuditEntry {
  return {
    id: `AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    timestamp: nowIsoShort(),
    role,
    action,
    details,
  }
}

export function buildDirectSeaLegs(
  origin: string,
  destination: string,
  stops: string[] = [],
  existingLegs?: RouteLeg[],
): RouteLeg[] {
  const points = [
    origin.trim() || 'Chennai / Ennore Port',
    ...stops.map((s) => s.trim()).filter(Boolean),
    destination.trim() || 'Rotterdam Port',
  ]
  return points.slice(0, -1).map((from, idx) => {
    const to = points[idx + 1]
    const matched = existingLegs?.find((l) => l.from === from && l.to === to)
    const mode: TransportMode = matched?.mode || 'sea'
    return {
      id: `LEG-${idx + 1}`,
      mode,
      from,
      to,
      label:
        matched?.label ||
        (points.length === 2
          ? 'Direct Port-to-Port Sea'
          : mode === 'sea'
            ? `Sea Segment ${idx + 1}`
            : mode === 'land_rail'
              ? 'Freight Rail Leg'
              : 'Linehaul Truck Leg'),
    }
  })
}

export function toPlannerPackages(node: ContainerNode) {
  return node.items.map((item, idx) => ({
    id: item.id,
    qrToken: item.qrToken,
    senderId: item.senderId,
    senderName: item.senderName,
    receiverId: item.receiverId,
    receiverName: node.destination,
    stopNumber: item.stopNumber,
    description: item.description,
    lengthCm: item.lengthCm,
    widthCm: item.widthCm,
    heightCm: item.heightCm,
    weightKg: item.weightKg,
    fragile: item.fragile,
    keepUpright: item.keepUpright,
    stackable: item.stackable,
    status: (node.qrVerifiedIds.includes(item.id) ? 'loaded' : 'expected') as 'loaded' | 'expected',
    loadStep: idx + 1,
    coordinates: { x: 0, y: 0, z: 0 },
  }))
}

function isLegacyGeneratedNode(node: ContainerNode): boolean {
  return Boolean(
    Array.isArray(node.auditLog) &&
      node.auditLog.some(
        (entry) => typeof entry?.id === 'string' && entry.id.startsWith('AUD-DEMO-'),
      ),
  )
}

function readInitialNetworkState(): PersistedNetworkState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedNetworkState>
      if (Array.isArray(parsed.containers)) {
        const cleanContainers = parsed.containers.filter((c) => !isLegacyGeneratedNode(c))
        const activeId =
          parsed.activeContainerId &&
          cleanContainers.some((c) => c.id === parsed.activeContainerId)
            ? parsed.activeContainerId
            : cleanContainers[0]?.id || ''
        hydrateLiveBeaconsFromContainers(cleanContainers)
        return {
          containers: cleanContainers,
          activeContainerId: activeId,
          activeRole: parsed.activeRole || 'Dispatcher',
        }
      }
    }
  } catch {
    // ignore corrupted localStorage safely
  }
  return {
    containers: [],
    activeContainerId: '',
    activeRole: 'Dispatcher',
  }
}

export function broadcastExternalQrScan(containerId: string, itemId: string, verified: boolean): void {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME)
    ch.postMessage({
      type: 'QR_SCAN_EVENT',
      senderTabId: TAB_ID,
      fromRemote: false,
      containerId,
      itemId,
      verified,
    } satisfies BroadcastMessagePayload)
    ch.close()
  } catch {
    // ignore unsupported contexts
  }
}

export function useContainerNetwork() {
  const [state, setState] = useState<PersistedNetworkState>(() => readInitialNetworkState())
  const stateRef = useRef<PersistedNetworkState>(state)
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [externalProviders, setExternalProviders] = useState(() =>
    getExternalTelemetryProviders(),
  )
  const simProgressRef = useRef<Record<string, number>>({})
  const channelRef = useRef<BroadcastChannel | null>(null)

  useEffect(() => {
    stateRef.current = state
  }, [state])

  const writeStateToStorage = useCallback((next: PersistedNetworkState) => {
    try {
      const mergedContainers = next.containers.map((c) =>
        liveBeaconMap[c.id] ? { ...c, location: liveBeaconMap[c.id] } : c,
      )
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...next, containers: mergedContainers }),
      )
    } catch {
      // ignore storage quota errors
    }
  }, [])

  const commitNetworkState = useCallback(
    (
      updater: (prev: PersistedNetworkState) => PersistedNetworkState,
      options?: { fromRemote?: boolean },
    ) => {
      const next = updater(stateRef.current)
      stateRef.current = next
      setState(next)
      writeStateToStorage(next)

      if (!options?.fromRemote) {
        try {
          channelRef.current?.postMessage({
            type: 'NETWORK_SYNC',
            senderTabId: TAB_ID,
            fromRemote: false,
            state: next,
          } satisfies BroadcastMessagePayload)
        } catch {
          // ignore closed channel
        }
      }
      return next
    },
    [writeStateToStorage],
  )

  const publishLocationBeacon = useCallback(
    (containerId: string, beacon: LocationBeacon, options?: { fromRemote?: boolean }) => {
      setLiveBeaconInStore(containerId, beacon)
      // Update storage snapshot silently without full React tree setState
      try {
        const snapshot: PersistedNetworkState = {
          ...stateRef.current,
          containers: stateRef.current.containers.map((c) =>
            c.id === containerId ? { ...c, location: beacon } : c,
          ),
        }
        stateRef.current = snapshot
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
      } catch {
        // ignore storage quota
      }

      if (!options?.fromRemote) {
        try {
          channelRef.current?.postMessage({
            type: 'LOCATION_BEACON',
            senderTabId: TAB_ID,
            fromRemote: false,
            containerId,
            beacon,
          } satisfies BroadcastMessagePayload)
        } catch {
          // ignore closed channel
        }
      }
    },
    [],
  )

  // Cross-tab BroadcastChannel + localStorage event fallback (loop-safe via senderTabId & fromRemote)
  useEffect(() => {
    const handleStorageFallback = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return
      try {
        const parsed = JSON.parse(e.newValue) as PersistedNetworkState
        if (!parsed || !Array.isArray(parsed.containers)) return
        hydrateLiveBeaconsFromContainers(parsed.containers)
        stateRef.current = parsed
        setState(parsed)
      } catch {
        // ignore malformed external JSON
      }
    }
    window.addEventListener('storage', handleStorageFallback)

    let ch: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(CHANNEL_NAME)
      channelRef.current = ch
      ch.onmessage = (event: MessageEvent<BroadcastMessagePayload>) => {
        const rawMsg = event.data
        if (!rawMsg || rawMsg.senderTabId === TAB_ID || rawMsg.fromRemote === true) {
          return
        }
        const remoteMsg = { ...rawMsg, fromRemote: true as const }
        if (remoteMsg.type === 'NETWORK_SYNC' && remoteMsg.state) {
          hydrateLiveBeaconsFromContainers(remoteMsg.state.containers)
          commitNetworkState(() => remoteMsg.state, { fromRemote: true })
        } else if (remoteMsg.type === 'LOCATION_BEACON' && remoteMsg.beacon) {
          publishLocationBeacon(remoteMsg.containerId, remoteMsg.beacon, { fromRemote: true })
        } else if (remoteMsg.type === 'QR_SCAN_EVENT' && remoteMsg.verified) {
          commitNetworkState(
            (prev) => ({
              ...prev,
              containers: prev.containers.map((c) =>
                c.id === remoteMsg.containerId && !c.qrVerifiedIds.includes(remoteMsg.itemId)
                  ? {
                      ...c,
                      qrVerifiedIds: [...c.qrVerifiedIds, remoteMsg.itemId],
                    }
                  : c,
              ),
            }),
            { fromRemote: true },
          )
        }
      }
    }

    return () => {
      window.removeEventListener('storage', handleStorageFallback)
      if (ch) {
        ch.close()
        channelRef.current = null
      }
    }
  }, [commitNetworkState, publishLocationBeacon])

  useEffect(() => {
    return subscribeTelemetryRegistry(() => {
      setExternalProviders(getExternalTelemetryProviders())
    })
  }, [])

  const activeContainer = useMemo(
    () =>
      state.containers.find((c) => c.id === state.activeContainerId) ||
      state.containers[0] ||
      null,
    [state.containers, state.activeContainerId],
  )

  const updateContainerLocation = useCallback(
    (containerId: string, beacon: LocationBeacon) => {
      publishLocationBeacon(containerId, beacon)
    },
    [publishLocationBeacon],
  )

  // Attach any registered external AIS / Truck GPS telemetry providers ONLY for containers with liveBroadcast=true
  const liveContainerSignature = useMemo(
    () =>
      state.containers
        .filter((c) => c.liveBroadcast)
        .map((c) => c.id)
        .join('|'),
    [state.containers],
  )

  useEffect(() => {
    if (externalProviders.length === 0 || !liveContainerSignature) return
    const activeIds = liveContainerSignature.split('|').filter(Boolean)
    const unsubs: Array<() => void> = []
    for (const cid of activeIds) {
      for (const provider of externalProviders) {
        unsubs.push(
          provider.subscribe(cid, (beacon) => {
            publishLocationBeacon(cid, beacon)
          }),
        )
      }
    }
    return () => {
      unsubs.forEach((u) => u())
    }
  }, [externalProviders, liveContainerSignature, publishLocationBeacon])

  // Simulated Voyage (2s interpolation) — runs ONLY when liveBroadcast=true & mode='simulated'
  const simulatedTargetsSignature = useMemo(
    () =>
      state.containers
        .filter((c) => c.liveBroadcast && (c.locationSourceMode || 'simulated') === 'simulated')
        .map((c) => `${c.id}:${c.activeLegIndex}`)
        .join('|'),
    [state.containers],
  )

  useEffect(() => {
    if (!simulatedTargetsSignature) return
    const timer = window.setInterval(() => {
      for (const c of stateRef.current.containers) {
        if (!c.liveBroadcast || (c.locationSourceMode || 'simulated') !== 'simulated') {
          continue
        }
        const leg = c.legs[c.activeLegIndex] || c.legs[0]
        if (!leg) continue
        const start = resolveLocationCoord(leg.from)
        const end = resolveLocationCoord(leg.to)
        const prevT = simProgressRef.current[c.id] ?? 0.15
        const nextT = prevT >= 0.96 ? 0.08 : Number((prevT + 0.06).toFixed(3))
        simProgressRef.current[c.id] = nextT

        const arcLift = leg.mode === 'sea' ? Math.sin(nextT * Math.PI) * 1.35 : 0
        const lat = Number((start.lat + (end.lat - start.lat) * nextT - arcLift).toFixed(4))
        const lng = Number((start.lng + (end.lng - start.lng) * nextT).toFixed(4))
        const heading = computeBearingDeg(start.lat, start.lng, end.lat, end.lng)
        const speed =
          leg.mode === 'sea' ? 19.4 : leg.mode === 'land_rail' ? 68.0 : 58.5

        publishLocationBeacon(c.id, {
          lat,
          lng,
          mode: leg.mode,
          source: 'simulated',
          heading,
          speedKnotsOrKmh: speed,
          updatedAt: nowIsoShort(),
          label: `${leg.from} → ${leg.to} (${Math.round(nextT * 100)}%)`,
        })
      }
    }, 2000)
    return () => window.clearInterval(timer)
  }, [simulatedTargetsSignature, publishLocationBeacon])

  // Browser GPS watcher — runs ONLY when liveBroadcast=true & mode='browser_gps'
  const browserGpsTargetId = useMemo(
    () =>
      state.containers.find(
        (c) => c.liveBroadcast && c.locationSourceMode === 'browser_gps',
      )?.id || '',
    [state.containers],
  )

  useEffect(() => {
    if (!browserGpsTargetId) return
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const container = stateRef.current.containers.find((c) => c.id === browserGpsTargetId)
        const legMode: TransportMode =
          container?.legs[container.activeLegIndex]?.mode || 'sea'
        publishLocationBeacon(browserGpsTargetId, {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          mode: legMode,
          source: 'browser_gps',
          heading:
            typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
              ? Math.round(pos.coords.heading)
              : undefined,
          speedKnotsOrKmh:
            typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed)
              ? Number((pos.coords.speed * 3.6).toFixed(1))
              : undefined,
          updatedAt: nowIsoShort(),
          label: `Live Device GPS (±${Math.round(pos.coords.accuracy || 10)}m)`,
        })
        setGpsError(null)
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? 'GPS permission denied by browser. Switch to Simulate Voyage or Manual Coordinates.'
            : `GPS signal unavailable (${err.message || 'timeout'}). Switch to Simulate Voyage or Manual Coordinates.`,
        )
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    )
    return () => {
      navigator.geolocation.clearWatch(watchId)
    }
  }, [browserGpsTargetId, publishLocationBeacon])

  const setActiveContainerId = useCallback(
    (containerId: string) => {
      commitNetworkState((prev) => ({ ...prev, activeContainerId: containerId }))
    },
    [commitNetworkState],
  )

  const setActiveRole = useCallback(
    (role: NetworkRole) => {
      commitNetworkState((prev) => ({ ...prev, activeRole: role }))
    },
    [commitNetworkState],
  )

  const addContainer = useCallback(
    (input: {
      name: string
      containerType: ContainerSizeType
      origin: string
      destination: string
      items?: NetworkCargoItem[]
    }) => {
      const id = `CNT-${Date.now().toString(36).slice(-4).toUpperCase()}`
      const newNode: ContainerNode = {
        id,
        name: input.name.trim() || `Sea Container ${id}`,
        containerType: input.containerType,
        status: 'planning',
        origin: input.origin.trim() || 'Chennai / Ennore Port',
        destination: input.destination.trim() || 'Rotterdam Port',
        stops: [],
        legs: buildDirectSeaLegs(input.origin, input.destination, []),
        activeLegIndex: 0,
        items: input.items || [],
        qrVerifiedIds: [],
        flaggedIssues: [],
        isSealed: false,
        liveBroadcast: false,
        locationSourceMode: 'simulated',
        auditLog: [
          makeAudit(
            stateRef.current.activeRole,
            'Created Direct Port-to-Port Sea Container',
            `${input.origin || 'Ennore'} → ${input.destination || 'Rotterdam'} (${input.containerType})`,
          ),
        ],
      }
      commitNetworkState((prev) => ({
        ...prev,
        containers: [...prev.containers, newNode],
        activeContainerId: id,
      }))
      return newNode
    },
    [commitNetworkState],
  )

  const recordSealedBlock = useCallback(
    (containerId: string, attemptedAction: string): ActionOutcome => {
      const msg = `Sealed container (${containerId}) blocks ${attemptedAction}. Unlock seal first.`
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId
            ? {
                ...c,
                tamperWarning: `${msg} (${nowIsoShort()})`,
                auditLog: [
                  makeAudit(prev.activeRole, `Blocked ${attemptedAction} (Sealed)`, `Seal: ${c.sealId || 'LOCKED'}`),
                  ...c.auditLog,
                ],
              }
            : c,
        ),
      }))
      return { ok: false, error: msg }
    },
    [commitNetworkState],
  )

  const switchToLandLeg = useCallback(
    (containerId: string, landMode: 'land_truck' | 'land_rail', hubName?: string): ActionOutcome => {
      const target = stateRef.current.containers.find((c) => c.id === containerId)
      if (!target) return { ok: false, error: 'Container not found.' }
      if (target.isSealed) return recordSealedBlock(containerId, 'route leg switch')

      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const lastLeg = c.legs[c.legs.length - 1]
          const cleanHub = hubName?.trim()
          let nextLegs: RouteLeg[]
          let nextStops = [...(c.stops || [])]
          let nextActiveIdx = c.activeLegIndex
          if (cleanHub) {
            const originEnd = lastLeg ? lastLeg.to : c.destination
            nextStops = [...nextStops, originEnd]
            nextLegs = [
              ...c.legs,
              {
                id: `LEG-${c.legs.length + 1}`,
                mode: landMode,
                from: originEnd,
                to: cleanHub,
                label: landMode === 'land_rail' ? 'Freight Rail Leg' : 'Linehaul Truck Leg',
              },
            ]
            nextActiveIdx = nextLegs.length - 1
          } else {
            nextLegs = c.legs.map((leg, idx) =>
              idx === c.activeLegIndex
                ? {
                    ...leg,
                    mode: landMode,
                    label: landMode === 'land_rail' ? 'Freight Rail Leg' : 'Linehaul Truck Leg',
                  }
                : leg,
            )
          }
          return {
            ...c,
            status: c.status === 'planning' ? 'in_transit' : c.status,
            stops: nextStops,
            destination: nextLegs[nextLegs.length - 1]?.to || c.destination,
            legs: nextLegs,
            activeLegIndex: Math.max(0, Math.min(nextLegs.length - 1, nextActiveIdx)),
            auditLog: [
              makeAudit(
                prev.activeRole,
                `Switched to ${landMode === 'land_rail' ? 'Land Rail' : 'Land Truck'} Leg`,
                cleanHub ? `Extended route to ${cleanHub}` : `Updated Leg #${c.activeLegIndex + 1}`,
              ),
              ...c.auditLog,
            ],
          }
        }),
      }))
      return { ok: true }
    },
    [commitNetworkState, recordSealedBlock],
  )

  const addStopToContainer = useCallback(
    (containerId: string, stopCity: string, mode: TransportMode = 'sea'): ActionOutcome => {
      const cleanStop = stopCity.trim()
      if (!cleanStop) return { ok: false, error: 'Enter an intermediate stop name.' }
      const target = stateRef.current.containers.find((c) => c.id === containerId)
      if (!target) return { ok: false, error: 'Container not found.' }
      if (target.isSealed) return recordSealedBlock(containerId, 'adding stop')

      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const nextStops = [...(c.stops || []), cleanStop]
          const existingLast = c.legs[c.legs.length - 1]
          const finalDest = existingLast ? existingLast.to : c.destination
          const prefixLegs = c.legs.slice(0, -1)
          const splitStart = existingLast ? existingLast.from : c.origin
          const splitMode: TransportMode = existingLast?.mode || 'sea'
          const nextLegs: RouteLeg[] = [
            ...prefixLegs,
            {
              id: `LEG-${prefixLegs.length + 1}`,
              mode: splitMode,
              from: splitStart,
              to: cleanStop,
              label: splitMode === 'sea' ? 'Sea Segment' : 'Land Segment',
            },
            {
              id: `LEG-${prefixLegs.length + 2}`,
              mode,
              from: cleanStop,
              to: finalDest,
              label:
                mode === 'sea'
                  ? 'Onward Sea Segment'
                  : mode === 'land_rail'
                    ? 'Onward Rail Leg'
                    : 'Onward Truck Leg',
            },
          ]
          return {
            ...c,
            stops: nextStops,
            legs: nextLegs,
            activeLegIndex: Math.min(c.activeLegIndex, nextLegs.length - 1),
            auditLog: [
              makeAudit(prev.activeRole, 'Added Intermediate Stop', `${cleanStop} (${mode})`),
              ...c.auditLog,
            ],
          }
        }),
      }))
      return { ok: true }
    },
    [commitNetworkState, recordSealedBlock],
  )

  const removeStopFromContainer = useCallback(
    (containerId: string, stopIndex: number): ActionOutcome => {
      const target = stateRef.current.containers.find((c) => c.id === containerId)
      if (!target) return { ok: false, error: 'Container not found.' }
      if (target.isSealed) return recordSealedBlock(containerId, 'removing stop')

      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const currentStops = c.stops || []
          if (stopIndex < 0 || stopIndex >= currentStops.length) return c
          const removedName = currentStops[stopIndex]
          const nextStops = currentStops.filter((_, idx) => idx !== stopIndex)
          const nextLegs = buildDirectSeaLegs(c.origin, c.destination, nextStops, c.legs)
          return {
            ...c,
            stops: nextStops,
            legs: nextLegs,
            activeLegIndex: Math.max(0, Math.min(c.activeLegIndex, nextLegs.length - 1)),
            auditLog: [
              makeAudit(prev.activeRole, 'Removed Intermediate Stop', removedName),
              ...c.auditLog,
            ],
          }
        }),
      }))
      return { ok: true }
    },
    [commitNetworkState, recordSealedBlock],
  )

  const setActiveLeg = useCallback(
    (containerId: string, legIndex: number) => {
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId
            ? {
                ...c,
                activeLegIndex: Math.max(0, Math.min(c.legs.length - 1, legIndex)),
                auditLog: [
                  makeAudit(prev.activeRole, 'Updated Active Route Leg', `Leg #${legIndex + 1}`),
                  ...c.auditLog,
                ],
              }
            : c,
        ),
      }))
    },
    [commitNetworkState],
  )

  const toggleLiveBroadcast = useCallback(
    (containerId: string, enabled?: boolean) => {
      setGpsError(null)
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const nextVal = enabled !== undefined ? enabled : !c.liveBroadcast
          return {
            ...c,
            liveBroadcast: nextVal,
            auditLog: [
              makeAudit(
                prev.activeRole,
                nextVal
                  ? 'Enabled Optional Live Location Broadcast'
                  : 'Stopped Live Location Broadcast',
                `Source: ${c.locationSourceMode || 'simulated'}`,
              ),
              ...c.auditLog,
            ],
          }
        }),
      }))
    },
    [commitNetworkState],
  )

  const setBroadcastMode = useCallback(
    (containerId: string, mode: 'simulated' | 'browser_gps' | 'manual') => {
      if (mode === 'browser_gps' && (typeof navigator === 'undefined' || !navigator.geolocation)) {
        setGpsError('Browser Geolocation API is unavailable in this environment.')
      } else {
        setGpsError(null)
      }
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId ? { ...c, locationSourceMode: mode } : c,
        ),
      }))
    },
    [commitNetworkState],
  )

  const toggleContainerSeal = useCallback(
    (containerId: string) => {
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const nextSealed = !c.isSealed
          const nextSealId = nextSealed
            ? c.sealId || `ICN-SEAL-${Math.floor(10000 + Math.random() * 89999)}`
            : c.sealId
          return {
            ...c,
            isSealed: nextSealed,
            sealId: nextSealId,
            status: nextSealed ? 'sealed' : 'loading',
            tamperWarning: !nextSealed
              ? `Seal ${c.sealId || nextSealId || ''} broken by ${prev.activeRole} at ${nowIsoShort()}. Re-seal after inspection.`
              : undefined,
            auditLog: [
              makeAudit(
                prev.activeRole,
                nextSealed ? 'Locked & Sealed Container' : 'Unsealed Container (Tamper Notice)',
                nextSealId ? `Seal ID: ${nextSealId}` : undefined,
              ),
              ...c.auditLog,
            ],
          }
        }),
      }))
    },
    [commitNetworkState],
  )

  const transferBoxBetweenContainers = useCallback(
    (fromId: string, toId: string, itemId: string): ActionOutcome => {
      if (fromId === toId) {
        return { ok: false, error: 'Source and destination containers must be different.' }
      }
      const fromContainer = stateRef.current.containers.find((c) => c.id === fromId)
      const toContainer = stateRef.current.containers.find((c) => c.id === toId)
      if (!fromContainer || !toContainer) {
        return { ok: false, error: 'Container not found.' }
      }
      const item = fromContainer.items.find((i) => i.id === itemId)
      if (!item) {
        return { ok: false, error: 'Box not found in source container.' }
      }
      if (fromContainer.isSealed || toContainer.isSealed) {
        const sealedTarget = fromContainer.isSealed ? fromContainer : toContainer
        return recordSealedBlock(sealedTarget.id, `box transfer (${itemId})`)
      }

      const targetSpec = CONTAINER_TYPE_SPECS[toContainer.containerType]
      const targetPlan = computeLoadPlan(
        toPlannerPackages({ ...toContainer, items: [...toContainer.items, item] }),
        targetSpec,
      )
      if (targetPlan.unplaced.some((u) => u.pkg.id === item.id)) {
        return {
          ok: false,
          error: `Transfer blocked: ${targetPlan.unplaced[0]?.reason || 'Insufficient space/payload in destination container.'}`,
        }
      }

      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id === fromId) {
            return {
              ...c,
              items: c.items.filter((i) => i.id !== itemId),
              qrVerifiedIds: c.qrVerifiedIds.filter((id) => id !== itemId),
              auditLog: [
                makeAudit(
                  prev.activeRole,
                  'Cross-Dock Transferred Out',
                  `${item.id} (${item.description}) → ${toContainer.id}`,
                ),
                ...c.auditLog,
              ],
            }
          }
          if (c.id === toId) {
            const wasVerified = fromContainer.qrVerifiedIds.includes(itemId)
            return {
              ...c,
              items: [...c.items, item],
              qrVerifiedIds: wasVerified
                ? Array.from(new Set([...c.qrVerifiedIds, itemId]))
                : c.qrVerifiedIds,
              auditLog: [
                makeAudit(
                  prev.activeRole,
                  'Cross-Dock Received In',
                  `${item.id} (${item.description}) ← ${fromContainer.id}`,
                ),
                ...c.auditLog,
              ],
            }
          }
          return c
        }),
      }))
      return { ok: true }
    },
    [commitNetworkState, recordSealedBlock],
  )

  const flagContainerIssue = useCallback(
    (containerId: string, itemId: string, reason: string) => {
      const cleanReason = reason.trim() || 'Physical damage / orientation check required'
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const entryText = `${itemId}: ${cleanReason}`
          return {
            ...c,
            flaggedIssues: Array.from(new Set([entryText, ...c.flaggedIssues])),
            items: c.items.map((it) =>
              it.id === itemId ? { ...it, flaggedReason: cleanReason } : it,
            ),
            auditLog: [
              makeAudit(prev.activeRole, `Flagged 3D Cargo Issue (${itemId})`, cleanReason),
              ...c.auditLog,
            ],
          }
        }),
      }))
    },
    [commitNetworkState],
  )

  const verifyNetworkQr = useCallback(
    (
      containerId: string,
      tokenOrId: string,
    ): { ok: boolean; tone: 'valid' | 'warning' | 'invalid'; message: string } => {
      const container = stateRef.current.containers.find((c) => c.id === containerId)
      if (!container) {
        playQrBeep('invalid')
        return { ok: false, tone: 'invalid', message: 'Container not found.' }
      }
      const query = tokenOrId.trim().toLowerCase()
      const matched = container.items.find(
        (it) => it.id.toLowerCase() === query || it.qrToken.toLowerCase() === query,
      )
      if (!matched) {
        playQrBeep('invalid')
        commitNetworkState((prev) => ({
          ...prev,
          containers: prev.containers.map((c) =>
            c.id === containerId
              ? {
                  ...c,
                  flaggedIssues: Array.from(
                    new Set([`Unrecognized QR scan: ${tokenOrId.trim()}`, ...c.flaggedIssues]),
                  ),
                  auditLog: [
                    makeAudit(
                      prev.activeRole,
                      'QR Verification Rejected',
                      `Token "${tokenOrId.trim()}" not manifested`,
                    ),
                    ...c.auditLog,
                  ],
                }
              : c,
          ),
        }))
        return {
          ok: false,
          tone: 'invalid',
          message: `Token "${tokenOrId.trim()}" does not belong to ${container.id}.`,
        }
      }

      if (container.qrVerifiedIds.includes(matched.id)) {
        playQrBeep('warning')
        return {
          ok: true,
          tone: 'warning',
          message: `${matched.id} (${matched.description}) already QR-verified.`,
        }
      }

      playQrBeep('valid')
      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId
            ? {
                ...c,
                qrVerifiedIds: [...c.qrVerifiedIds, matched.id],
                auditLog: [
                  makeAudit(
                    prev.activeRole,
                    'Verified Network QR',
                    `${matched.id} · ${matched.description}`,
                  ),
                  ...c.auditLog,
                ],
              }
            : c,
        ),
      }))
      return {
        ok: true,
        tone: 'valid',
        message: `Verified ${matched.id} · ${matched.description}`,
      }
    },
    [commitNetworkState],
  )

  const addItemToContainer = useCallback(
    (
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
    ): ActionOutcome => {
      const target = stateRef.current.containers.find((c) => c.id === containerId)
      if (!target) return { ok: false, error: 'Container not found.' }
      if (target.isSealed) return recordSealedBlock(containerId, 'adding cargo box')

      commitNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const nextNum = c.items.length + 1
          const itemId = `${c.id}-B${String(nextNum).padStart(2, '0')}`
          const newItem: NetworkCargoItem = {
            id: itemId,
            description: input.description.trim() || `Cargo Unit ${nextNum}`,
            stopNumber: Math.max(1, input.stopNumber || 1),
            lengthCm: Math.max(1, input.lengthCm),
            widthCm: Math.max(1, input.widthCm),
            heightCm: Math.max(1, input.heightCm),
            weightKg: Math.max(0.1, input.weightKg),
            fragile: input.fragile,
            keepUpright: input.keepUpright,
            stackable: input.stackable,
            senderId: 'LOCAL',
            senderName: c.origin,
            receiverId: c.destination,
            qrToken: `ICN|${c.id}|${itemId}|S${Math.max(1, input.stopNumber || 1)}`,
          }
          return {
            ...c,
            items: [...c.items, newItem],
            auditLog: [
              makeAudit(
                prev.activeRole,
                `Added Cargo Box (${itemId})`,
                `${newItem.description} · ${newItem.lengthCm}×${newItem.widthCm}×${newItem.heightCm} cm · ${newItem.weightKg} kg`,
              ),
              ...c.auditLog,
            ],
          }
        }),
      }))
      return { ok: true }
    },
    [commitNetworkState, recordSealedBlock],
  )

  const syncShipmentToNetwork = useCallback(
    (shipment: ShipmentSummary, packages: CargoPackage[]): number => {
      const grouped = new Map<number, CargoPackage[]>()
      for (const pkg of packages) {
        const idx = Math.max(1, pkg.containerIndex || 1)
        const list = grouped.get(idx) || []
        list.push(pkg)
        grouped.set(idx, list)
      }
      const totalContainers = Math.max(1, shipment.containerCount || 1, grouped.size)
      const originPort = shipment.origin.trim() || 'Origin Hub'
      const orderedStops = (shipment.stopsConfig || [])
        .slice()
        .sort((a, b) => a.stopNumber - b.stopNumber)
        .map((s) => s.city.trim())
        .filter(Boolean)
      const destPort =
        orderedStops[orderedStops.length - 1] ||
        shipment.stops[shipment.stops.length - 1] ||
        'Destination Port'
      const intermediateStops =
        orderedStops.length > 1 ? orderedStops.slice(0, -1) : []
      const mappedSize: ContainerSizeType =
        shipment.vehicleId === 'container-20ft' ? '20ft' : '40ft'

      const syncedNodes: ContainerNode[] = Array.from(
        { length: totalContainers },
        (_, i) => {
          const idx = i + 1
          const boxGroup = grouped.get(idx) || []
          const cid = `${shipment.id}-C${idx}`
          const verifiedIds = boxGroup
            .filter((p) => p.status !== 'expected' && p.status !== 'missing')
            .map((p) => p.id)

          return {
            id: cid,
            name: `${shipment.id} · Container ${idx}`,
            containerType: mappedSize,
            status: shipment.alignmentLocked ? 'sealed' : 'loading',
            origin: originPort,
            destination: destPort,
            stops: intermediateStops,
            legs: buildDirectSeaLegs(originPort, destPort, intermediateStops),
            activeLegIndex: 0,
            liveBroadcast: false,
            locationSourceMode: 'simulated',
            isSealed: shipment.alignmentLocked,
            sealId: shipment.alignmentLocked ? `ICN-${shipment.id.slice(-4)}-C${idx}` : undefined,
            qrVerifiedIds: verifiedIds,
            flaggedIssues: boxGroup
              .filter((p) => p.status === 'missing' || p.status === 'damaged')
              .map((p) => `${p.id}: ${p.status}`),
            items: boxGroup.map((p) => ({
              id: p.id,
              description: p.description,
              stopNumber: p.stopNumber,
              lengthCm: p.rotatedDims?.l ?? p.lengthCm,
              widthCm: p.rotatedDims?.w ?? p.widthCm,
              heightCm: p.rotatedDims?.h ?? p.heightCm,
              weightKg: p.weightKg,
              fragile: p.fragile,
              keepUpright: p.keepUpright,
              stackable: p.stackable,
              senderId: p.senderId,
              senderName: p.senderName,
              receiverId: p.receiverId,
              qrToken: p.qrToken || p.id,
            })),
            auditLog: [
              makeAudit(
                stateRef.current.activeRole,
                'Synced Live Shipment to Intermodal Fleet',
                `${shipment.id} Container ${idx} (${boxGroup.length} real packages)`,
              ),
            ],
          }
        },
      )

      commitNetworkState((prev) => {
        const nonMatching = prev.containers.filter(
          (c) => !c.id.startsWith(`${shipment.id}-C`),
        )
        const merged = [...syncedNodes, ...nonMatching]
        return {
          ...prev,
          containers: merged,
          activeContainerId: syncedNodes[0]?.id || merged[0]?.id || '',
        }
      })
      return syncedNodes.length
    },
    [commitNetworkState],
  )

  return {
    containers: state.containers,
    activeContainer,
    activeContainerId: activeContainer?.id || '',
    activeRole: state.activeRole,
    gpsError,
    externalProviders,
    setActiveContainerId,
    setActiveRole,
    addContainer,
    addItemToContainer,
    switchToLandLeg,
    addStopToContainer,
    removeStopFromContainer,
    setActiveLeg,
    toggleLiveBroadcast,
    setBroadcastMode,
    updateContainerLocation,
    toggleContainerSeal,
    transferBoxBetweenContainers,
    flagContainerIssue,
    verifyNetworkQr,
    syncShipmentToNetwork,
  }
}
