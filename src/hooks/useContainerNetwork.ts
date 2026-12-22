import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getExternalTelemetryProviders,
  subscribeTelemetryRegistry,
} from '../services/telemetryRegistry'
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

interface PersistedNetworkState {
  containers: ContainerNode[]
  activeContainerId: string
  activeRole: NetworkRole
}

type BroadcastMessagePayload =
  | {
      type: 'NETWORK_SYNC'
      senderTabId: string
      state: PersistedNetworkState
    }
  | {
      type: 'QR_SCAN_EVENT'
      senderTabId: string
      containerId: string
      itemId: string
      verified: boolean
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

export function buildDirectSeaLegs(origin: string, destination: string, stops: string[] = []): RouteLeg[] {
  const points = [origin.trim() || 'Chennai / Ennore Port', ...stops.filter((s) => s.trim()), destination.trim() || 'Rotterdam Port']
  return points.slice(0, -1).map((from, idx) => ({
    id: `LEG-${idx + 1}`,
    mode: 'sea',
    from,
    to: points[idx + 1],
    label: stops.length === 0 ? 'Direct Port-to-Port Sea' : `Sea Segment ${idx + 1}`,
  }))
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

export function createDemoNetworkContainers(role: NetworkRole = 'Dispatcher'): ContainerNode[] {
  const ts = nowIsoShort()
  return [
    {
      id: 'CNT-SEA-40HC',
      name: 'Maersk Horizon · Sea Express',
      containerType: '40ft_HC',
      status: 'in_transit',
      origin: 'Chennai / Ennore Port',
      destination: 'Rotterdam Port',
      stops: [],
      legs: buildDirectSeaLegs('Chennai / Ennore Port', 'Rotterdam Port', []),
      activeLegIndex: 0,
      liveBroadcast: false,
      locationSourceMode: 'simulated',
      isSealed: true,
      sealId: 'ICN-SEAL-88421',
      qrVerifiedIds: ['NET-101', 'NET-102', 'NET-103'],
      flaggedIssues: [],
      items: [
        {
          id: 'NET-101',
          description: 'CNC Spindle Pallets',
          stopNumber: 1,
          lengthCm: 120,
          widthCm: 100,
          heightCm: 95,
          weightKg: 820,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-EN1',
          senderName: 'Apex Precision Foundry',
          receiverId: 'RCV-RTM',
          qrToken: 'ICN|CNT-SEA-40HC|NET-101|S1',
        },
        {
          id: 'NET-102',
          description: 'Automotive Stator Crates',
          stopNumber: 1,
          lengthCm: 115,
          widthCm: 95,
          heightCm: 90,
          weightKg: 640,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-EN2',
          senderName: 'Bharat Driveshaft Ltd',
          receiverId: 'RCV-RTM',
          qrToken: 'ICN|CNT-SEA-40HC|NET-102|S1',
        },
        {
          id: 'NET-103',
          description: 'Optical Sensor Modules',
          stopNumber: 1,
          lengthCm: 90,
          widthCm: 75,
          heightCm: 70,
          weightKg: 210,
          fragile: true,
          keepUpright: true,
          stackable: false,
          senderId: 'SND-EN1',
          senderName: 'Apex Precision Foundry',
          receiverId: 'RCV-RTM',
          qrToken: 'ICN|CNT-SEA-40HC|NET-103|S1',
        },
        {
          id: 'NET-104',
          description: 'Hydraulic Valve Assemblies',
          stopNumber: 1,
          lengthCm: 110,
          widthCm: 90,
          heightCm: 85,
          weightKg: 540,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-EN3',
          senderName: 'Southern Hydraulics',
          receiverId: 'RCV-RTM',
          qrToken: 'ICN|CNT-SEA-40HC|NET-104|S1',
        },
      ],
      auditLog: [
        {
          id: 'AUD-DEMO-1',
          timestamp: ts,
          role,
          action: 'Demo Scenario Loaded (Direct Port-to-Port Sea)',
          details: '40ft High-Cube assigned Ennore Port → Rotterdam Port (seal ICN-SEAL-88421).',
        },
      ],
    },
    {
      id: 'CNT-INT-40F',
      name: 'Intermodal Sea + Rail + Truck',
      containerType: '40ft',
      status: 'loading',
      origin: 'Nhava Sheva (JNPT)',
      destination: 'Bengaluru',
      stops: ['Mundra Port', 'ICD Tughlakabad'],
      legs: [
        { id: 'LEG-1', mode: 'sea', from: 'Nhava Sheva (JNPT)', to: 'Mundra Port', label: 'Coastal Sea Feeder' },
        { id: 'LEG-2', mode: 'land_rail', from: 'Mundra Port', to: 'ICD Tughlakabad', label: 'Dedicated Freight Rail' },
        { id: 'LEG-3', mode: 'land_truck', from: 'ICD Tughlakabad', to: 'Bengaluru', label: 'Last-Mile Linehaul Truck' },
      ],
      activeLegIndex: 0,
      liveBroadcast: false,
      locationSourceMode: 'simulated',
      isSealed: false,
      qrVerifiedIds: ['NET-201', 'NET-202'],
      flaggedIssues: [],
      items: [
        {
          id: 'NET-201',
          description: 'Mundra Port Solar Inverters',
          stopNumber: 1,
          lengthCm: 120,
          widthCm: 100,
          heightCm: 95,
          weightKg: 490,
          fragile: true,
          keepUpright: true,
          stackable: false,
          senderId: 'SND-MUM',
          senderName: 'SolarGrid India',
          receiverId: 'RCV-MUN',
          qrToken: 'ICN|CNT-INT-40F|NET-201|S1',
        },
        {
          id: 'NET-202',
          description: 'Delhi ICD Switchgear Racks',
          stopNumber: 2,
          lengthCm: 130,
          widthCm: 100,
          heightCm: 110,
          weightKg: 760,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-MUM',
          senderName: 'SolarGrid India',
          receiverId: 'RCV-DEL',
          qrToken: 'ICN|CNT-INT-40F|NET-202|S2',
        },
        {
          id: 'NET-203',
          description: 'Bengaluru EV Battery Enclosures',
          stopNumber: 3,
          lengthCm: 140,
          widthCm: 110,
          heightCm: 105,
          weightKg: 980,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-PNE',
          senderName: 'VoltCore Mobility',
          receiverId: 'RCV-BLR',
          qrToken: 'ICN|CNT-INT-40F|NET-203|S3',
        },
        {
          id: 'NET-204',
          description: 'Server Rack Chassis',
          stopNumber: 3,
          lengthCm: 120,
          widthCm: 95,
          heightCm: 100,
          weightKg: 610,
          fragile: true,
          keepUpright: true,
          stackable: false,
          senderId: 'SND-PNE',
          senderName: 'VoltCore Mobility',
          receiverId: 'RCV-BLR',
          qrToken: 'ICN|CNT-INT-40F|NET-204|S3',
        },
      ],
      auditLog: [
        {
          id: 'AUD-DEMO-2',
          timestamp: ts,
          role,
          action: 'Intermodal Multi-Stop Leg Plan Initialized',
          details: 'Sea → Freight Rail → Linehaul Truck across 3 delivery stops.',
        },
      ],
    },
    {
      id: 'CNT-FED-20F',
      name: 'South Bay Feeder · Cross-Dock Ready',
      containerType: '20ft',
      status: 'planning',
      origin: 'Kochi Port',
      destination: 'Chennai / Ennore Port',
      stops: ['Colombo Port'],
      legs: [
        { id: 'LEG-1', mode: 'sea', from: 'Kochi Port', to: 'Colombo Port', label: 'Feeder Sea Leg' },
        { id: 'LEG-2', mode: 'land_truck', from: 'Colombo Port', to: 'Chennai / Ennore Port', label: 'Port Drayage Truck' },
      ],
      activeLegIndex: 0,
      liveBroadcast: false,
      locationSourceMode: 'simulated',
      isSealed: false,
      qrVerifiedIds: ['NET-301'],
      flaggedIssues: [],
      items: [
        {
          id: 'NET-301',
          description: 'Processed Spice Drums',
          stopNumber: 1,
          lengthCm: 95,
          widthCm: 95,
          heightCm: 100,
          weightKg: 420,
          fragile: false,
          keepUpright: true,
          stackable: true,
          senderId: 'SND-KOC',
          senderName: 'Malabar Exports',
          receiverId: 'RCV-CMB',
          qrToken: 'ICN|CNT-FED-20F|NET-301|S1',
        },
        {
          id: 'NET-302',
          description: 'Medical Glass Vials',
          stopNumber: 2,
          lengthCm: 85,
          widthCm: 75,
          heightCm: 70,
          weightKg: 195,
          fragile: true,
          keepUpright: true,
          stackable: false,
          senderId: 'SND-KOC',
          senderName: 'Kaveri Pharma Glass',
          receiverId: 'RCV-MAA',
          qrToken: 'ICN|CNT-FED-20F|NET-302|S2',
        },
      ],
      auditLog: [
        {
          id: 'AUD-DEMO-3',
          timestamp: ts,
          role,
          action: 'Feeder Container Provisioned',
          details: 'Ready for cross-dock box transfers at Colombo / Chennai hubs.',
        },
      ],
    },
  ]
}

function readInitialNetworkState(): PersistedNetworkState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedNetworkState>
      if (Array.isArray(parsed.containers)) {
        const activeId =
          parsed.activeContainerId &&
          parsed.containers.some((c) => c.id === parsed.activeContainerId)
            ? parsed.activeContainerId
            : parsed.containers[0]?.id || ''
        return {
          containers: parsed.containers,
          activeContainerId: activeId,
          activeRole: parsed.activeRole || 'Dispatcher',
        }
      }
    }
  } catch {
    // ignore corrupted local storage
  }
  return {
    containers: [],
    activeContainerId: '',
    activeRole: 'Dispatcher',
  }
}

export function useContainerNetwork() {
  const [state, setState] = useState<PersistedNetworkState>(() => readInitialNetworkState())
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [externalProviders, setExternalProviders] = useState(() =>
    getExternalTelemetryProviders(),
  )
  const simProgressRef = useRef<Record<string, number>>({})
  const channelRef = useRef<BroadcastChannel | null>(null)

  const persistAndBroadcast = useCallback((next: PersistedNetworkState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore storage quota errors
    }
    try {
      channelRef.current?.postMessage({
        type: 'NETWORK_SYNC',
        senderTabId: TAB_ID,
        state: next,
      } satisfies BroadcastMessagePayload)
    } catch {
      // ignore closed channel
    }
  }, [])

  const updateNetworkState = useCallback(
    (updater: (prev: PersistedNetworkState) => PersistedNetworkState) => {
      setState((prev) => {
        const next = updater(prev)
        persistAndBroadcast(next)
        return next
      })
    },
    [persistAndBroadcast],
  )

  // Cross-tab BroadcastChannel + localStorage fallback listener
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME)
      channelRef.current = ch
      ch.onmessage = (event: MessageEvent<BroadcastMessagePayload>) => {
        const msg = event.data
        if (!msg || msg.senderTabId === TAB_ID) return
        if (msg.type === 'NETWORK_SYNC' && msg.state) {
          setState(msg.state)
          try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(msg.state))
          } catch {
            // ignore
          }
        }
      }
      return () => {
        ch.close()
        channelRef.current = null
      }
    }
    return undefined
  }, [])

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
      updateNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId ? { ...c, location: beacon } : c,
        ),
      }))
    },
    [updateNetworkState],
  )

  // Attach any registered external AIS / Truck GPS telemetry providers for active broadcasting containers
  useEffect(() => {
    if (externalProviders.length === 0) return
    const unsubs: Array<() => void> = []
    for (const c of state.containers) {
      if (!c.liveBroadcast) continue
      for (const provider of externalProviders) {
        unsubs.push(
          provider.subscribe(c.id, (beacon) => {
            updateContainerLocation(c.id, beacon)
          }),
        )
      }
    }
    return () => {
      unsubs.forEach((u) => u())
    }
  }, [externalProviders, state.containers, updateContainerLocation])

  // Simulated Voyage (2s interpolation) — runs ONLY for containers with liveBroadcast=true & mode='simulated'
  const simulatedContainerIds = useMemo(
    () =>
      state.containers
        .filter((c) => c.liveBroadcast && (c.locationSourceMode || 'simulated') === 'simulated')
        .map((c) => `${c.id}:${c.activeLegIndex}`)
        .join('|'),
    [state.containers],
  )

  useEffect(() => {
    if (!simulatedContainerIds) return
    const timer = window.setInterval(() => {
      setState((prev) => {
        let changed = false
        const nextContainers = prev.containers.map((c) => {
          if (!c.liveBroadcast || (c.locationSourceMode || 'simulated') !== 'simulated') {
            return c
          }
          const leg = c.legs[c.activeLegIndex] || c.legs[0]
          if (!leg) return c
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

          changed = true
          return {
            ...c,
            location: {
              lat,
              lng,
              mode: leg.mode,
              source: 'simulated' as const,
              heading,
              speedKnotsOrKmh: speed,
              updatedAt: nowIsoShort(),
              label: `${leg.from} → ${leg.to} (${Math.round(nextT * 100)}%)`,
            },
          }
        })
        if (!changed) return prev
        const next = { ...prev, containers: nextContainers }
        persistAndBroadcast(next)
        return next
      })
    }, 2000)
    return () => window.clearInterval(timer)
  }, [simulatedContainerIds, persistAndBroadcast])

  // Browser GPS watcher — runs ONLY for containers with liveBroadcast=true & mode='browser_gps'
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
        const container = state.containers.find((c) => c.id === browserGpsTargetId)
        const legMode: TransportMode =
          container?.legs[container.activeLegIndex]?.mode || 'sea'
        updateContainerLocation(browserGpsTargetId, {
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
  }, [browserGpsTargetId, updateContainerLocation]) // eslint-disable-line react-hooks/exhaustive-deps

  const setActiveContainerId = useCallback(
    (containerId: string) => {
      updateNetworkState((prev) => ({ ...prev, activeContainerId: containerId }))
    },
    [updateNetworkState],
  )

  const setActiveRole = useCallback(
    (role: NetworkRole) => {
      updateNetworkState((prev) => ({ ...prev, activeRole: role }))
    },
    [updateNetworkState],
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
            state.activeRole,
            'Created Direct Port-to-Port Sea Container',
            `${input.origin || 'Ennore'} → ${input.destination || 'Rotterdam'} (${input.containerType})`,
          ),
        ],
      }
      updateNetworkState((prev) => ({
        ...prev,
        containers: [...prev.containers, newNode],
        activeContainerId: id,
      }))
      return newNode
    },
    [state.activeRole, updateNetworkState],
  )

  const switchToLandLeg = useCallback(
    (containerId: string, landMode: 'land_truck' | 'land_rail', hubName?: string) => {
      updateNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== containerId) return c
          const lastLeg = c.legs[c.legs.length - 1]
          const cleanHub = hubName?.trim()
          let nextLegs: RouteLeg[]
          let nextStops = [...(c.stops || [])]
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
            stops: nextStops,
            destination: nextLegs[nextLegs.length - 1]?.to || c.destination,
            legs: nextLegs,
            tamperWarning: c.isSealed
              ? 'Route legs modified while digital seal is locked. Re-verify seal before departure.'
              : c.tamperWarning,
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
    },
    [updateNetworkState],
  )

  const addStopToContainer = useCallback(
    (containerId: string, stopCity: string, mode: TransportMode = 'sea') => {
      const cleanStop = stopCity.trim()
      if (!cleanStop) return
      updateNetworkState((prev) => ({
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
            auditLog: [
              makeAudit(prev.activeRole, 'Added Intermediate Stop', `${cleanStop} (${mode})`),
              ...c.auditLog,
            ],
          }
        }),
      }))
    },
    [updateNetworkState],
  )

  const setActiveLeg = useCallback(
    (containerId: string, legIndex: number) => {
      updateNetworkState((prev) => ({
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
    [updateNetworkState],
  )

  const toggleLiveBroadcast = useCallback(
    (containerId: string, enabled?: boolean) => {
      setGpsError(null)
      updateNetworkState((prev) => ({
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
                nextVal ? 'Enabled Optional Live Location Broadcast' : 'Stopped Live Location Broadcast',
                `Source: ${c.locationSourceMode || 'simulated'}`,
              ),
              ...c.auditLog,
            ],
          }
        }),
      }))
    },
    [updateNetworkState],
  )

  const setBroadcastMode = useCallback(
    (containerId: string, mode: 'simulated' | 'browser_gps' | 'manual') => {
      if (mode === 'browser_gps' && (typeof navigator === 'undefined' || !navigator.geolocation)) {
        setGpsError('Browser Geolocation API is unavailable in this environment.')
      } else {
        setGpsError(null)
      }
      updateNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId ? { ...c, locationSourceMode: mode } : c,
        ),
      }))
    },
    [updateNetworkState],
  )

  const toggleContainerSeal = useCallback(
    (containerId: string) => {
      updateNetworkState((prev) => ({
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
    [updateNetworkState],
  )

  const transferBoxBetweenContainers = useCallback(
    (fromId: string, toId: string, itemId: string): { ok: boolean; error?: string } => {
      if (fromId === toId) {
        return { ok: false, error: 'Source and destination containers must be different.' }
      }
      const fromContainer = state.containers.find((c) => c.id === fromId)
      const toContainer = state.containers.find((c) => c.id === toId)
      if (!fromContainer || !toContainer) {
        return { ok: false, error: 'Container not found.' }
      }
      const item = fromContainer.items.find((i) => i.id === itemId)
      if (!item) {
        return { ok: false, error: 'Box not found in source container.' }
      }
      if (fromContainer.isSealed || toContainer.isSealed) {
        return {
          ok: false,
          error: 'Unlock sealed container(s) before transferring boxes to maintain tamper integrity.',
        }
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

      updateNetworkState((prev) => ({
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
    [state.containers, updateNetworkState],
  )

  const flagContainerIssue = useCallback(
    (containerId: string, itemId: string, reason: string) => {
      const cleanReason = reason.trim() || 'Physical damage / orientation check required'
      updateNetworkState((prev) => ({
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
    [updateNetworkState],
  )

  const verifyNetworkQr = useCallback(
    (containerId: string, tokenOrId: string): { ok: boolean; tone: 'valid' | 'warning' | 'invalid'; message: string } => {
      const container = state.containers.find((c) => c.id === containerId)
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
        updateNetworkState((prev) => ({
          ...prev,
          containers: prev.containers.map((c) =>
            c.id === containerId
              ? {
                  ...c,
                  flaggedIssues: Array.from(
                    new Set([`Unrecognized QR scan: ${tokenOrId.trim()}`, ...c.flaggedIssues]),
                  ),
                  auditLog: [
                    makeAudit(prev.activeRole, 'QR Verification Rejected', `Token "${tokenOrId.trim()}" not manifested`),
                    ...c.auditLog,
                  ],
                }
              : c,
          ),
        }))
        return { ok: false, tone: 'invalid', message: `Token "${tokenOrId.trim()}" does not belong to ${container.id}.` }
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
      updateNetworkState((prev) => ({
        ...prev,
        containers: prev.containers.map((c) =>
          c.id === containerId
            ? {
                ...c,
                qrVerifiedIds: [...c.qrVerifiedIds, matched.id],
                auditLog: [
                  makeAudit(prev.activeRole, 'Verified Network QR', `${matched.id} · ${matched.description}`),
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
    [state.containers, updateNetworkState],
  )

  const runDemoScenario = useCallback(() => {
    const demo = createDemoNetworkContainers(state.activeRole)
    updateNetworkState((prev) => ({
      ...prev,
      containers: demo,
      activeContainerId: demo[0].id,
    }))
    return demo
  }, [state.activeRole, updateNetworkState])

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
    switchToLandLeg,
    addStopToContainer,
    setActiveLeg,
    toggleLiveBroadcast,
    setBroadcastMode,
    updateContainerLocation,
    toggleContainerSeal,
    transferBoxBetweenContainers,
    flagContainerIssue,
    verifyNetworkQr,
    runDemoScenario,
  }
}
