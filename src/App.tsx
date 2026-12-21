import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Info, X } from 'lucide-react'
import { Header } from './components/layout/Header'
import { Sidebar } from './components/layout/Sidebar'
import { AuthModal } from './components/ui/AuthModal'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { NewShipmentModal } from './components/ui/NewShipmentModal'
import { PackageDetailDrawer } from './components/ui/PackageDetailDrawer'
import { VEHICLE_PRESETS } from './data/mockData'
import { CustodyAlertsPage } from './pages/CustodyAlertsPage'
import { LoadStudioPage } from './pages/LoadStudioPage'
import { OverviewPage } from './pages/OverviewPage'
import { QrVerificationPage } from './pages/QrVerificationPage'
import { ReportsLabelsPage } from './pages/ReportsLabelsPage'
import {
  API_BASE_URL,
  ApiError,
  type ApiCustodyStopSummary,
  bulkCreatePackages,
  checkBackendHealth,
  createShipmentApi,
  deletePackageApi,
  fetchCurrentUserApi,
  fetchCustodyApi,
  fetchShipmentDetail,
  fetchShipments,
  finalizeAlignmentApi,
  getAuthToken,
  mapApiDiscrepancy,
  mapApiPackageToCargo,
  mapApiScanEvent,
  mapApiShipmentSummary,
  setAuthToken,
  unlockAlignmentApi,
  updateDiscrepancyReviewApi,
  updateShipmentStopsApi,
  verifyQrScanApi,
} from './services/api'
import type {
  AuthUser,
  BackendHealth,
  CargoDraftRow,
  CargoPackage,
  CheckpointStage,
  CustomVehicleSpec,
  DiscrepancyAlert,
  DiscrepancyStatus,
  NavScreen,
  PlacementResult,
  ScanEvent,
  ShipmentSummary,
  StopConfig,
  VehicleId,
} from './types/cargo'
import { computeLoadPlan } from './utils/loadPlanner'

function clearClientShipmentCaches(): void {
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      const keysToRemove: string[] = []
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)
        if (
          key &&
          /^(indcargonex|activeShipment|shipment|cargo_)/i.test(key)
        ) {
          keysToRemove.push(key)
        }
      }
      for (const k of keysToRemove) store.removeItem(k)
    }
  } catch {
    // ignore storage access restrictions
  }
}

export function App() {
  const [activeScreen, setActiveScreen] = useState<NavScreen>('overview')
  const [shipments, setShipments] = useState<ShipmentSummary[]>([])
  const [activeShipmentId, setActiveShipmentId] = useState<string>('')

  const [packagesByShipment, setPackagesByShipment] = useState<
    Record<string, CargoPackage[]>
  >({})

  const [scanEvents, setScanEvents] = useState<ScanEvent[]>([])
  const [discrepancies, setDiscrepancies] = useState<DiscrepancyAlert[]>([])
  const [stopSummary, setStopSummary] = useState<ApiCustodyStopSummary[]>([])
  const [draftRows, setDraftRows] = useState<CargoDraftRow[]>([])

  const [selectedDrawerPkgId, setSelectedDrawerPkgId] = useState<string | null>(null)
  const [focusedPlannerPkgId, setFocusedPlannerPkgId] = useState<string | null>(null)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [authChecked, setAuthChecked] = useState(false)
  const [sessionRestoreError, setSessionRestoreError] = useState<string | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [newShipmentOpen, setNewShipmentOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [backendHealth, setBackendHealth] = useState<BackendHealth>({
    connected: false,
    geminiConfigured: false,
    checked: false,
  })
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [toast, setToast] = useState<{
    id: number
    message: string
    tone: 'success' | 'info'
  } | null>(null)

  const showToast = (message: string, tone: 'success' | 'info' = 'success') => {
    setToast({ id: Date.now(), message, tone })
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const syncShipmentFromBackend = useCallback(async (shipmentId?: string) => {
    const listRes = await fetchShipments()
    const mappedList = listRes.map(mapApiShipmentSummary)

    const targetId =
      shipmentId && mappedList.some((s) => s.id === shipmentId)
        ? shipmentId
        : mappedList[0]?.id || ''

    if (!targetId) {
      setShipments(mappedList)
      setActiveShipmentId('')
      setPackagesByShipment({})
      setScanEvents([])
      setDiscrepancies([])
      setStopSummary([])
      return
    }

    const [detail, custody] = await Promise.all([
      fetchShipmentDetail(targetId),
      fetchCustodyApi(targetId),
    ])
    setShipments(mappedList)
    setActiveShipmentId(targetId)
    setPackagesByShipment((prev) => ({
      ...prev,
      [detail.id]: detail.packages.map(mapApiPackageToCargo),
    }))
    setScanEvents(detail.scan_events.map(mapApiScanEvent))
    setDiscrepancies(custody.discrepancies.map(mapApiDiscrepancy))
    setStopSummary(custody.stop_summary)
  }, [])

  const restoreSessionAndSync = useCallback(async () => {
    setSessionRestoreError(null)
    const savedToken = getAuthToken()
    try {
      const health = await checkBackendHealth()
      setBackendHealth({
        connected: health.status === 'ok',
        database: health.database,
        geminiConfigured: health.gemini_configured,
        checked: true,
      })
      if (health.status === 'ok' && savedToken) {
        try {
          const me = await fetchCurrentUserApi()
          setAuthUser(me)
          await syncShipmentFromBackend()
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            setAuthToken(null)
            setAuthUser(null)
          } else {
            setSessionRestoreError(
              err instanceof Error
                ? err.message
                : 'Backend server is waking up or temporarily unreachable. Retry restoring your session.',
            )
          }
        }
      }
    } catch (err) {
      setBackendHealth({
        connected: false,
        geminiConfigured: false,
        checked: true,
      })
      if (savedToken) {
        setSessionRestoreError(
          err instanceof Error
            ? err.message
            : 'Unable to reach backend server while restoring your session.',
        )
      }
    } finally {
      setAuthChecked(true)
      setIsInitialLoading(false)
    }
  }, [syncShipmentFromBackend])

  useEffect(() => {
    void restoreSessionAndSync()
  }, [restoreSessionAndSync])

  const activeShipment =
    shipments.find((s) => s.id === activeShipmentId) || shipments[0] || null
  const activeVehicle = useMemo(() => {
    if (activeShipment?.vehicleId === 'custom' && activeShipment.customVehicle) {
      const cv = activeShipment.customVehicle
      return {
        id: 'custom' as const,
        name: cv.name || 'Custom Container',
        code: 'CUSTOM',
        lengthCm: cv.lengthCm,
        widthCm: cv.widthCm,
        heightCm: cv.heightCm,
        maxPayloadKg: cv.maxPayloadKg,
        axleBaseCm: Math.round(cv.lengthCm * 0.7),
      }
    }
    return (
      VEHICLE_PRESETS.find((v) => v.id === activeShipment?.vehicleId) ||
      VEHICLE_PRESETS[1]
    )
  }, [activeShipment])

  const packages = useMemo(
    () => (activeShipment ? packagesByShipment[activeShipment.id] ?? [] : []),
    [packagesByShipment, activeShipment],
  )

  const placement = useMemo(() => {
    if (
      activeShipment?.alignmentLocked &&
      packages.length > 0 &&
      packages.some((p) => p.isPlaced !== undefined)
    ) {
      const placed = packages
        .filter((p) => p.isPlaced !== false)
        .sort((a, b) => a.loadStep - b.loadStep)
        .map((p) => ({
          ...p,
          widthCm: p.rotatedDims?.w ?? p.widthCm,
          heightCm: p.rotatedDims?.h ?? p.heightCm,
          lengthCm: p.rotatedDims?.l ?? p.lengthCm,
          placedCoords: p.coordinates,
        }))
      const unplaced = packages
        .filter((p) => p.isPlaced === false)
        .map((p) => ({ pkg: p, reason: 'Unplaced in locked alignment' }))
      const vehVol =
        activeVehicle.lengthCm * activeVehicle.widthCm * activeVehicle.heightCm
      const usedVol = placed.reduce(
        (s, b) => s + b.widthCm * b.heightCm * b.lengthCm,
        0,
      )
      const totalWt = placed.reduce((s, b) => s + b.weightKg, 0)
      const cg =
        totalWt > 0
          ? {
              x:
                Math.round(
                  (placed.reduce(
                    (s, b) => s + b.weightKg * (b.placedCoords.x + b.widthCm / 2),
                    0,
                  ) /
                    totalWt) *
                    10,
                ) / 10,
              y:
                Math.round(
                  (placed.reduce(
                    (s, b) => s + b.weightKg * (b.placedCoords.y + b.heightCm / 2),
                    0,
                  ) /
                    totalWt) *
                    10,
                ) / 10,
              z:
                Math.round(
                  (placed.reduce(
                    (s, b) => s + b.weightKg * (b.placedCoords.z + b.lengthCm / 2),
                    0,
                  ) /
                    totalWt) *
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
          ? Math.min(100, Math.max(0, (cg.z / activeVehicle.lengthCm) * 100))
          : 50
      const frontPct = Math.round((100 - rearPct) * 10) / 10
      const rearRounded = Math.round(rearPct * 10) / 10
      return {
        placed,
        unplaced,
        volumeUsedCm3: usedVol,
        volumeUtilizationPct: vehVol > 0 ? Math.round((usedVol / vehVol) * 1000) / 10 : 0,
        totalWeightKg: Math.round(totalWt * 100) / 100,
        payloadUtilizationPct:
          activeVehicle.maxPayloadKg > 0
            ? (totalWt / activeVehicle.maxPayloadKg) * 100
            : 0,
        centerOfGravity: cg,
        frontAxlePct: frontPct,
        rearAxlePct: rearRounded,
        cgStatus:
          frontPct > 65 || rearRounded > 65
            ? ('Rear Heavy' as const)
            : ('Balanced CG' as const),
      }
    }
    return computeLoadPlan(packages, activeVehicle)
  }, [packages, activeVehicle, activeShipment])

  const selectedDrawerPkg =
    packages.find((p) => p.id === selectedDrawerPkgId) || null

  const cargoReviewCount = useMemo(() => {
    return draftRows.filter(
      (r) =>
        !r.description.trim() ||
        r.qty <= 0 ||
        r.lengthCm <= 0 ||
        r.widthCm <= 0 ||
        r.heightCm <= 0 ||
        r.weightKg <= 0,
    ).length
  }, [draftRows])

  const openDiscrepancyCount = useMemo(
    () => discrepancies.filter((d) => d.status === 'open').length,
    [discrepancies],
  )

  const handleAuthSuccess = (user: AuthUser, isNew: boolean) => {
    clearClientShipmentCaches()
    setSessionRestoreError(null)
    setShipments([])
    setActiveShipmentId('')
    setPackagesByShipment({})
    setScanEvents([])
    setDiscrepancies([])
    setStopSummary([])
    setDraftRows([])
    setSelectedDrawerPkgId(null)
    setFocusedPlannerPkgId(null)
    setAuthUser(user)
    setAuthModalOpen(false)
    void syncShipmentFromBackend()
    showToast(
      isNew
        ? `Account created! Your 10-digit UID is ${user.uid}`
        : `Signed in as ${user.name} · UID ${user.uid}`,
    )
  }

  const handleSignOut = () => {
    clearClientShipmentCaches()
    setSessionRestoreError(null)
    setAuthToken(null)
    setAuthUser(null)
    setShipments([])
    setActiveShipmentId('')
    setPackagesByShipment({})
    setScanEvents([])
    setDiscrepancies([])
    setStopSummary([])
    setDraftRows([])
    setSelectedDrawerPkgId(null)
    setFocusedPlannerPkgId(null)
    setAuthModalOpen(false)
    showToast('Signed out of session', 'info')
  }

  const handleSelectShipment = (id: string) => {
    setActiveShipmentId(id)
    setSelectedDrawerPkgId(null)
    setFocusedPlannerPkgId(null)
    void syncShipmentFromBackend(id)
  }

  const handleSelectVehicle = (
    vehicleId: VehicleId,
    customVehicle?: CustomVehicleSpec | null,
  ) => {
    if (!activeShipment) return
    setShipments((prev) =>
      prev.map((s) =>
        s.id === activeShipment.id
          ? {
              ...s,
              vehicleId,
              customVehicle:
                vehicleId === 'custom'
                  ? (customVehicle ?? s.customVehicle ?? {
                      name: 'Custom Container',
                      lengthCm: 300,
                      widthCm: 180,
                      heightCm: 180,
                      maxPayloadKg: 1500,
                    })
                  : null,
            }
          : s,
      ),
    )
  }

  const handleCreateShipment = async (draftShp: ShipmentSummary) => {
    const titlePart =
      draftShp.routeLabel?.trim() ||
      (draftShp.origin.trim()
        ? `${draftShp.origin.split(' ')[0]} → ${draftShp.stops.join(' → ')}`
        : draftShp.stops.join(' → '))
    const created = await createShipmentApi(
      titlePart,
      draftShp.vehicleId,
      draftShp.assignedSenderUid,
      draftShp.assignedReceiverUid,
      draftShp.totalStops,
      draftShp.stopsConfig,
    )
    const mapped = mapApiShipmentSummary(created)
    setShipments((prev) => [mapped, ...prev])
    setPackagesByShipment((prev) => ({ ...prev, [mapped.id]: [] }))
    setActiveShipmentId(mapped.id)
    setActiveScreen('load-studio')
    try {
      await syncShipmentFromBackend(mapped.id)
    } catch {
      // non-fatal sync warning; created shipment is already in state
    }
    showToast(`Created shipment ${mapped.id} — add cargo and align in Load Studio`)
  }

  const handleUpdateStops = async (totalStops: number, stopsConfig: StopConfig[]) => {
    if (!activeShipment) return
    await updateShipmentStopsApi(activeShipment.id, totalStops, stopsConfig)
    await syncShipmentFromBackend(activeShipment.id)
    showToast(`Saved ${totalStops} delivery stop${totalStops > 1 ? 's' : ''} for ${activeShipment.id}`)
  }

  const handleSaveDraftOnly = async (validRows: CargoDraftRow[]) => {
    if (!activeShipment || validRows.length === 0) return
    try {
      const bulkRes = await bulkCreatePackages(activeShipment.id, validRows)
      await syncShipmentFromBackend(activeShipment.id)
      const validIds = new Set(validRows.map((r) => r.tempId))
      setDraftRows((prev) => prev.filter((r) => !validIds.has(r.tempId)))
      showToast(
        `Saved ${bulkRes.created_count} draft package${bulkRes.created_count > 1 ? 's' : ''}. Finalize alignment to generate QR codes.`,
      )
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : 'Backend API unavailable — could not save draft packages',
        'info',
      )
    }
  }

  const handleDeleteSavedPackage = async (packageId: string) => {
    if (!activeShipment) return
    try {
      await deletePackageApi(packageId)
      await syncShipmentFromBackend(activeShipment.id)
      showToast(`Removed saved package ${packageId}`, 'info')
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : `Failed to delete ${packageId}`,
        'info',
      )
    }
  }

  const handleFinalizeAlignment = async (
    validDraftRows: CargoDraftRow[],
    livePlacement: PlacementResult,
    assignedSenderUid?: string | null,
    assignedReceiverUid?: string | null,
  ) => {
    if (!activeShipment) return
    try {
      const activeCustomSpec =
        activeVehicle.id === 'custom'
          ? {
              name: activeVehicle.name,
              lengthCm: activeVehicle.lengthCm,
              widthCm: activeVehicle.widthCm,
              heightCm: activeVehicle.heightCm,
              maxPayloadKg: activeVehicle.maxPayloadKg,
            }
          : null

      const applyFinalizedResponse = (
        res: Awaited<ReturnType<typeof finalizeAlignmentApi>>,
        clearedDraftIds?: Set<string>,
      ) => {
        const mappedPkgs = (res.packages ?? []).map(mapApiPackageToCargo)
        const maxContainer = Math.max(
          1,
          livePlacement.containerCount ?? 1,
          ...mappedPkgs.map((p) => p.containerIndex || 1),
        )
        setPackagesByShipment((prev) => ({
          ...prev,
          [activeShipment.id]: mappedPkgs,
        }))
        setShipments((prev) =>
          prev.map((s) =>
            s.id === activeShipment.id
              ? {
                  ...s,
                  alignmentLocked: res.alignment_locked,
                  containerCount: maxContainer,
                  vehicleId: activeVehicle.id,
                  customVehicle: activeCustomSpec,
                  packageCount: mappedPkgs.length,
                }
              : s,
          ),
        )
        if (clearedDraftIds && clearedDraftIds.size > 0) {
          setDraftRows((prev) => prev.filter((r) => !clearedDraftIds.has(r.tempId)))
        }
      }

      // If there are valid unsaved draft rows in Load Studio, persist them to Turso first
      if (validDraftRows.length > 0) {
        await bulkCreatePackages(activeShipment.id, validDraftRows)
        const validIds = new Set(validDraftRows.map((r) => r.tempId))
        const res = await finalizeAlignmentApi(
          activeShipment.id,
          activeVehicle.id,
          [],
          assignedSenderUid,
          assignedReceiverUid,
          livePlacement.containerCount ?? 1,
          activeCustomSpec,
        )
        applyFinalizedResponse(res, validIds)
        await syncShipmentFromBackend(activeShipment.id)
        showToast(
          `Alignment locked & UID-bound QR codes generated for ${res.finalized_count} placed boxes.`,
        )
        return
      }

      const placedPayload = livePlacement.placed.map((p, idx) => ({
        package_id: p.id,
        container_index: p.containerIndex ?? 1,
        load_step: p.loadStep > 0 ? p.loadStep : idx + 1,
        pos_x: p.placedCoords.x,
        pos_y: p.placedCoords.y,
        pos_z: p.placedCoords.z,
        rot_l: p.lengthCm,
        rot_w: p.widthCm,
        rot_h: p.heightCm,
      }))
      const targetContainers = Math.max(
        1,
        livePlacement.containerCount ?? 1,
        ...placedPayload.map((b) => b.container_index),
      )
      const res = await finalizeAlignmentApi(
        activeShipment.id,
        activeVehicle.id,
        placedPayload,
        assignedSenderUid,
        assignedReceiverUid,
        targetContainers,
        activeCustomSpec,
      )
      applyFinalizedResponse(res)
      await syncShipmentFromBackend(activeShipment.id)
      showToast(
        `Alignment locked & QR codes generated for ${res.finalized_count} placed boxes.`,
      )
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : 'Failed to finalize alignment via backend API',
        'info',
      )
    }
  }

  const handleUnlockAlignment = async () => {
    if (!activeShipment) return
    try {
      await unlockAlignmentApi(activeShipment.id)
      await syncShipmentFromBackend(activeShipment.id)
      showToast('Alignment unlocked for re-planning.', 'info')
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'Failed to unlock alignment',
        'info',
      )
    }
  }

  const handleVerifyToken = async (
    checkpoint: CheckpointStage,
    manualToken: string,
  ) => {
    if (!activeShipment) {
      return {
        ok: false,
        tone: 'red' as const,
        headline: 'No Active Shipment',
        detail: 'Create and finalize a shipment before scanning QR tokens.',
      }
    }
    try {
      const res = await verifyQrScanApi(activeShipment.id, {
        qr_token_or_id: manualToken.trim(),
        checkpoint,
        simulation_kind: 'manual',
      })
      await syncShipmentFromBackend(activeShipment.id)

      return {
        ok: res.ok,
        tone: res.tone,
        headline: res.headline,
        detail: res.detail,
        pkgId: res.package_id ?? undefined,
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && backendHealth.connected) {
        try {
          await syncShipmentFromBackend(activeShipment.id)
        } catch {
          // ignore sync warning
        }
      }
      return {
        ok: false,
        tone: 'red' as const,
        headline:
          err instanceof ApiError && err.status === 403
            ? 'UID / RBAC Authorization Denied'
            : 'Verification Error',
        detail:
          err instanceof ApiError
            ? err.message
            : `Unable to reach FastAPI backend at ${API_BASE_URL}`,
      }
    }
  }

  const handleUpdateDiscrepancyStatus = async (id: string, status: DiscrepancyStatus) => {
    if (!activeShipment) return
    const target = discrepancies.find((d) => d.id === id)
    const eventId = target?.eventId || id.replace(/^DISC-/, '')
    try {
      await updateDiscrepancyReviewApi(eventId, status)
      await syncShipmentFromBackend(activeShipment.id)
      showToast(`Alert ${id} saved as ${status.replace('_', ' ')} in Turso`)
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'Failed to update discrepancy in Turso',
        'info',
      )
    }
  }

  const hasShipment = Boolean(activeShipment)
  const reportShipment: ShipmentSummary = activeShipment || {
    id: 'NONE',
    routeLabel: 'No Active Shipment',
    origin: '',
    stops: ['Stop 1'],
    totalStops: 1,
    stopsConfig: [{ stopNumber: 1, city: 'Stop 1', receiverUid: null }],
    vehicleId: activeVehicle.id,
    alignmentLocked: false,
    dispatchDate: '',
    driverName: '',
    vehiclePlate: '',
    packageCount: 0,
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-5 text-xs font-medium text-[#64748B]">
        {getAuthToken() ? 'Restoring session...' : 'Connecting to IndCargoNex API...'}
      </div>
    )
  }

  if (!authUser && sessionRestoreError && getAuthToken()) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-5 text-[#0F172A]">
        <div className="w-full max-w-md space-y-3 rounded-lg border border-[#E2E8F0] bg-white p-6">
          <div className="text-sm font-semibold text-[#0F172A]">
            Session Restore Pending
          </div>
          <p className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#B45309]">
            {sessionRestoreError}
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setAuthChecked(false)
                void restoreSessionAndSync()
              }}
              className="rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!authUser) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
        <div className="mx-auto flex min-h-screen max-w-4xl flex-col items-center justify-center p-5">
          {!backendHealth.connected && (
            <div className="mb-4 w-full max-w-md rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
              Backend API unreachable at <code className="font-mono">{API_BASE_URL}</code>. Ensure the backend service is running and reachable before signing in.
            </div>
          )}
          <AuthModal
            open
            embedded
            currentUser={null}
            onClose={() => undefined}
            onAuthenticated={handleAuthSuccess}
            onSignOut={handleSignOut}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        cargoReviewCount={cargoReviewCount}
        openDiscrepancyCount={openDiscrepancyCount}
        authUser={authUser}
        onOpenAuth={() => setAuthModalOpen(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          activeScreen={activeScreen}
          shipments={shipments}
          activeShipmentId={activeShipment?.id || ''}
          onSelectShipment={handleSelectShipment}
          authUser={authUser}
          onOpenAuth={() => setAuthModalOpen(true)}
          onOpenNewShipment={() => setNewShipmentOpen(true)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          totalPackages={packages.length}
          backendHealth={backendHealth}
          isInitialLoading={isInitialLoading}
        />

        <main className="flex-1 overflow-y-auto">
          <ErrorBoundary
            key={activeScreen}
            fallbackTitle="This view encountered an unexpected error"
          >
          {activeScreen === 'overview' && (
            <OverviewPage
              hasShipment={hasShipment}
              isInitialLoading={isInitialLoading}
              packages={packages}
              scanEvents={scanEvents}
              discrepancies={discrepancies}
              placement={placement}
              activeVehicle={activeVehicle}
              totalStops={activeShipment?.totalStops ?? 1}
              stopsConfig={activeShipment?.stopsConfig}
              authUser={authUser}
              backendHealth={backendHealth}
              onSelectPackage={(pkg) => setSelectedDrawerPkgId(pkg.id)}
              onNavigate={setActiveScreen}
              onOpenNewShipment={() => setNewShipmentOpen(true)}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeScreen === 'load-studio' && (
            <LoadStudioPage
              key={activeShipment?.id || 'empty'}
              hasShipment={hasShipment}
              shipmentId={activeShipment?.id || ''}
              totalStops={activeShipment?.totalStops ?? 1}
              containerCount={activeShipment?.containerCount ?? 1}
              stopsConfig={activeShipment?.stopsConfig ?? []}
              packages={packages}
              draftRows={draftRows}
              onUpdateDraftRows={setDraftRows}
              activeVehicle={activeVehicle}
              onSelectVehicle={handleSelectVehicle}
              focusedPkgId={focusedPlannerPkgId}
              onSelectPackage={(pkg) => setSelectedDrawerPkgId(pkg.id)}
              alignmentLocked={activeShipment?.alignmentLocked ?? false}
              assignedSenderUid={activeShipment?.assignedSenderUid}
              assignedReceiverUid={activeShipment?.assignedReceiverUid}
              authUser={authUser}
              onOpenNewShipment={() => setNewShipmentOpen(true)}
              onUpdateStops={handleUpdateStops}
              onSaveDraftOnly={handleSaveDraftOnly}
              onDeleteSavedPackage={handleDeleteSavedPackage}
              onFinalizeAlignment={handleFinalizeAlignment}
              onUnlockAlignment={handleUnlockAlignment}
              onNavigate={setActiveScreen}
              backendHealth={backendHealth}
            />
          )}

          {activeScreen === 'qr-verification' && (
            <ErrorBoundary fallbackTitle="QR Verification Console encountered an error">
              <QrVerificationPage
                hasShipment={hasShipment}
                packages={packages}
                scanEvents={scanEvents}
                authUser={authUser}
                alignmentLocked={activeShipment?.alignmentLocked ?? false}
                backendHealth={backendHealth}
                onNavigate={setActiveScreen}
                onVerifyToken={handleVerifyToken}
                onSelectPackage={(pkg) => setSelectedDrawerPkgId(pkg.id)}
              />
            </ErrorBoundary>
          )}

          {activeScreen === 'custody-alerts' && (
            <CustodyAlertsPage
              hasShipment={hasShipment}
              packages={packages}
              scanEvents={scanEvents}
              discrepancies={discrepancies}
              stopSummary={stopSummary}
              onUpdateDiscrepancyStatus={(id, status) =>
                void handleUpdateDiscrepancyStatus(id, status)
              }
              onSelectPackage={(pkg) => setSelectedDrawerPkgId(pkg.id)}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'reports-labels' && (
            <ReportsLabelsPage
              hasShipment={hasShipment}
              shipment={reportShipment}
              packages={packages}
              scanEvents={scanEvents}
              discrepancies={discrepancies}
              placement={placement}
              activeVehicle={activeVehicle}
              alignmentLocked={activeShipment?.alignmentLocked ?? false}
              onNavigate={setActiveScreen}
            />
          )}
          </ErrorBoundary>
        </main>
      </div>

      <PackageDetailDrawer
        pkg={selectedDrawerPkg}
        scanEvents={scanEvents}
        onClose={() => setSelectedDrawerPkgId(null)}
        onNavigateToPlanner={(pkgId) => {
          setFocusedPlannerPkgId(pkgId)
          setActiveScreen('load-studio')
        }}
      />

      <NewShipmentModal
        open={newShipmentOpen}
        onClose={() => setNewShipmentOpen(false)}
        onCreate={handleCreateShipment}
      />

      <AuthModal
        open={authModalOpen}
        currentUser={authUser}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthSuccess}
        onUserUpdated={(updatedUser) => {
          setAuthUser(updatedUser)
          showToast(
            updatedUser.email
              ? `Bound email ${updatedUser.email} to UID ${updatedUser.uid}`
              : 'Account updated',
          )
        }}
        onSignOut={handleSignOut}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed right-5 bottom-5 z-50 flex items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white"
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" strokeWidth={1.75} />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#38BDF8]" strokeWidth={1.75} />
          )}
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="ml-1 rounded p-0.5 text-[#94A3B8] hover:text-white"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
  )
}

export default App
