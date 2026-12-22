import React, { Suspense, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Printer,
  QrCode,
  Sparkles,
  Trash2,
  Truck,
  Unlock,
  Upload,
} from 'lucide-react'
import type { ViewerPlacedBox } from '../components/Container3DViewer'

const LazyContainer3DViewer = React.lazy(() =>
  import('../components/Container3DViewer').then((m) => ({
    default: m.Container3DViewer,
  })),
)
import { buildDynamicStopZones, getStopColorHex, VEHICLE_PRESETS } from '../data/mockData'
import {
  API_BASE_URL,
  ApiError,
  type ApiOptimizeResponse,
  type ApiVehicleRecommendation,
  lookupUserByUidApi,
  mapExtractedToDraftRows,
  optimizeShipmentApi,
  parseCargoFile,
  parseCargoText,
  recommendVehicleApi,
} from '../services/api'
import type {
  AuthUser,
  BackendHealth,
  CargoDraftRow,
  CargoPackage,
  CustomVehicleSpec,
  NavScreen,
  PlacementResult,
  StopConfig,
  StopNumber,
  UserLookupResult,
  VehicleId,
  VehiclePreset,
} from '../types/cargo'
import { computeLoadPlan } from '../utils/loadPlanner'

interface LoadStudioPageProps {
  hasShipment: boolean
  shipmentId: string
  totalStops: number
  containerCount?: number
  stopsConfig: StopConfig[]
  packages: CargoPackage[]
  draftRows: CargoDraftRow[]
  onUpdateDraftRows: React.Dispatch<React.SetStateAction<CargoDraftRow[]>>
  activeVehicle: VehiclePreset
  onSelectVehicle: (id: VehicleId, customVehicle?: CustomVehicleSpec | null) => void
  focusedPkgId: string | null
  onSelectPackage: (pkg: CargoPackage) => void
  alignmentLocked: boolean
  assignedSenderUid?: string | null
  assignedReceiverUid?: string | null
  authUser: AuthUser | null
  onOpenNewShipment: () => void
  onUpdateStops: (totalStops: number, stopsConfig: StopConfig[]) => Promise<void>
  onSaveDraftOnly: (validRows: CargoDraftRow[]) => Promise<void>
  onDeleteSavedPackage: (packageId: string) => Promise<void>
  onFinalizeAlignment: (
    validDraftRows: CargoDraftRow[],
    livePlacement: PlacementResult,
    assignedSenderUid?: string | null,
    assignedReceiverUid?: string | null,
  ) => Promise<void>
  onUnlockAlignment: () => Promise<void>
  onNavigate: (screen: NavScreen) => void
  backendHealth: BackendHealth
}

type InputMode = 'ai' | 'upload' | 'manual'

function rowMissingCount(r: CargoDraftRow): number {
  let count = 0
  if (!r.description.trim()) count++
  if (r.qty <= 0) count++
  if (r.lengthCm <= 0) count++
  if (r.widthCm <= 0) count++
  if (r.heightCm <= 0) count++
  if (r.weightKg <= 0) count++
  if (!r.stopNumber || r.stopNumber <= 0) count++
  return count
}

export const LoadStudioPage: React.FC<LoadStudioPageProps> = ({
  hasShipment,
  shipmentId,
  totalStops: initialTotalStops,
  containerCount: initialContainerCount = 1,
  stopsConfig: initialStopsConfig,
  packages,
  draftRows,
  onUpdateDraftRows,
  activeVehicle,
  onSelectVehicle,
  focusedPkgId,
  onSelectPackage,
  alignmentLocked,
  assignedSenderUid: initialSenderUid,
  assignedReceiverUid: initialReceiverUid,
  authUser,
  onOpenNewShipment,
  onUpdateStops,
  onSaveDraftOnly,
  onDeleteSavedPackage,
  onFinalizeAlignment,
  onUnlockAlignment,
  onNavigate,
  backendHealth,
}) => {
  // Dynamic 1..N Shipment Stops state
  const [localTotalStops, setLocalTotalStops] = useState<number>(
    Math.max(1, initialTotalStops || initialStopsConfig?.length || 1),
  )
  const [localStopsConfig, setLocalStopsConfig] = useState<StopConfig[]>(() =>
    initialStopsConfig && initialStopsConfig.length > 0
      ? initialStopsConfig
      : [{ stopNumber: 1, city: 'Stop 1', receiverUid: null }],
  )
  const [isSavingStops, setIsSavingStops] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  // 10-Digit Sender & Receiver UID Allotment
  const [senderUidInput, setSenderUidInput] = useState(initialSenderUid || '')
  const [receiverUidInput, setReceiverUidInput] = useState(initialReceiverUid || '')
  const [senderLookupRaw, setSenderLookupRaw] = useState<{
    uid: string
    status: 'ok' | 'err'
    user?: UserLookupResult
    msg?: string
  } | null>(null)
  const [receiverLookupRaw, setReceiverLookupRaw] = useState<{
    uid: string
    status: 'ok' | 'err'
    user?: UserLookupResult
    msg?: string
  } | null>(null)

  useEffect(() => {
    const clean = senderUidInput.trim()
    if (!/^[1-9]\d{9}$/.test(clean) || !backendHealth.connected) {
      return
    }
    let cancelled = false
    const t = window.setTimeout(async () => {
      try {
        const res = await lookupUserByUidApi(clean)
        if (!cancelled) setSenderLookupRaw({ uid: clean, status: 'ok', user: res })
      } catch (err) {
        if (!cancelled) {
          setSenderLookupRaw({
            uid: clean,
            status: 'err',
            msg: err instanceof ApiError ? err.message : 'UID lookup failed',
          })
        }
      }
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [senderUidInput, backendHealth.connected])

  useEffect(() => {
    const clean = receiverUidInput.trim()
    if (!/^[1-9]\d{9}$/.test(clean) || !backendHealth.connected) {
      return
    }
    let cancelled = false
    const t = window.setTimeout(async () => {
      try {
        const res = await lookupUserByUidApi(clean)
        if (!cancelled) setReceiverLookupRaw({ uid: clean, status: 'ok', user: res })
      } catch (err) {
        if (!cancelled) {
          setReceiverLookupRaw({
            uid: clean,
            status: 'err',
            msg: err instanceof ApiError ? err.message : 'UID lookup failed',
          })
        }
      }
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [receiverUidInput, backendHealth.connected])

  const senderLookup = useMemo(() => {
    const clean = senderUidInput.trim()
    if (!clean) return { status: 'idle' as const }
    if (!/^[1-9]\d{9}$/.test(clean)) {
      return { status: 'err' as const, msg: 'Enter 10 numeric digits (first digit 1-9)' }
    }
    if (senderLookupRaw && senderLookupRaw.uid === clean) {
      return senderLookupRaw
    }
    return { status: 'idle' as const }
  }, [senderUidInput, senderLookupRaw])

  const receiverLookup = useMemo(() => {
    const clean = receiverUidInput.trim()
    if (!clean) return { status: 'idle' as const }
    if (!/^[1-9]\d{9}$/.test(clean)) {
      return { status: 'err' as const, msg: 'Enter 10 numeric digits (first digit 1-9, or leave blank)' }
    }
    if (receiverLookupRaw && receiverLookupRaw.uid === clean) {
      return receiverLookupRaw
    }
    return { status: 'idle' as const }
  }, [receiverUidInput, receiverLookupRaw])
  // Left Panel: Cargo Input state
  const [mode, setMode] = useState<InputMode>('ai')
  const [nlText, setNlText] = useState('')
  const [isParsing, setIsParsing] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [parseWarnings, setParseWarnings] = useState<string[]>([])
  const [missingInfoPrompt, setMissingInfoPrompt] = useState<string[]>([])
  const [followUpQuestions, setFollowUpQuestions] = useState<string[]>([])
  const [lastParserBadge, setLastParserBadge] = useState<string | null>(null)

  const [dragActive, setDragActive] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [isParsingFile, setIsParsingFile] = useState(false)

  // Manual form
  const [mDesc, setMDesc] = useState('')
  const [mQty, setMQty] = useState('2')
  const [mL, setML] = useState('60')
  const [mW, setMW] = useState('45')
  const [mH, setMH] = useState('40')
  const [mWeight, setMWeight] = useState('22')
  const [mStop, setMStop] = useState<StopNumber>(1)
  const [mFragile, setMFragile] = useState(false)
  const [mUpright, setMUpright] = useState(true)
  const [mStackable, setMStackable] = useState(true)

  const [isSavingDraft, setIsSavingDraft] = useState(false)
  const [isFinalizing, setIsFinalizing] = useState(false)
  const [minContainers, setMinContainers] = useState<number>(
    Math.max(1, initialContainerCount || 1),
  )
  const [selectedContainerIdx, setSelectedContainerIdx] = useState<number>(1)
  const [customPanelOpen, setCustomPanelOpen] = useState<boolean>(
    activeVehicle.id === 'custom',
  )
  const [customName, setCustomName] = useState<string>(
    activeVehicle.id === 'custom' ? activeVehicle.name : 'Custom Container',
  )
  const [customLength, setCustomLength] = useState<string>(
    activeVehicle.id === 'custom' ? String(activeVehicle.lengthCm) : '300',
  )
  const [customWidth, setCustomWidth] = useState<string>(
    activeVehicle.id === 'custom' ? String(activeVehicle.widthCm) : '180',
  )
  const [customHeight, setCustomHeight] = useState<string>(
    activeVehicle.id === 'custom' ? String(activeVehicle.heightCm) : '180',
  )
  const [customPayload, setCustomPayload] = useState<string>(
    activeVehicle.id === 'custom' ? String(activeVehicle.maxPayloadKg) : '1500',
  )
  const [customError, setCustomError] = useState<string | null>(null)

  // Right Panel: Optimization state from backend pure-Python optimizer
  const [optimizeResult, setOptimizeResult] = useState<ApiOptimizeResponse | null>(null)
  const [isOptimizing, setIsOptimizing] = useState(false)
  const [isRecommending, setIsRecommending] = useState(false)
  const [recommendations, setRecommendations] = useState<ApiVehicleRecommendation[] | null>(null)
  const [unplacedOpen, setUnplacedOpen] = useState(true)

  const dynamicStops = useMemo(
    () => buildDynamicStopZones(localTotalStops, localStopsConfig, packages),
    [localTotalStops, localStopsConfig, packages],
  )

  const incompleteDraftRows = useMemo(
    () => draftRows.filter((r) => rowMissingCount(r) > 0),
    [draftRows],
  )
  const validDraftRows = useMemo(
    () => draftRows.filter((r) => rowMissingCount(r) === 0),
    [draftRows],
  )
  const missingFieldCount = useMemo(
    () => draftRows.reduce((sum, r) => sum + rowMissingCount(r), 0),
    [draftRows],
  )
  const validDraftPkgCount = useMemo(
    () => validDraftRows.reduce((sum, r) => sum + r.qty, 0),
    [validDraftRows],
  )

  const handleStopCountChange = (nextRaw: number) => {
    const count = Math.max(1, Math.min(20, Number.isFinite(nextRaw) ? nextRaw : 1))
    setLocalTotalStops(count)
    setLocalStopsConfig((prev) =>
      Array.from({ length: count }, (_, idx) => {
        const stopNum = idx + 1
        const existing = prev.find((s) => s.stopNumber === stopNum)
        return existing || { stopNumber: stopNum, city: `Stop ${stopNum}`, receiverUid: null }
      }),
    )
    if (mStop > count) setMStop(count)
  }

  const updateLocalStopField = (
    stopNum: number,
    field: 'city' | 'receiverUid',
    value: string,
  ) => {
    setLocalStopsConfig((prev) =>
      prev.map((s) =>
        s.stopNumber === stopNum
          ? {
              ...s,
              [field]:
                field === 'receiverUid'
                  ? value.replace(/\D/g, '').slice(0, 10) || null
                  : value,
            }
          : s,
      ),
    )
  }

  const liveCombinedPackages = useMemo(() => {
    const stopLookup = new Map(dynamicStops.map((r) => [r.stopNumber, r]))
    const stopCfgLookup = new Map(localStopsConfig.map((s) => [s.stopNumber, s]))
    const senderOrg =
      senderLookup.status === 'ok' && senderLookup.user
        ? senderLookup.user.organization
        : authUser?.organization || 'Shipper'
    const receiverOrg =
      receiverLookup.status === 'ok' && receiverLookup.user
        ? receiverLookup.user.organization
        : undefined
    const draftExpanded: CargoPackage[] = []
    let counter = 1
    for (const row of validDraftRows) {
      const zone = stopLookup.get(row.stopNumber) || dynamicStops[0]
      const stopCfg = stopCfgLookup.get(row.stopNumber)
      const sId = row.assignedSenderUid || row.senderId || authUser?.uid || 'DRAFT'
      for (let q = 0; q < row.qty; q++) {
        draftExpanded.push({
          id: `DRAFT-${counter++}`,
          qrToken: null,
          senderId: sId,
          senderName: senderOrg,
          receiverId: row.assignedReceiverUid || stopCfg?.receiverUid || zone?.id || `STOP-${row.stopNumber}`,
          receiverName: receiverOrg || zone?.name || `Stop ${row.stopNumber}`,
          assignedSenderUid: row.assignedSenderUid || null,
          assignedReceiverUid: row.assignedReceiverUid || stopCfg?.receiverUid || null,
          stopNumber: row.stopNumber,
          description: row.description,
          lengthCm: row.lengthCm,
          widthCm: row.widthCm,
          heightCm: row.heightCm,
          weightKg: row.weightKg,
          fragile: row.fragile,
          keepUpright: row.keepUpright,
          stackable: row.stackable,
          status: 'expected',
          loadStep: packages.length + draftExpanded.length + 1,
          coordinates: { x: 0, y: 0, z: 0 },
        })
      }
    }
    return [...packages, ...draftExpanded]
  }, [packages, validDraftRows, senderLookup, receiverLookup, authUser, dynamicStops, localStopsConfig])

  // Immediate fallback computation while backend /optimize resolves
  const fallbackPlan = useMemo(
    () => computeLoadPlan(liveCombinedPackages, activeVehicle),
    [liveCombinedPackages, activeVehicle],
  )

  const getCurrentCustomSpec = (): CustomVehicleSpec | null => {
    if (activeVehicle.id !== 'custom') return null
    return {
      name: activeVehicle.name,
      lengthCm: activeVehicle.lengthCm,
      widthCm: activeVehicle.widthCm,
      heightCm: activeVehicle.heightCm,
      maxPayloadKg: activeVehicle.maxPayloadKg,
    }
  }

  // Call POST /api/shipments/{id}/optimize whenever vehicle, shipment, or draft packages change (when unlocked or drafts present)
  useEffect(() => {
    if (
      !backendHealth.connected ||
      liveCombinedPackages.length === 0 ||
      (alignmentLocked && validDraftPkgCount === 0)
    ) {
      return
    }

    let cancelled = false
    const timer = window.setTimeout(async () => {
      setIsOptimizing(true)
      try {
        const overridePayload =
          validDraftPkgCount > 0
            ? liveCombinedPackages.map((p) => ({
                id: p.id,
                description: p.description,
                stop_number: p.stopNumber,
                length_cm: p.lengthCm,
                width_cm: p.widthCm,
                height_cm: p.heightCm,
                weight_kg: p.weightKg,
                fragile: p.fragile,
                keep_upright: p.keepUpright,
                stackable: p.stackable,
                sender_id: p.senderId,
                sender_name: p.senderName,
                receiver_id: p.receiverId,
                receiver_name: p.receiverName,
              }))
            : undefined

        const customSpec =
          activeVehicle.id === 'custom'
            ? {
                name: activeVehicle.name,
                lengthCm: activeVehicle.lengthCm,
                widthCm: activeVehicle.widthCm,
                heightCm: activeVehicle.heightCm,
                maxPayloadKg: activeVehicle.maxPayloadKg,
              }
            : null

        const res = await optimizeShipmentApi(
          shipmentId,
          activeVehicle.id,
          overridePayload,
          minContainers,
          customSpec,
        )
        if (!cancelled) {
          setOptimizeResult(res)
        }
      } catch {
        // Keep existing view if transient error
      } finally {
        if (!cancelled) setIsOptimizing(false)
      }
    }, 120)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    backendHealth.connected,
    shipmentId,
    activeVehicle.id,
    activeVehicle.name,
    activeVehicle.lengthCm,
    activeVehicle.widthCm,
    activeVehicle.heightCm,
    activeVehicle.maxPayloadKg,
    alignmentLocked,
    validDraftPkgCount,
    liveCombinedPackages,
    minContainers,
  ])

  const handleVehicleChange = async (
    nextVehicleId: VehicleId,
    customSpecOverride?: CustomVehicleSpec | null,
  ) => {
    const resolvedCustom =
      nextVehicleId === 'custom'
        ? customSpecOverride ??
          getCurrentCustomSpec() ?? {
            name: customName.trim() || 'Custom Container',
            lengthCm: Math.max(10, Number(customLength) || 300),
            widthCm: Math.max(10, Number(customWidth) || 180),
            heightCm: Math.max(10, Number(customHeight) || 180),
            maxPayloadKg: Math.max(1, Number(customPayload) || 1500),
          }
        : null
    if (nextVehicleId === 'custom') {
      setCustomPanelOpen(true)
    } else {
      setCustomPanelOpen(false)
    }
    onSelectVehicle(nextVehicleId, resolvedCustom)
    if (!backendHealth.connected || liveCombinedPackages.length === 0) return
    setIsOptimizing(true)
    try {
      const overridePayload =
        validDraftPkgCount > 0
          ? liveCombinedPackages.map((p) => ({
              id: p.id,
              description: p.description,
              stop_number: p.stopNumber,
              length_cm: p.lengthCm,
              width_cm: p.widthCm,
              height_cm: p.heightCm,
              weight_kg: p.weightKg,
              fragile: p.fragile,
              keep_upright: p.keepUpright,
              stackable: p.stackable,
              sender_id: p.senderId,
              sender_name: p.senderName,
              receiver_id: p.receiverId,
              receiver_name: p.receiverName,
            }))
          : undefined
      const res = await optimizeShipmentApi(
        shipmentId,
        nextVehicleId,
        overridePayload,
        minContainers,
        resolvedCustom,
      )
      setOptimizeResult(res)
    } catch {
      // handled cleanly
    } finally {
      setIsOptimizing(false)
    }
  }

  const handleApplyCustomSize = (e: React.FormEvent) => {
    e.preventDefault()
    const l = Number(customLength)
    const w = Number(customWidth)
    const h = Number(customHeight)
    const wt = Number(customPayload)
    if (!Number.isFinite(l) || l <= 0 || !Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0 || !Number.isFinite(wt) || wt <= 0) {
      setCustomError('Enter valid positive values for Length, Width, Height, and Max Payload.')
      return
    }
    setCustomError(null)
    const spec: CustomVehicleSpec = {
      name: customName.trim() || 'Custom Container',
      lengthCm: l,
      widthCm: w,
      heightCm: h,
      maxPayloadKg: wt,
    }
    void handleVehicleChange('custom', spec)
  }

  const handleRecommendVehicle = async () => {
    if (!backendHealth.connected || liveCombinedPackages.length === 0) return
    setIsRecommending(true)
    try {
      const overridePayload =
        validDraftPkgCount > 0
          ? liveCombinedPackages.map((p) => ({
              id: p.id,
              description: p.description,
              stop_number: p.stopNumber,
              length_cm: p.lengthCm,
              width_cm: p.widthCm,
              height_cm: p.heightCm,
              weight_kg: p.weightKg,
              fragile: p.fragile,
              keep_upright: p.keepUpright,
              stackable: p.stackable,
              sender_id: p.senderId,
              sender_name: p.senderName,
              receiver_id: p.receiverId,
              receiver_name: p.receiverName,
            }))
          : undefined
      const recs = await recommendVehicleApi(shipmentId, overridePayload)
      setRecommendations(recs)
      const best = recs.find((r) => r.recommended) || recs[recs.length - 1]
      if (best && !(alignmentLocked && validDraftPkgCount === 0)) {
        await handleVehicleChange(best.vehicle_id)
      }
    } catch {
      // handled cleanly
    } finally {
      setIsRecommending(false)
    }
  }

  // Unified viewer boxes + metrics (preferring live backend optimizer result, or locked DB coordinates, or instant fallback)
  const shouldUseOptimizeResult =
    backendHealth.connected &&
    liveCombinedPackages.length > 0 &&
    !(alignmentLocked && validDraftPkgCount === 0) &&
    optimizeResult !== null &&
    optimizeResult.vehicle_id === activeVehicle.id

  const {
    viewerBoxes,
    volumePct,
    totalWeightKg,
    cg,
    frontAxlePct,
    rearAxlePct,
    unplacedList,
    metricWarnings,
    finalizePlacement,
    containerTabs,
    activeContainerNumber,
  } = useMemo(() => {
    const mapBoxToViewer = (b: {
      id: string
      description: string
      stop_number: number
      sender_id: string
      sender_name: string
      weight_kg: number
      fragile: boolean
      keep_upright: boolean
      stackable: boolean
      pos_x: number
      pos_y: number
      pos_z: number
      rot_w: number
      rot_h: number
      rot_l: number
      load_step: number
    }): ViewerPlacedBox => ({
      id: b.id,
      description: b.description,
      stopNumber: b.stop_number,
      senderId: b.sender_id,
      senderName: b.sender_name,
      weightKg: b.weight_kg,
      fragile: b.fragile,
      keepUpright: b.keep_upright,
      stackable: b.stackable,
      posX: b.pos_x,
      posY: b.pos_y,
      posZ: b.pos_z,
      rotW: b.rot_w,
      rotH: b.rot_h,
      rotL: b.rot_l,
      loadStep: b.load_step,
    })

    if (shouldUseOptimizeResult && optimizeResult) {
      const plans =
        optimizeResult.containers && optimizeResult.containers.length > 0
          ? optimizeResult.containers
          : [
              {
                container_index: 1,
                vehicle_id: optimizeResult.vehicle_id,
                vehicle_name: activeVehicle.name,
                placed: optimizeResult.placed,
                unplaced: optimizeResult.unplaced,
                metrics: optimizeResult.metrics,
              },
            ]
      const activePlan =
        plans.find((c) => c.container_index === selectedContainerIdx) || plans[0]
      const vBoxes: ViewerPlacedBox[] = activePlan.placed.map(mapBoxToViewer)
      const pkgById = new Map(liveCombinedPackages.map((p) => [p.id, p]))
      const finPlacement: PlacementResult = {
        containerCount: plans.length,
        placed: optimizeResult.placed
          .map((b) => {
            const orig = pkgById.get(b.id)
            if (!orig) return null
            return {
              ...orig,
              containerIndex: b.container_index ?? 1,
              lengthCm: b.rot_l,
              widthCm: b.rot_w,
              heightCm: b.rot_h,
              loadStep: b.load_step,
              placedCoords: { x: b.pos_x, y: b.pos_y, z: b.pos_z },
            }
          })
          .filter((x): x is NonNullable<typeof x> => x !== null),
        unplaced: optimizeResult.unplaced
          .map((u) => {
            const orig = pkgById.get(u.id)
            return orig ? { pkg: orig, reason: u.reason } : null
          })
          .filter((x): x is NonNullable<typeof x> => x !== null),
        volumeUsedCm3: 0,
        volumeUtilizationPct: optimizeResult.metrics.volume_utilization_pct,
        totalWeightKg: optimizeResult.metrics.total_weight_kg,
        payloadUtilizationPct:
          activeVehicle.maxPayloadKg > 0
            ? (optimizeResult.metrics.total_weight_kg / activeVehicle.maxPayloadKg) * 100
            : 0,
        centerOfGravity: {
          x: activePlan.metrics.cg_x,
          y: activePlan.metrics.cg_y,
          z: activePlan.metrics.cg_z,
        },
        frontAxlePct: activePlan.metrics.front_axle_pct,
        rearAxlePct: activePlan.metrics.rear_axle_pct,
        cgStatus:
          optimizeResult.metrics.warnings.length > 0 ? 'Rear Heavy' : 'Balanced CG',
      }
      return {
        viewerBoxes: vBoxes,
        volumePct: activePlan.metrics.volume_utilization_pct,
        totalWeightKg: activePlan.metrics.total_weight_kg,
        cg: {
          x: activePlan.metrics.cg_x,
          y: activePlan.metrics.cg_y,
          z: activePlan.metrics.cg_z,
        },
        frontAxlePct: activePlan.metrics.front_axle_pct,
        rearAxlePct: activePlan.metrics.rear_axle_pct,
        unplacedList: optimizeResult.unplaced,
        metricWarnings: optimizeResult.metrics.warnings,
        finalizePlacement: finPlacement,
        containerTabs: plans.map((c) => ({
          index: c.container_index,
          count: c.placed.length,
          volPct: c.metrics.volume_utilization_pct,
        })),
        activeContainerNumber: activePlan.container_index,
      }
    }

    // Locked persisted alignment from SQLite/Turso
    if (alignmentLocked && validDraftPkgCount === 0 && packages.length > 0) {
      const persistedPlaced = packages
        .filter((p) => p.isPlaced !== false)
        .sort((a, b) => a.loadStep - b.loadStep)
      const persistedUnplaced = packages
        .filter((p) => p.isPlaced === false)
        .map((p) => ({
          id: p.id,
          description: p.description,
          reason: 'Unplaced in locked alignment',
        }))
      const maxLockedContainer = Math.max(
        1,
        initialContainerCount || 1,
        ...persistedPlaced.map((p) => p.containerIndex || 1),
      )
      const clampedIdx = Math.min(selectedContainerIdx, maxLockedContainer)
      const vehicleVol =
        activeVehicle.lengthCm * activeVehicle.widthCm * activeVehicle.heightCm
      const tabs = Array.from({ length: maxLockedContainer }, (_, i) => {
        const idx = i + 1
        const cPkgs = persistedPlaced.filter((p) => (p.containerIndex || 1) === idx)
        const cVol = cPkgs.reduce(
          (s, p) =>
            s +
            (p.rotatedDims?.w ?? p.widthCm) *
              (p.rotatedDims?.h ?? p.heightCm) *
              (p.rotatedDims?.l ?? p.lengthCm),
          0,
        )
        return {
          index: idx,
          count: cPkgs.length,
          volPct: vehicleVol > 0 ? Math.round((cVol / vehicleVol) * 1000) / 10 : 0,
        }
      })

      const activeLockedPkgs = persistedPlaced.filter(
        (p) => (p.containerIndex || 1) === clampedIdx,
      )
      const vBoxes: ViewerPlacedBox[] = activeLockedPkgs.map((p, idx) => ({
        id: p.id,
        description: p.description,
        stopNumber: p.stopNumber,
        senderId: p.senderId,
        senderName: p.senderName,
        weightKg: p.weightKg,
        fragile: p.fragile,
        keepUpright: p.keepUpright,
        stackable: p.stackable,
        posX: p.coordinates.x,
        posY: p.coordinates.y,
        posZ: p.coordinates.z,
        rotW: p.rotatedDims?.w ?? p.widthCm,
        rotH: p.rotatedDims?.h ?? p.heightCm,
        rotL: p.rotatedDims?.l ?? p.lengthCm,
        loadStep: p.loadStep > 0 ? p.loadStep : idx + 1,
      }))

      const placedVol = vBoxes.reduce((s, b) => s + b.rotW * b.rotH * b.rotL, 0)
      const lockedVolPct = vehicleVol > 0 ? (placedVol / vehicleVol) * 100 : 0
      const lockedWt = vBoxes.reduce((s, b) => s + b.weightKg, 0)
      const lockedCg =
        lockedWt > 0
          ? {
              x:
                Math.round(
                  (vBoxes.reduce((s, b) => s + b.weightKg * (b.posX + b.rotW / 2), 0) /
                    lockedWt) *
                    10,
                ) / 10,
              y:
                Math.round(
                  (vBoxes.reduce((s, b) => s + b.weightKg * (b.posY + b.rotH / 2), 0) /
                    lockedWt) *
                    10,
                ) / 10,
              z:
                Math.round(
                  (vBoxes.reduce((s, b) => s + b.weightKg * (b.posZ + b.rotL / 2), 0) /
                    lockedWt) *
                    10,
                ) / 10,
            }
          : {
              x: Math.round(activeVehicle.widthCm / 2),
              y: Math.round(activeVehicle.heightCm / 3),
              z: Math.round(activeVehicle.lengthCm / 2),
            }
      const rearPct =
        activeVehicle.lengthCm > 0
          ? Math.min(100, Math.max(0, (lockedCg.z / activeVehicle.lengthCm) * 100))
          : 50

      return {
        viewerBoxes: vBoxes,
        volumePct: Math.round(lockedVolPct * 10) / 10,
        totalWeightKg: Math.round(lockedWt * 100) / 100,
        cg: lockedCg,
        frontAxlePct: Math.round((100 - rearPct) * 10) / 10,
        rearAxlePct: Math.round(rearPct * 10) / 10,
        unplacedList: persistedUnplaced,
        metricWarnings: [] as string[],
        finalizePlacement: fallbackPlan,
        containerTabs: tabs,
        activeContainerNumber: clampedIdx,
      }
    }

    const emptyTabs = Array.from({ length: Math.max(1, minContainers) }, (_, i) => ({
      index: i + 1,
      count: i === 0 ? fallbackPlan.placed.length : 0,
      volPct: i === 0 ? fallbackPlan.volumeUtilizationPct : 0,
    }))
    const clampedFallbackIdx = Math.min(selectedContainerIdx, emptyTabs.length)
    return {
      viewerBoxes:
        clampedFallbackIdx === 1
          ? fallbackPlan.placed.map((p, idx) => ({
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
            }))
          : [],
      volumePct: clampedFallbackIdx === 1 ? fallbackPlan.volumeUtilizationPct : 0,
      totalWeightKg: clampedFallbackIdx === 1 ? fallbackPlan.totalWeightKg : 0,
      cg: fallbackPlan.centerOfGravity,
      frontAxlePct: fallbackPlan.frontAxlePct,
      rearAxlePct: fallbackPlan.rearAxlePct,
      unplacedList: fallbackPlan.unplaced.map((u) => ({
        id: u.pkg.id,
        description: u.pkg.description,
        reason: u.reason,
      })),
      metricWarnings: [] as string[],
      finalizePlacement: { ...fallbackPlan, containerCount: emptyTabs.length },
      containerTabs: emptyTabs,
      activeContainerNumber: clampedFallbackIdx,
    }
  }, [
    shouldUseOptimizeResult,
    optimizeResult,
    alignmentLocked,
    validDraftPkgCount,
    packages,
    fallbackPlan,
    activeVehicle,
    liveCombinedPackages,
    selectedContainerIdx,
    minContainers,
    initialContainerCount,
  ])

  // Input Handlers
  const applyParseResult = (
    res: Awaited<ReturnType<typeof parseCargoText>>,
    source: 'ai' | 'upload',
  ) => {
    const mapped = mapExtractedToDraftRows(res, source).map((r) => ({
      ...r,
      assignedSenderUid:
        senderLookup.status === 'ok' ? senderUidInput.trim() : r.assignedSenderUid,
      assignedReceiverUid:
        receiverLookup.status === 'ok' ? receiverUidInput.trim() : r.assignedReceiverUid,
    }))
    onUpdateDraftRows((prev) => [...prev, ...mapped])
    setLastParserBadge(mapped[0]?.parserSource || res.parser_used)
    setParseWarnings(res.warnings || [])
    setMissingInfoPrompt(res.missing_info || [])
    setFollowUpQuestions(res.follow_up_questions || [])

    const maxParsedStop = Math.max(
      res.detected_total_stops || 0,
      ...mapped.map((m) => m.stopNumber || 0),
    )
    if (maxParsedStop > localTotalStops) {
      handleStopCountChange(maxParsedStop)
    }
  }

  const handleExtractGemini = async () => {
    if (!nlText.trim()) return
    setIsParsing(true)
    setAiError(null)
    setParseWarnings([])

    try {
      const res = await parseCargoText(nlText)
      applyParseResult(res, 'ai')
    } catch (err) {
      if (err instanceof ApiError) {
        setAiError(err.message)
      } else {
        setAiError(
          `Unable to reach FastAPI backend at ${API_BASE_URL}. Ensure the backend service is running.`,
        )
      }
    } finally {
      setIsParsing(false)
    }
  }

  const handleParseSelectedFile = async () => {
    if (!selectedFile) return
    setIsParsingFile(true)
    setFileError(null)
    setParseWarnings([])

    try {
      const res = await parseCargoFile(selectedFile)
      applyParseResult(res, 'upload')
    } catch (err) {
      if (err instanceof ApiError) {
        setFileError(err.message)
      } else {
        setFileError(
          `Unable to reach FastAPI backend at ${API_BASE_URL}. Ensure the backend service is running.`,
        )
      }
    } finally {
      setIsParsingFile(false)
    }
  }

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault()
    if (!mDesc.trim()) return
    const valid10 = /^[1-9]\d{9}$/
    const resolvedSenderUid = valid10.test(senderUidInput.trim())
      ? senderUidInput.trim()
      : undefined
    const resolvedReceiverUid = valid10.test(receiverUidInput.trim())
      ? receiverUidInput.trim()
      : undefined
    const row: CargoDraftRow = {
      tempId: `MAN-${Date.now()}`,
      description: mDesc.trim(),
      qty: Math.max(1, Number(mQty) || 1),
      lengthCm: Math.max(0, Number(mL) || 0),
      widthCm: Math.max(0, Number(mW) || 0),
      heightCm: Math.max(0, Number(mH) || 0),
      weightKg: Math.max(0, Number(mWeight) || 0),
      stopNumber: mStop,
      senderId: resolvedSenderUid || authUser?.uid || 'USER',
      assignedSenderUid: resolvedSenderUid,
      assignedReceiverUid: resolvedReceiverUid,
      fragile: mFragile,
      keepUpright: mUpright,
      stackable: mStackable,
      source: 'manual',
      parserSource: 'Manual',
      missingFields: [],
    }
    onUpdateDraftRows((prev) => [...prev, row])
    setLastParserBadge('Manual')
    setMDesc('')
  }

  const updateRowField = <K extends keyof CargoDraftRow>(
    tempId: string,
    field: K,
    value: CargoDraftRow[K],
  ) => {
    const fieldToMissingKey: Partial<Record<keyof CargoDraftRow, string>> = {
      description: 'description',
      qty: 'quantity',
      lengthCm: 'length_cm',
      widthCm: 'width_cm',
      heightCm: 'height_cm',
      weightKg: 'weight_kg',
      stopNumber: 'stop_number',
    }
    const mKey = fieldToMissingKey[field]
    onUpdateDraftRows((prev) =>
      prev.map((row) => {
        if (row.tempId !== tempId) return row
        const updated = { ...row, [field]: value }
        if (mKey && row.missingFields?.length) {
          const isFixed =
            typeof value === 'string'
              ? value.trim().length > 0
              : typeof value === 'number'
                ? value > 0
                : true
          updated.missingFields = isFixed
            ? row.missingFields.filter((f) => f !== mKey)
            : Array.from(new Set([...row.missingFields, mKey]))
        }
        return updated
      }),
    )
  }

  const deleteRow = (tempId: string) => {
    onUpdateDraftRows((prev) => prev.filter((r) => r.tempId !== tempId))
  }

  const isDraftMode = !alignmentLocked || validDraftPkgCount > 0
  const payloadPct =
    activeVehicle.maxPayloadKg > 0
      ? Math.min(100, (totalWeightKg / activeVehicle.maxPayloadKg) * 100)
      : 0

  if (!hasShipment) {
    return (
      <div className="mx-auto max-w-[1440px] p-5 lg:p-6">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-10 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
            <Truck className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#0F172A]">
            No shipment selected for Load Studio
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#64748B]">
            Create a shipment first so Gemini AI cargo extraction, file imports, 3D container alignment, and UID-bound QR locks are stored against a real shipment record.
          </p>
          <button
            type="button"
            onClick={onOpenNewShipment}
            className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            <span>New Shipment</span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col lg:h-[calc(100vh-56px)] lg:flex-row lg:overflow-hidden">
      {/* LEFT PANEL (~45%, scrollable): 3-Tab Input + Draft Cargo Review Table */}
      <section
        aria-label="Cargo Input and Draft Table"
        className="w-full shrink-0 space-y-5 overflow-y-auto border-b border-[#E2E8F0] bg-[#F8FAFC] p-5 lg:h-full lg:w-[45%] lg:border-r lg:border-b-0"
      >
        {/* 3 Prominent Input Tabs */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Cargo Input Workspace
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Add or edit cargo below to immediately re-optimize the 3D container on the right.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Cargo input method"
              className="flex flex-wrap items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5"
            >
              {(
                [
                  { id: 'ai', label: 'Paste Text / AI Prompt', icon: Sparkles },
                  { id: 'upload', label: 'Upload Excel / CSV / PDF', icon: FileSpreadsheet },
                  { id: 'manual', label: 'Manual Entry', icon: Plus },
                ] as const
              ).map((t) => {
                const Icon = t.icon
                const active = mode === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setMode(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                        : 'border border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{t.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Tab 1: AI Prompt */}
          {mode === 'ai' && (
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="studio-ai-textarea" className="sr-only">
                  Natural-language cargo notes
                </label>
                <textarea
                  id="studio-ai-textarea"
                  rows={5}
                  value={nlText}
                  onChange={(e) => setNlText(e.target.value)}
                  placeholder="Paste cargo dispatch notes, dimensions (cm/mm/in), weights (kg/lbs), stop # or destination cities, and handling flags..."
                  className="min-h-[140px] w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3 font-sans text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#64748B]">
                  {backendHealth.connected && backendHealth.geminiConfigured
                    ? 'Gemini structured extraction ready'
                    : 'Requires live FastAPI + GEMINI_API_KEY'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleExtractGemini()}
                  disabled={isParsing || !nlText.trim()}
                  className="inline-flex items-center gap-2 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {isParsing ? 'Extracting with Gemini AI...' : 'Extract with Gemini AI'}
                </button>
              </div>

              {aiError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1 break-words">
                    <span className="font-semibold">Gemini Extraction Failed: </span>
                    <span>{aiError}</span>
                  </div>
                </div>
              )}

              {isParsing && (
                <div
                  aria-live="polite"
                  className="space-y-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                >
                  <div className="h-3 w-1/3 animate-pulse rounded bg-[#E2E8F0]" />
                  <div className="h-7 w-full animate-pulse rounded bg-[#E2E8F0]" />
                </div>
              )}
            </div>
          )}

          {/* Tab 2: File Upload */}
          {mode === 'upload' && (
            <div className="mt-4 space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragActive(false)
                  const file = e.dataTransfer.files?.[0]
                  if (file) {
                    setSelectedFile(file)
                    setFileError(null)
                  }
                }}
                className={`flex min-h-[150px] flex-col items-center justify-center rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
                  dragActive
                    ? 'border-[#2563EB] bg-[#EFF6FF]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC]'
                }`}
              >
                <Upload className="h-6 w-6 text-[#64748B]" strokeWidth={1.75} />
                <p className="mt-2 text-xs font-semibold text-[#0F172A]">
                  Drag & drop .pdf, .xlsx, .xls, or .csv manifest
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <label className="cursor-pointer rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]">
                    Choose Excel / CSV / PDF
                    <input
                      type="file"
                      accept=".pdf,.xlsx,.xls,.csv"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) {
                          setSelectedFile(f)
                          setFileError(null)
                        }
                        e.target.value = ''
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleParseSelectedFile()}
                    disabled={!selectedFile || isParsingFile}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-45"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {isParsingFile ? 'Parsing File...' : 'Parse File'}
                  </button>
                </div>

                {selectedFile && (
                  <div className="mt-3 inline-flex items-center gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs text-[#1D4ED8]">
                    <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span className="font-mono font-semibold">{selectedFile.name}</span>
                    <span className="font-mono text-[11px] tabular-nums">
                      ({(selectedFile.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                )}
              </div>

              {fileError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span className="break-words">{fileError}</span>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Manual Input */}
          {mode === 'manual' && (
            <form onSubmit={handleManualAdd} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="col-span-2">
                  <label
                    htmlFor="st-man-desc"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Description *
                  </label>
                  <input
                    id="st-man-desc"
                    type="text"
                    required
                    placeholder="e.g. Hydraulic Pump Crate"
                    value={mDesc}
                    onChange={(e) => setMDesc(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-qty"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Quantity *
                  </label>
                  <input
                    id="st-man-qty"
                    type="number"
                    min={1}
                    required
                    value={mQty}
                    onChange={(e) => setMQty(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-wt"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Weight (kg) *
                  </label>
                  <input
                    id="st-man-wt"
                    type="number"
                    min={1}
                    required
                    value={mWeight}
                    onChange={(e) => setMWeight(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-l"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Length (cm) *
                  </label>
                  <input
                    id="st-man-l"
                    type="number"
                    min={1}
                    required
                    value={mL}
                    onChange={(e) => setML(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-w"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Width (cm) *
                  </label>
                  <input
                    id="st-man-w"
                    type="number"
                    min={1}
                    required
                    value={mW}
                    onChange={(e) => setMW(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-h"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Height (cm) *
                  </label>
                  <input
                    id="st-man-h"
                    type="number"
                    min={1}
                    required
                    value={mH}
                    onChange={(e) => setMH(e.target.value)}
                    className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="st-man-stop"
                    className="mb-1 block text-[11px] font-medium text-[#475569]"
                  >
                    Stop
                  </label>
                  <select
                    id="st-man-stop"
                    value={mStop}
                    onChange={(e) => setMStop(Number(e.target.value) as StopNumber)}
                    className="w-full rounded-md border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs text-[#0F172A]"
                  >
                    {dynamicStops.map((z) => (
                      <option key={z.stopNumber} value={z.stopNumber}>
                        {z.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1 text-xs text-[#475569]">
                    <input
                      type="checkbox"
                      checked={mFragile}
                      onChange={(e) => setMFragile(e.target.checked)}
                      className="accent-[#0F172A]"
                    />
                    Fragile
                  </label>
                  <label className="inline-flex items-center gap-1 text-xs text-[#475569]">
                    <input
                      type="checkbox"
                      checked={mUpright}
                      onChange={(e) => setMUpright(e.target.checked)}
                      className="accent-[#0F172A]"
                    />
                    Upright
                  </label>
                  <label className="inline-flex items-center gap-1 text-xs text-[#475569]">
                    <input
                      type="checkbox"
                      checked={mStackable}
                      onChange={(e) => setMStackable(e.target.checked)}
                      className="accent-[#0F172A]"
                    />
                    Stackable
                  </label>
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Add Row to Draft
                </button>
              </div>
            </form>
          )}

          {parseWarnings.length > 0 && (
            <div className="mt-3 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#B45309]">
              {parseWarnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}
        </div>

        {/* 10-Digit Sender & Receiver UID Allotment */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
            <div>
              <h2 className="text-xs font-semibold text-[#0F172A]">
                Allot Sender & Receiver by 10-Digit UID
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Embedded in HMAC QR payload. Strictly enforces Depart & Receive scan authorization.
              </p>
            </div>
            {draftRows.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onUpdateDraftRows((prev) =>
                    prev.map((r) => ({
                      ...r,
                      assignedSenderUid:
                        /^[1-9]\d{9}$/.test(senderUidInput.trim())
                          ? senderUidInput.trim()
                          : r.assignedSenderUid,
                      assignedReceiverUid:
                        /^[1-9]\d{9}$/.test(receiverUidInput.trim())
                          ? receiverUidInput.trim()
                          : r.assignedReceiverUid,
                    })),
                  )
                }
                className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Apply UIDs to Drafts
              </button>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="studio-sender-uid"
                  className="block text-[11px] font-medium text-[#475569]"
                >
                  Assign Sender UID (Depart Scan)
                </label>
                {authUser?.uid && (
                  <button
                    type="button"
                    onClick={() => setSenderUidInput(authUser.uid)}
                    className="font-mono text-[10px] font-semibold text-[#2563EB] hover:underline"
                  >
                    Use my UID
                  </button>
                )}
              </div>
              <input
                id="studio-sender-uid"
                type="text"
                maxLength={10}
                placeholder="10-digit numeric UID"
                value={senderUidInput}
                onChange={(e) =>
                  setSenderUidInput(e.target.value.replace(/\D/g, '').slice(0, 10))
                }
                className="w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums focus:bg-white"
              />
              {senderLookup.status === 'ok' && senderLookup.user && (
                <div className="mt-1 inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                  <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={2} />
                  <span className="truncate">
                    {senderLookup.user.name} · {senderLookup.user.organization}
                  </span>
                </div>
              )}
              {senderLookup.status === 'err' && (
                <div className="mt-1 text-[10px] font-medium text-[#B91C1C]">
                  {senderLookup.msg}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="studio-receiver-uid"
                  className="block text-[11px] font-medium text-[#475569]"
                >
                  Receiver UID (Optional)
                </label>
                {authUser?.uid && (
                  <button
                    type="button"
                    onClick={() => setReceiverUidInput(authUser.uid)}
                    className="font-mono text-[10px] font-semibold text-[#2563EB] hover:underline"
                  >
                    Use my UID
                  </button>
                )}
              </div>
              <input
                id="studio-receiver-uid"
                type="text"
                maxLength={10}
                placeholder="Receiver UID (Optional)"
                value={receiverUidInput}
                onChange={(e) =>
                  setReceiverUidInput(e.target.value.replace(/\D/g, '').slice(0, 10))
                }
                className="w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums focus:bg-white"
              />
              {receiverLookup.status === 'ok' && receiverLookup.user && (
                <div className="mt-1 inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                  <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={2} />
                  <span className="truncate">
                    {receiverLookup.user.name} · {receiverLookup.user.organization}
                  </span>
                </div>
              )}
              {receiverLookup.status === 'err' && (
                <div
                  className={`mt-1 text-[10px] font-medium ${
                    /^[1-9]\d{9}$/.test(receiverUidInput.trim())
                      ? 'text-[#B45309]'
                      : 'text-[#B91C1C]'
                  }`}
                >
                  {/^[1-9]\d{9}$/.test(receiverUidInput.trim())
                    ? 'Unregistered 10-digit UID (allowed — prints as Unregistered UID)'
                    : receiverLookup.msg}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Dynamic 1..N Shipment Stops Setup */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
            <div>
              <h2 className="text-xs font-semibold text-[#0F172A]">
                Shipment Stops Configuration (1..N Stops)
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Set how many delivery stops this shipment has and assign optional destination cities / Receiver UIDs.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="studio-total-stops" className="text-[11px] font-medium text-[#475569]">
                How many stops?
              </label>
              <input
                id="studio-total-stops"
                type="number"
                min={1}
                max={20}
                value={localTotalStops}
                onChange={(e) => handleStopCountChange(Number(e.target.value))}
                className="w-14 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1 font-mono text-xs font-semibold text-[#0F172A] tabular-nums"
              />
              <button
                type="button"
                disabled={isSavingStops || !backendHealth.connected}
                onClick={() => {
                  setIsSavingStops(true)
                  setStopError(null)
                  void onUpdateStops(localTotalStops, localStopsConfig)
                    .catch((err) =>
                      setStopError(err instanceof ApiError ? err.message : 'Failed to save stops'),
                    )
                    .finally(() => setIsSavingStops(false))
                }}
                className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-45"
              >
                {isSavingStops ? 'Saving...' : 'Save Stops'}
              </button>
            </div>
          </div>

          {stopError && (
            <div className="mt-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#B91C1C]">
              {stopError}
            </div>
          )}

          <div className="mt-2.5 grid max-h-48 grid-cols-1 gap-2 overflow-y-auto pr-1">
            {localStopsConfig.map((stopCfg) => (
              <div
                key={stopCfg.stopNumber}
                className="flex flex-wrap items-center gap-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-1.5 sm:flex-nowrap"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: getStopColorHex(stopCfg.stopNumber) }}
                />
                <span className="shrink-0 font-mono text-[11px] font-semibold text-[#0F172A]">
                  #{stopCfg.stopNumber}
                </span>
                <input
                  type="text"
                  aria-label={`Stop ${stopCfg.stopNumber} city`}
                  placeholder="City"
                  value={stopCfg.city}
                  onChange={(e) =>
                    updateLocalStopField(stopCfg.stopNumber, 'city', e.target.value)
                  }
                  className="min-w-[110px] flex-1 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] text-[#0F172A]"
                />
                <input
                  type="text"
                  maxLength={10}
                  aria-label={`Stop ${stopCfg.stopNumber} receiver UID (optional)`}
                  placeholder="Receiver UID (Optional)"
                  value={stopCfg.receiverUid || ''}
                  onChange={(e) =>
                    updateLocalStopField(stopCfg.stopNumber, 'receiverUid', e.target.value)
                  }
                  className="w-44 shrink-0 rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-[11px] text-[#0F172A] tabular-nums"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Missing Details — Prompt User Instead of Guessing */}
        {(incompleteDraftRows.length > 0 ||
          followUpQuestions.length > 0 ||
          missingInfoPrompt.length > 0) && (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]"
                  strokeWidth={1.75}
                />
                <div>
                  <h2 className="text-xs font-semibold text-[#B45309]">
                    Missing Details — Please Fill Before Packing
                  </h2>
                  <p className="text-[11px] text-[#92400E]">
                    Gemini AI and file parsers do not guess missing numbers or stops. Fill the missing fields below or directly in the Draft Cargo Table.
                  </p>
                </div>
              </div>
              {incompleteDraftRows.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFollowUpQuestions([])
                    setMissingInfoPrompt([])
                  }}
                  className="text-[11px] font-semibold text-[#B45309] hover:underline"
                >
                  Dismiss
                </button>
              )}
            </div>

            {(followUpQuestions.length > 0 || missingInfoPrompt.length > 0) && (
              <ul className="space-y-1 rounded border border-[#FDE68A] bg-white/80 px-3 py-2 text-[11px] text-[#78350F]">
                {(followUpQuestions.length > 0 ? followUpQuestions : missingInfoPrompt).map(
                  (q, idx) => (
                    <li key={idx}>• {q}</li>
                  ),
                )}
              </ul>
            )}

            {incompleteDraftRows.length > 0 && (
              <div className="space-y-2">
                {incompleteDraftRows.map((row) => (
                  <div
                    key={`missing-${row.tempId}`}
                    className="rounded-md border border-[#FDE68A] bg-white p-2.5"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[#0F172A]">
                      <span>{row.description || 'Unnamed Cargo Item'}</span>
                      <span className="font-mono text-[10px] text-[#B91C1C]">
                        {rowMissingCount(row)} missing
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {row.qty <= 0 && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            Qty *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.qty || ''}
                            placeholder="Qty"
                            onChange={(e) =>
                              updateRowField(row.tempId, 'qty', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-2 py-1 font-mono text-xs text-[#B91C1C] tabular-nums"
                          />
                        </div>
                      )}
                      {row.lengthCm <= 0 && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            L (cm) *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.lengthCm || ''}
                            placeholder="L cm"
                            onChange={(e) =>
                              updateRowField(row.tempId, 'lengthCm', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-2 py-1 font-mono text-xs text-[#B91C1C] tabular-nums"
                          />
                        </div>
                      )}
                      {row.widthCm <= 0 && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            W (cm) *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.widthCm || ''}
                            placeholder="W cm"
                            onChange={(e) =>
                              updateRowField(row.tempId, 'widthCm', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-2 py-1 font-mono text-xs text-[#B91C1C] tabular-nums"
                          />
                        </div>
                      )}
                      {row.heightCm <= 0 && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            H (cm) *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.heightCm || ''}
                            placeholder="H cm"
                            onChange={(e) =>
                              updateRowField(row.tempId, 'heightCm', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-2 py-1 font-mono text-xs text-[#B91C1C] tabular-nums"
                          />
                        </div>
                      )}
                      {row.weightKg <= 0 && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            Wt (kg) *
                          </label>
                          <input
                            type="number"
                            min={0.1}
                            step="0.1"
                            value={row.weightKg || ''}
                            placeholder="kg"
                            onChange={(e) =>
                              updateRowField(row.tempId, 'weightKg', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-2 py-1 font-mono text-xs text-[#B91C1C] tabular-nums"
                          />
                        </div>
                      )}
                      {(!row.stopNumber || row.stopNumber <= 0) && (
                        <div>
                          <label className="mb-0.5 block text-[10px] font-medium text-[#B91C1C]">
                            Stop # *
                          </label>
                          <select
                            value={row.stopNumber || 0}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'stopNumber', Number(e.target.value))
                            }
                            className="w-full rounded border border-[#EF4444] bg-[#FEF2F2] px-1.5 py-1 text-xs text-[#B91C1C]"
                          >
                            <option value={0}>Select</option>
                            {dynamicStops.map((z) => (
                              <option key={z.stopNumber} value={z.stopNumber}>
                                Stop {z.stopNumber}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inline-Editable Draft Cargo Table */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3.5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Draft Cargo Table
                </h2>
                {lastParserBadge && (
                  <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                    {lastParserBadge}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">
                {packages.length} saved + {validDraftPkgCount} valid draft boxes live in 3D optimizer
              </p>
            </div>

            <div className="flex items-center gap-2">
              {missingFieldCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-medium text-[#B91C1C]">
                  <AlertCircle className="h-3 w-3" strokeWidth={1.75} />
                  {missingFieldCount} missing
                </span>
              ) : draftRows.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                  <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
                  Draft valid
                </span>
              ) : null}

              {validDraftRows.length > 0 && (
                <button
                  type="button"
                  disabled={isSavingDraft || !backendHealth.connected}
                  onClick={() => {
                    setIsSavingDraft(true)
                    void onSaveDraftOnly(validDraftRows).finally(() =>
                      setIsSavingDraft(false),
                    )
                  }}
                  className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-45"
                >
                  {isSavingDraft ? 'Saving...' : 'Save Draft'}
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[10px] font-semibold tracking-wide text-[#475569] uppercase">
                  <th scope="col" className="px-3 py-2.5">Description</th>
                  <th scope="col" className="px-1.5 py-2.5">Qty</th>
                  <th scope="col" className="px-1.5 py-2.5">L</th>
                  <th scope="col" className="px-1.5 py-2.5">W</th>
                  <th scope="col" className="px-1.5 py-2.5">H</th>
                  <th scope="col" className="px-1.5 py-2.5">Wt (kg)</th>
                  <th scope="col" className="px-1.5 py-2.5">Stop</th>
                  <th scope="col" className="px-1.5 py-2.5 text-center">Tags</th>
                  <th scope="col" className="w-8 px-2 py-2.5">
                    <span className="sr-only">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {packages.length === 0 && draftRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-8 text-center text-xs text-[#94A3B8]"
                    >
                      No cargo added yet. Use AI Prompt, File Upload, or Manual Input to add real boxes.
                    </td>
                  </tr>
                ) : (
                  <>
                  {packages.map((pkg) => (
                    <tr key={pkg.id} className="bg-[#ECFDF5]/25 hover:bg-[#F8FAFC]">
                      <td className="px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#047857]">
                            SAVED
                          </span>
                          <span className="font-mono text-[10px] font-semibold text-[#64748B]">
                            {pkg.id}
                          </span>
                          <span className="truncate text-xs font-medium text-[#0F172A]">
                            {pkg.description}
                          </span>
                        </div>
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#475569] tabular-nums">
                        1
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#0F172A] tabular-nums">
                        {pkg.lengthCm}
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#0F172A] tabular-nums">
                        {pkg.widthCm}
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#0F172A] tabular-nums">
                        {pkg.heightCm}
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#0F172A] tabular-nums">
                        {pkg.weightKg}
                      </td>
                      <td className="px-1.5 py-2 font-mono text-xs text-[#0F172A]">
                        Stop {pkg.stopNumber}
                      </td>
                      <td className="px-1.5 py-2 text-center font-mono text-[10px] text-[#64748B]">
                        {[
                          pkg.fragile ? 'F' : null,
                          pkg.keepUpright ? 'U' : null,
                          pkg.stackable ? 'S' : null,
                        ]
                          .filter(Boolean)
                          .join('·') || '—'}
                      </td>
                      <td className="px-1.5 py-2 text-right">
                        {!alignmentLocked && (
                          <button
                            type="button"
                            onClick={() => void onDeleteSavedPackage(pkg.id)}
                            aria-label={`Delete saved ${pkg.id}`}
                            className="rounded p-1 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {draftRows.map((row) => {
                    const missingSet = new Set(row.missingFields ?? [])
                    const invalidCls = 'border-[#EF4444] bg-[#FEF2F2] text-[#B91C1C]'
                    const validCls = 'border-[#E2E8F0] bg-white text-[#0F172A]'

                    const badDesc = !row.description.trim() || missingSet.has('description')
                    const badQty = row.qty <= 0 || missingSet.has('quantity')
                    const badL = row.lengthCm <= 0 || missingSet.has('length_cm')
                    const badW = row.widthCm <= 0 || missingSet.has('width_cm')
                    const badH = row.heightCm <= 0 || missingSet.has('height_cm')
                    const badWt = row.weightKg <= 0 || missingSet.has('weight_kg')
                    const badStop = !row.stopNumber || row.stopNumber <= 0 || missingSet.has('stop_number')

                    return (
                      <tr key={row.tempId} className="hover:bg-[#F8FAFC]">
                        <td className="px-2.5 py-2">
                          <input
                            type="text"
                            aria-label="Description"
                            value={row.description}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'description', e.target.value)
                            }
                            className={`w-full min-w-[120px] rounded border px-2 py-1 text-xs ${
                              badDesc ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Quantity"
                            value={row.qty}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'qty', Number(e.target.value))
                            }
                            className={`w-12 rounded border px-1.5 py-1 font-mono text-xs tabular-nums ${
                              badQty ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Length cm"
                            value={row.lengthCm}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'lengthCm', Number(e.target.value))
                            }
                            className={`w-13 rounded border px-1.5 py-1 font-mono text-xs tabular-nums ${
                              badL ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Width cm"
                            value={row.widthCm}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'widthCm', Number(e.target.value))
                            }
                            className={`w-13 rounded border px-1.5 py-1 font-mono text-xs tabular-nums ${
                              badW ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Height cm"
                            value={row.heightCm}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'heightCm', Number(e.target.value))
                            }
                            className={`w-13 rounded border px-1.5 py-1 font-mono text-xs tabular-nums ${
                              badH ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Weight kg"
                            value={row.weightKg}
                            onChange={(e) =>
                              updateRowField(row.tempId, 'weightKg', Number(e.target.value))
                            }
                            className={`w-15 rounded border px-1.5 py-1 font-mono text-xs tabular-nums ${
                              badWt ? invalidCls : validCls
                            }`}
                          />
                        </td>
                        <td className="px-1.5 py-2">
                          <select
                            aria-label="Stop"
                            value={row.stopNumber || 0}
                            onChange={(e) =>
                              updateRowField(
                                row.tempId,
                                'stopNumber',
                                Number(e.target.value) as StopNumber,
                              )
                            }
                            className={`rounded border px-1.5 py-1 text-xs ${
                              badStop ? invalidCls : validCls
                            }`}
                          >
                            <option value={0}>Select</option>
                            {dynamicStops.map((z) => (
                              <option key={z.stopNumber} value={z.stopNumber}>
                                Stop {z.stopNumber}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1.5 py-2">
                          <div className="flex items-center justify-center gap-1.5">
                            <label title="Fragile" className="cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={row.fragile}
                                onChange={(e) =>
                                  updateRowField(row.tempId, 'fragile', e.target.checked)
                                }
                                className="mr-0.5 accent-[#0F172A]"
                              />
                              F
                            </label>
                            <label title="Keep Upright" className="cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={row.keepUpright}
                                onChange={(e) =>
                                  updateRowField(row.tempId, 'keepUpright', e.target.checked)
                                }
                                className="mr-0.5 accent-[#0F172A]"
                              />
                              U
                            </label>
                            <label title="Stackable" className="cursor-pointer text-[10px]">
                              <input
                                type="checkbox"
                                checked={row.stackable}
                                onChange={(e) =>
                                  updateRowField(row.tempId, 'stackable', e.target.checked)
                                }
                                className="mr-0.5 accent-[#0F172A]"
                              />
                              S
                            </label>
                          </div>
                        </td>
                        <td className="px-1.5 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => deleteRow(row.tempId)}
                            aria-label={`Delete ${row.description || 'draft row'}`}
                            className="rounded p-1 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* RIGHT PANEL (~55%, fixed): Vehicle + Metrics, React Three Fiber 3D Viewer, Unplaced Card, Finalize Sticky Bar */}
      <section
        aria-label="3D Container Alignment Studio"
        className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white lg:h-full"
      >
        {/* Top Bar: Vehicle Selector + Compact Metrics Row */}
        <div className="shrink-0 space-y-2.5 border-b border-[#E2E8F0] bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <label htmlFor="studio-vehicle-select" className="sr-only">
                Select Vehicle Preset
              </label>
              <select
                id="studio-vehicle-select"
                disabled={alignmentLocked && validDraftPkgCount === 0}
                value={activeVehicle.id}
                onChange={(e) => void handleVehicleChange(e.target.value as VehicleId)}
                className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] disabled:opacity-60"
              >
                {VEHICLE_PRESETS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.lengthCm}×{v.widthCm}×{v.heightCm} cm · {v.maxPayloadKg} kg)
                  </option>
                ))}
                <option value="custom">
                  Custom Size ({activeVehicle.id === 'custom'
                    ? `${activeVehicle.lengthCm}×${activeVehicle.widthCm}×${activeVehicle.heightCm} cm · ${activeVehicle.maxPayloadKg} kg`
                    : 'Enter dims'})
                </option>
              </select>

              {!(alignmentLocked && validDraftPkgCount === 0) && (
                <button
                  type="button"
                  onClick={() => setCustomPanelOpen((o) => !o)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    customPanelOpen || activeVehicle.id === 'custom'
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F1F5F9]'
                  }`}
                >
                  Custom Size
                </button>
              )}

              <button
                type="button"
                disabled={
                  isRecommending ||
                  !backendHealth.connected ||
                  liveCombinedPackages.length === 0 ||
                  (alignmentLocked && validDraftPkgCount === 0)
                }
                onClick={() => void handleRecommendVehicle()}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-45"
                title="Test all 3 trucks and select the smallest truck fitting 100% safely"
              >
                <Truck className="h-3.5 w-3.5 text-[#2563EB]" strokeWidth={1.75} />
                {isRecommending ? 'Evaluating...' : 'Auto-Recommend Truck'}
              </button>

              {!(alignmentLocked && validDraftPkgCount === 0) && (
                <button
                  type="button"
                  onClick={() => {
                    const nextCount = Math.min(20, containerTabs.length + 1)
                    setMinContainers(nextCount)
                    setSelectedContainerIdx(nextCount)
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F1F5F9]"
                  title="Allocate an additional container/truck for this shipment"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Add Container
                </button>
              )}

              {isOptimizing && (
                <span className="font-mono text-[11px] text-[#2563EB]">
                  Optimizing 3D...
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono text-[11px] text-[#475569] tabular-nums">
              <span>Placed: <strong className="text-[#0F172A]">{viewerBoxes.length}</strong></span>
              <span>·</span>
              <span>CG: <strong className="text-[#0F172A]">{cg.x}/{cg.y}/{cg.z} cm</strong></span>
            </div>
          </div>

          {customPanelOpen && !(alignmentLocked && validDraftPkgCount === 0) && (
            <form
              onSubmit={handleApplyCustomSize}
              className="space-y-2 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3"
            >
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 sm:items-end">
                <div className="col-span-2 sm:col-span-2">
                  <label htmlFor="custom-veh-name" className="mb-1 block text-[10px] font-semibold text-[#475569]">
                    Container Name
                  </label>
                  <input
                    id="custom-veh-name"
                    type="text"
                    placeholder="Custom Container"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A]"
                  />
                </div>
                <div>
                  <label htmlFor="custom-veh-l" className="mb-1 block text-[10px] font-semibold text-[#475569]">
                    Length (cm)
                  </label>
                  <input
                    id="custom-veh-l"
                    type="number"
                    min={10}
                    step="1"
                    required
                    value={customLength}
                    onChange={(e) => setCustomLength(e.target.value)}
                    className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="custom-veh-w" className="mb-1 block text-[10px] font-semibold text-[#475569]">
                    Width (cm)
                  </label>
                  <input
                    id="custom-veh-w"
                    type="number"
                    min={10}
                    step="1"
                    required
                    value={customWidth}
                    onChange={(e) => setCustomWidth(e.target.value)}
                    className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="custom-veh-h" className="mb-1 block text-[10px] font-semibold text-[#475569]">
                    Height (cm)
                  </label>
                  <input
                    id="custom-veh-h"
                    type="number"
                    min={10}
                    step="1"
                    required
                    value={customHeight}
                    onChange={(e) => setCustomHeight(e.target.value)}
                    className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="custom-veh-wt" className="mb-1 block text-[10px] font-semibold text-[#475569]">
                    Max Payload (kg)
                  </label>
                  <input
                    id="custom-veh-wt"
                    type="number"
                    min={1}
                    step="1"
                    required
                    value={customPayload}
                    onChange={(e) => setCustomPayload(e.target.value)}
                    className="h-8 w-full rounded border border-[#CBD5E1] bg-white px-2 font-mono text-xs text-[#0F172A] tabular-nums"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {customError ? (
                  <span className="text-[11px] font-medium text-[#B91C1C]">{customError}</span>
                ) : (
                  <span className="text-[11px] text-[#64748B]">
                    Updates 3D studio dimensions, CG, axle split & multi-container overflow.
                  </span>
                )}
                <button
                  type="submit"
                  className="rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                >
                  Apply Custom Size
                </button>
              </div>
            </form>
          )}

          {containerTabs.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {containerTabs.map((tab) => {
                  const active = tab.index === activeContainerNumber
                  return (
                    <button
                      key={tab.index}
                      type="button"
                      onClick={() => setSelectedContainerIdx(tab.index)}
                      className={`rounded px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                        active
                          ? 'bg-[#0F172A] text-white'
                          : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Container {tab.index} ({tab.count} boxes · {tab.volPct.toFixed(0)}%)
                    </button>
                  )
                })}
              </div>
              <span className="font-mono text-[10px] font-semibold text-[#64748B] tabular-nums">
                {containerTabs.length} containers active
              </span>
            </div>
          )}

          {/* Compact Metrics Row */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-[#64748B]">
                <span>Volume Utilization</span>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {volumePct.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className="h-full rounded-full bg-[#0F172A]"
                  style={{ width: `${Math.min(100, volumePct)}%` }}
                />
              </div>
            </div>

            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-[#64748B]">
                <span>Payload</span>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {totalWeightKg.toLocaleString()} / {activeVehicle.maxPayloadKg.toLocaleString()} kg
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className={`h-full rounded-full ${
                    totalWeightKg > activeVehicle.maxPayloadKg ? 'bg-[#EF4444]' : 'bg-[#0D9488]'
                  }`}
                  style={{ width: `${payloadPct}%` }}
                />
              </div>
            </div>

            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-[#64748B] tabular-nums">
                <span>Front / Rear Axle</span>
                <span className="font-mono font-semibold text-[#0F172A]">
                  {frontAxlePct.toFixed(0)}% / {rearAxlePct.toFixed(0)}%
                </span>
              </div>
              <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div className="bg-[#2563EB]" style={{ width: `${frontAxlePct}%` }} />
                <div className="bg-[#0F172A]" style={{ width: `${rearAxlePct}%` }} />
              </div>
              <div className="mt-0.5 text-[9px] text-[#94A3B8]">
                Decision-support estimate
              </div>
            </div>
          </div>

          {metricWarnings.length > 0 && (
            <div className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-[11px] text-[#B45309]">
              {metricWarnings.join(' · ')}
            </div>
          )}

          {recommendations && (
            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wide text-[#64748B] uppercase">
                <span>Fleet Fit Comparison ({liveCombinedPackages.length} boxes)</span>
                <button
                  type="button"
                  onClick={() => setRecommendations(null)}
                  className="text-[10px] font-medium text-[#475569] hover:text-[#0F172A]"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {recommendations.map((rec) => {
                  const selected = rec.vehicle_id === activeVehicle.id
                  return (
                    <button
                      key={rec.vehicle_id}
                      type="button"
                      disabled={alignmentLocked && validDraftPkgCount === 0}
                      onClick={() => void handleVehicleChange(rec.vehicle_id)}
                      className={`rounded border px-2 py-1.5 text-left transition-colors ${
                        selected
                          ? 'border-[#0F172A] bg-white'
                          : 'border-[#E2E8F0] bg-white/70 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[11px] font-semibold text-[#0F172A]">
                          {rec.vehicle_name}
                        </span>
                        {rec.recommended ? (
                          <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1 py-0.5 text-[9px] font-semibold text-[#047857]">
                            BEST FIT
                          </span>
                        ) : !rec.fits_all ? (
                          <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-1 py-0.5 text-[9px] font-semibold text-[#B91C1C]">
                            {rec.unplaced_count} UNPLACED
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-[#64748B] tabular-nums">
                        Vol {rec.volume_utilization_pct.toFixed(1)}% · Wt {rec.payload_utilization_pct.toFixed(0)}%
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Lazy-Loaded Interactive React Three Fiber 3D Viewer */}
        <Suspense
          fallback={
            <div className="flex flex-1 flex-col items-center justify-center bg-[#F1F5F9] p-6 text-center">
              <div className="h-8 w-8 animate-pulse rounded-md bg-[#CBD5E1]" />
              <div className="mt-2.5 text-xs font-medium text-[#475569]">
                Initializing 3D Container Engine...
              </div>
            </div>
          }
        >
          <LazyContainer3DViewer
            vehicle={activeVehicle}
            placedBoxes={viewerBoxes}
            cg={cg}
            totalStops={dynamicStops.length}
            focusedPkgId={focusedPkgId}
            onSelectBox={(b) => {
              const match = packages.find((p) => p.id === b.id)
              if (match) onSelectPackage(match)
            }}
          />
        </Suspense>

        {/* Collapsible Unplaced Alert Card */}
        {unplacedList.length > 0 && (
          <div className="shrink-0 border-t border-[#FECACA] bg-[#FEF2F2]">
            <button
              type="button"
              onClick={() => setUnplacedOpen((o) => !o)}
              aria-expanded={unplacedOpen}
              className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-semibold text-[#B91C1C]"
            >
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                {unplacedList.length} Unplaced Package{unplacedList.length > 1 ? 's' : ''} ({activeVehicle.name})
              </span>
              {unplacedOpen ? (
                <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <ChevronUp className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
            {unplacedOpen && (
              <div className="max-h-28 overflow-y-auto border-t border-[#FECACA]/60 px-4 py-2">
                <ul className="space-y-1 text-[11px] text-[#7F1D1D]">
                  {unplacedList.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">{u.id}</span>
                      <span className="flex-1 truncate text-[#991B1B]">{u.description}</span>
                      <span className="font-medium text-[#B91C1C]">{u.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Sticky Bottom Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-white px-5 py-3">
          {isFinalizing ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8]">
                <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                Updating container alignment &amp; hydrating QR records...
              </span>
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white opacity-45"
              >
                <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                Syncing...
              </button>
            </>
          ) : isDraftMode ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                {missingFieldCount > 0
                  ? `${missingFieldCount} missing field(s) — fill before finalizing`
                  : 'Draft Alignment — QR codes not generated yet'}
              </span>

              <button
                type="button"
                disabled={
                  viewerBoxes.length === 0 ||
                  isFinalizing ||
                  !backendHealth.connected ||
                  missingFieldCount > 0
                }
                onClick={() => {
                  setIsFinalizing(true)
                  void onFinalizeAlignment(
                    validDraftRows,
                    finalizePlacement,
                    senderLookup.status === 'ok' ? senderUidInput.trim() : undefined,
                    receiverLookup.status === 'ok' ? receiverUidInput.trim() : undefined,
                  ).finally(() => setIsFinalizing(false))
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E293B] disabled:opacity-45"
              >
                <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                {isFinalizing
                  ? 'Finalizing & Generating QR Codes...'
                  : 'Finalize Alignment & Generate All QR Codes'}
              </button>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857]">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                Alignment Locked · {viewerBoxes.length} QR Codes Ready
              </span>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isFinalizing || !backendHealth.connected}
                  onClick={() => {
                    setIsFinalizing(true)
                    void onUnlockAlignment().finally(() => setIsFinalizing(false))
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
                >
                  <Unlock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Unlock
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('qr-verification')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                >
                  <QrCode className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Open QR Verification
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('reports-labels')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                >
                  <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Print QR Labels
                </button>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
