import type {
  AuthUser,
  CargoDraftRow,
  CargoPackage,
  CheckpointStage,
  CustomVehicleSpec,
  DiscrepancyAlert,
  DiscrepancyStatus,
  ScanEvent,
  ShipmentSummary,
  StopConfig,
  StopNumber,
  UserLookupResult,
  VehicleId,
} from '../types/cargo'

export const API_BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined)?.trim() ||
  'http://127.0.0.1:8001'
).replace(/\/+$/, '')

const AUTH_TOKEN_STORAGE_KEY = 'icn_auth_token'

function readStoredAuthToken(): string | null {
  try {
    const val = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
    return val && val.trim() ? val.trim() : null
  } catch {
    return null
  }
}

let currentJwtToken: string | null = readStoredAuthToken()

export function setAuthToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null
  currentJwtToken = clean
  try {
    if (clean) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, clean)
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY)
    }
  } catch {
    // ignore storage restrictions
  }
}

export function getAuthToken(): string | null {
  if (!currentJwtToken) {
    currentJwtToken = readStoredAuthToken()
  }
  return currentJwtToken
}

export interface ApiHealthResponse {
  status: string
  database?: string
  gemini_configured: boolean
}

export interface ApiAuthResponse {
  access_token: string
  token_type: string
  user: AuthUser
  otp_sent?: boolean
  is_new_user?: boolean
}

export interface ApiExtractedPackage {
  description: string
  quantity: number
  length_cm: number
  width_cm: number
  height_cm: number
  weight_kg: number
  destination: string
  stop_number: StopNumber
  fragile: boolean
  keep_upright: boolean
  stackable: boolean
  missing_fields: string[]
}

export interface ApiCargoParseResponse {
  packages: ApiExtractedPackage[]
  parser_used: string
  warnings: string[]
  missing_info?: string[]
  follow_up_questions?: string[]
  detected_total_stops?: number | null
}

export interface ApiStopConfigItem {
  stop_number: number
  city: string
  receiver_uid?: string | null
}

export interface ApiPackageOut {
  id: string
  shipment_id: string
  qr_token: string | null
  sender_id: string
  sender_name: string
  receiver_id: string
  receiver_name: string
  assigned_sender_uid?: string | null
  assigned_receiver_uid?: string | null
  stop_number: StopNumber
  description: string
  length_cm: number
  width_cm: number
  height_cm: number
  weight_kg: number
  fragile: boolean
  keep_upright: boolean
  stackable: boolean
  status: CargoPackage['status']
  container_index?: number
  load_step: number | null
  pos_x: number
  pos_y: number
  pos_z: number
  rot_l: number
  rot_w: number
  rot_h: number
  last_scanned_at: string | null
}

export interface ApiScanEventOut {
  id: string
  package_id: string
  qr_token: string
  shipment_id: string
  user_id: string
  actor_name: string
  actor_role: string
  location: string
  checkpoint: CheckpointStage
  status: ScanEvent['result']
  review_status?: DiscrepancyStatus
  note: string
  timestamp: string
}

export interface ApiDiscrepancyItem {
  id: string
  event_id: string
  type: DiscrepancyAlert['type']
  severity: DiscrepancyAlert['severity']
  status: DiscrepancyStatus
  package_id: string
  qr_token: string
  title: string
  description: string
  sender_name: string
  receiver_name: string
  expected_stop: StopNumber | null
  actual_checkpoint: CheckpointStage
  reported_at: string
  reported_by: string
}

export interface ApiCustodyStopSummary {
  stop_number: StopNumber
  receiver_id: string
  receiver_name: string
  total: number
  delivered: number
  missing: number
  short_delivered: number
}

export interface ApiCustodyResponse {
  shipment_id: string
  timelines: Record<string, ApiScanEventOut[]>
  discrepancies: ApiDiscrepancyItem[]
  stop_summary: ApiCustodyStopSummary[]
}

export interface ApiCustomVehicleSpec {
  name: string
  length_cm: number
  width_cm: number
  height_cm: number
  max_payload_kg: number
}

export interface ApiShipmentSummary {
  id: string
  title: string
  vehicle_id: VehicleId
  vehicle_name: string
  status: string
  alignment_locked: boolean
  assigned_sender_uid?: string | null
  assigned_receiver_uid?: string | null
  total_stops?: number
  container_count?: number
  custom_vehicle?: ApiCustomVehicleSpec | null
  stops_config?: ApiStopConfigItem[]
  created_at: string
  package_count: number
  stop_counts: Record<string, number>
}

export interface ApiShipmentDetail {
  id: string
  title: string
  vehicle_id: VehicleId
  status: string
  alignment_locked: boolean
  assigned_sender_uid?: string | null
  assigned_receiver_uid?: string | null
  total_stops?: number
  container_count?: number
  custom_vehicle?: ApiCustomVehicleSpec | null
  stops_config?: ApiStopConfigItem[]
  created_at: string
  packages: ApiPackageOut[]
  scan_events: ApiScanEventOut[]
}

export interface FinalizeBoxPayload {
  package_id: string
  container_index?: number
  load_step: number
  pos_x: number
  pos_y: number
  pos_z: number
  rot_l: number
  rot_w: number
  rot_h: number
}

export interface ApiOptimizePlacedBox {
  id: string
  description: string
  stop_number: StopNumber
  sender_id: string
  sender_name: string
  receiver_id: string
  receiver_name: string
  length_cm: number
  width_cm: number
  height_cm: number
  weight_kg: number
  fragile: boolean
  keep_upright: boolean
  stackable: boolean
  container_index?: number
  pos_x: number
  pos_y: number
  pos_z: number
  rot_w: number
  rot_h: number
  rot_l: number
  load_step: number
}

export interface ApiOptimizeUnplacedBox {
  id: string
  description: string
  reason: string
}

export interface ApiOptimizeMetrics {
  volume_utilization_pct: number
  total_weight_kg: number
  remaining_payload_kg: number
  max_payload_kg: number
  placed_count: number
  unplaced_count: number
  cg_x: number
  cg_y: number
  cg_z: number
  front_axle_pct: number
  rear_axle_pct: number
  warnings: string[]
}

export interface ApiContainerPlan {
  container_index: number
  vehicle_id: VehicleId
  vehicle_name: string
  placed: ApiOptimizePlacedBox[]
  unplaced: ApiOptimizeUnplacedBox[]
  metrics: ApiOptimizeMetrics
}

export interface ApiOptimizeResponse {
  vehicle_id: VehicleId
  container_count?: number
  placed: ApiOptimizePlacedBox[]
  unplaced: ApiOptimizeUnplacedBox[]
  metrics: ApiOptimizeMetrics
  containers?: ApiContainerPlan[]
}

export interface ApiFinalizeAlignmentResponse {
  status: string
  qr_generated_count: number
  shipment_id: string
  finalized_at: string
  alignment_locked: boolean
  finalized_count: number
  packages: ApiPackageOut[]
}

export interface ApiVerifyScanResponse {
  ok: boolean
  tone: 'emerald' | 'amber' | 'red'
  headline: string
  detail: string
  package_id: string | null
  package: ApiPackageOut | null
  scan_event: ApiScanEventOut
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 65_000
const HEALTH_RETRY_DELAY_MS = 2_000

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  if (init?.signal) {
    return fetch(url, init)
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    window.clearTimeout(timer)
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (currentJwtToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${currentJwtToken}`)
  }
  let res: Response
  try {
    res = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(
        `Request timed out waiting for ${API_BASE_URL}. The server may still be waking up — please retry.`,
        504,
      )
    }
    throw new ApiError(
      `Network or CORS error reaching ${API_BASE_URL}. Verify the backend service is running and allows this origin.`,
      0,
    )
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const data = (await res.json()) as { detail?: string }
      if (data?.detail) detail = data.detail
    } catch {
      // ignore non-json body
    }
    throw new ApiError(detail, res.status)
  }
  return (await res.json()) as T
}

export async function loginApi(identifier: string, password: string): Promise<ApiAuthResponse> {
  const res = await requestJson<ApiAuthResponse>('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  })
  setAuthToken(res.access_token)
  return res
}

export async function registerApi(payload: {
  name: string
  password: string
  organization?: string
  email?: string
  role?: AuthUser['role']
}): Promise<ApiAuthResponse> {
  const res = await requestJson<ApiAuthResponse>('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  setAuthToken(res.access_token)
  return res
}

export async function bindEmailApi(email: string): Promise<ApiAuthResponse> {
  const res = await requestJson<ApiAuthResponse>('/api/auth/bind-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  setAuthToken(res.access_token)
  return res
}

export async function bindGoogleApi(idToken: string): Promise<ApiAuthResponse> {
  const res = await requestJson<ApiAuthResponse>('/api/auth/bind-google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id_token: idToken }),
  })
  setAuthToken(res.access_token)
  return res
}

export async function fetchCurrentUserApi(): Promise<AuthUser> {
  const maxAttempts = 2
  let lastErr: unknown = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await requestJson<AuthUser>('/api/auth/me')
    } catch (err) {
      lastErr = err
      const isTransient = !(err instanceof ApiError) || err.status === 0 || err.status >= 500
      if (!isTransient || attempt >= maxAttempts) {
        throw err
      }
      await new Promise((resolve) => window.setTimeout(resolve, HEALTH_RETRY_DELAY_MS))
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to restore user session')
}

export async function fetchGoogleConfigApi(): Promise<{
  configured: boolean
  google_client_id: string
}> {
  return requestJson<{ configured: boolean; google_client_id: string }>(
    '/api/auth/google-config',
  )
}

export async function googleAuthApi(payload: {
  id_token: string
  role?: AuthUser['role']
  organization?: string
}): Promise<ApiAuthResponse> {
  const res = await requestJson<ApiAuthResponse>('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  setAuthToken(res.access_token)
  return res
}

export async function lookupUserByUidApi(uid: string): Promise<UserLookupResult> {
  return requestJson<UserLookupResult>(
    `/api/users/lookup/${encodeURIComponent(uid.trim())}`,
  )
}

export async function checkBackendHealth(): Promise<ApiHealthResponse> {
  const maxAttempts = 2
  let lastError: unknown = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await requestJson<ApiHealthResponse>('/api/health')
    } catch (err) {
      lastError = err
      const isTransientColdStart =
        !(err instanceof ApiError) || err.status >= 500
      if (!isTransientColdStart || attempt >= maxAttempts) {
        throw err
      }
      await new Promise((resolve) =>
        window.setTimeout(resolve, HEALTH_RETRY_DELAY_MS),
      )
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Backend health check failed')
}

export async function fetchShipments(): Promise<ApiShipmentSummary[]> {
  return requestJson<ApiShipmentSummary[]>('/api/shipments')
}

export async function createShipmentApi(
  title: string,
  vehicleId: VehicleId,
  assignedSenderUid?: string | null,
  assignedReceiverUid?: string | null,
  totalStops = 1,
  stopsConfig?: StopConfig[],
): Promise<ApiShipmentSummary> {
  return requestJson<ApiShipmentSummary>('/api/shipments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      vehicle_id: vehicleId,
      total_stops: Math.max(1, totalStops),
      ...(stopsConfig
        ? {
            stops_config: stopsConfig.map((s) => ({
              stop_number: s.stopNumber,
              city: s.city,
              ...(s.receiverUid ? { receiver_uid: s.receiverUid } : {}),
            })),
          }
        : {}),
      ...(assignedSenderUid ? { assigned_sender_uid: assignedSenderUid } : {}),
      ...(assignedReceiverUid ? { assigned_receiver_uid: assignedReceiverUid } : {}),
    }),
  })
}

export async function updateShipmentStopsApi(
  shipmentId: string,
  totalStops: number,
  stopsConfig: StopConfig[],
): Promise<ApiShipmentSummary> {
  return requestJson<ApiShipmentSummary>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/stops`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        total_stops: Math.max(1, totalStops),
        stops_config: stopsConfig.map((s) => ({
          stop_number: s.stopNumber,
          city: s.city,
          ...(s.receiverUid ? { receiver_uid: s.receiverUid } : {}),
        })),
      }),
    },
  )
}

export async function fetchShipmentDetail(shipmentId: string): Promise<ApiShipmentDetail> {
  return requestJson<ApiShipmentDetail>(
    `/api/shipments/${encodeURIComponent(shipmentId)}`,
  )
}

export async function parseCargoText(rawText: string): Promise<ApiCargoParseResponse> {
  return requestJson<ApiCargoParseResponse>('/api/cargo/parse-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw_text: rawText }),
  })
}

export async function parseCargoFile(file: File): Promise<ApiCargoParseResponse> {
  const form = new FormData()
  form.append('file', file)
  return requestJson<ApiCargoParseResponse>('/api/cargo/parse-file', {
    method: 'POST',
    body: form,
  })
}

export async function bulkCreatePackages(
  shipmentId: string,
  rows: CargoDraftRow[],
): Promise<{ created_count: number; alignment_locked: boolean; packages: ApiPackageOut[] }> {
  return requestJson<{
    created_count: number
    alignment_locked: boolean
    packages: ApiPackageOut[]
  }>(`/api/shipments/${encodeURIComponent(shipmentId)}/packages/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rows: rows.map((r) => ({
        description: r.description,
        quantity: r.qty,
        length_cm: r.lengthCm,
        width_cm: r.widthCm,
        height_cm: r.heightCm,
        weight_kg: r.weightKg,
        stop_number: r.stopNumber,
        sender_id: r.senderId,
        ...(r.assignedSenderUid ? { assigned_sender_uid: r.assignedSenderUid } : {}),
        ...(r.assignedReceiverUid ? { assigned_receiver_uid: r.assignedReceiverUid } : {}),
        fragile: r.fragile,
        keep_upright: r.keepUpright,
        stackable: r.stackable,
      })),
    }),
  })
}

export async function optimizeShipmentApi(
  shipmentId: string,
  vehicleId: VehicleId,
  packagesOverride?: Array<{
    id: string
    description: string
    stop_number: StopNumber
    length_cm: number
    width_cm: number
    height_cm: number
    weight_kg: number
    fragile: boolean
    keep_upright: boolean
    stackable: boolean
    sender_id: string
    sender_name: string
    receiver_id: string
    receiver_name: string
  }>,
  minContainers = 1,
  customVehicle?: CustomVehicleSpec | null,
): Promise<ApiOptimizeResponse> {
  return requestJson<ApiOptimizeResponse>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/optimize`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicle_id: customVehicle ? 'custom' : vehicleId,
        min_containers: Math.max(1, minContainers),
        ...(customVehicle
          ? {
              custom_vehicle: {
                name: customVehicle.name.trim() || 'Custom Container',
                length_cm: customVehicle.lengthCm,
                width_cm: customVehicle.widthCm,
                height_cm: customVehicle.heightCm,
                max_payload_kg: customVehicle.maxPayloadKg,
              },
            }
          : {}),
        ...(packagesOverride ? { packages: packagesOverride } : {}),
      }),
    },
  )
}

export async function finalizeAlignmentApi(
  shipmentId: string,
  vehicleId: VehicleId,
  placedBoxes: FinalizeBoxPayload[],
  assignedSenderUid?: string | null,
  assignedReceiverUid?: string | null,
  containerCount = 1,
  customVehicle?: CustomVehicleSpec | null,
): Promise<ApiFinalizeAlignmentResponse> {
  return requestJson<ApiFinalizeAlignmentResponse>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/finalize-alignment`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicle_id: customVehicle ? 'custom' : vehicleId,
        container_count: Math.max(1, containerCount),
        ...(customVehicle
          ? {
              custom_vehicle: {
                name: customVehicle.name.trim() || 'Custom Container',
                length_cm: customVehicle.lengthCm,
                width_cm: customVehicle.widthCm,
                height_cm: customVehicle.heightCm,
                max_payload_kg: customVehicle.maxPayloadKg,
              },
            }
          : {}),
        placed_boxes: placedBoxes,
        ...(assignedSenderUid ? { assigned_sender_uid: assignedSenderUid } : {}),
        ...(assignedReceiverUid ? { assigned_receiver_uid: assignedReceiverUid } : {}),
      }),
    },
  )
}

export async function unlockAlignmentApi(
  shipmentId: string,
): Promise<{ shipment_id: string; alignment_locked: boolean }> {
  return requestJson<{ shipment_id: string; alignment_locked: boolean }>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/unlock-alignment`,
    { method: 'POST' },
  )
}

export async function verifyQrScanApi(
  shipmentId: string,
  payload: {
    qr_token_or_id: string
    checkpoint: CheckpointStage
    simulation_kind:
      | 'valid'
      | 'duplicate'
      | 'wrong_stop'
      | 'unexpected'
      | 'invalid_signature'
      | 'manual'
  },
): Promise<ApiVerifyScanResponse> {
  return requestJson<ApiVerifyScanResponse>('/api/scans/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      shipment_id: shipmentId,
      qr_token_or_id: payload.qr_token_or_id,
      checkpoint: payload.checkpoint,
      simulation_kind: payload.simulation_kind,
    }),
  })
}

export async function fetchCustodyApi(shipmentId: string): Promise<ApiCustodyResponse> {
  return requestJson<ApiCustodyResponse>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/custody`,
  )
}

export async function updateDiscrepancyReviewApi(
  eventId: string,
  reviewStatus: DiscrepancyStatus,
): Promise<{ event_id: string; review_status: DiscrepancyStatus }> {
  return requestJson<{ event_id: string; review_status: DiscrepancyStatus }>(
    `/api/discrepancies/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ review_status: reviewStatus }),
    },
  )
}

export interface ApiVehicleRecommendation {
  vehicle_id: VehicleId
  vehicle_name: string
  length_cm: number
  width_cm: number
  height_cm: number
  max_payload_kg: number
  fits_all: boolean
  recommended: boolean
  placed_count: number
  unplaced_count: number
  volume_utilization_pct: number
  payload_utilization_pct: number
  total_weight_kg: number
  warnings: string[]
}

export async function recommendVehicleApi(
  shipmentId: string,
  packagesOverride?: Array<{
    id: string
    description: string
    stop_number: StopNumber
    length_cm: number
    width_cm: number
    height_cm: number
    weight_kg: number
    fragile: boolean
    keep_upright: boolean
    stackable: boolean
    sender_id: string
    sender_name: string
    receiver_id: string
    receiver_name: string
  }>,
): Promise<ApiVehicleRecommendation[]> {
  return requestJson<ApiVehicleRecommendation[]>(
    `/api/shipments/${encodeURIComponent(shipmentId)}/recommend-vehicle`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packagesOverride ? { packages: packagesOverride } : {}),
    },
  )
}

export async function downloadShipmentCsvApi(
  shipmentId: string,
  kind: 'manifest' | 'audit',
): Promise<void> {
  const endpoint =
    kind === 'manifest'
      ? `/api/shipments/${encodeURIComponent(shipmentId)}/export/manifest-csv`
      : `/api/shipments/${encodeURIComponent(shipmentId)}/export/audit-csv`
  const headers = new Headers()
  if (currentJwtToken) {
    headers.set('Authorization', `Bearer ${currentJwtToken}`)
  }
  const res = await fetch(`${API_BASE_URL}${endpoint}`, { headers })
  if (!res.ok) {
    let detail = `Export failed (${res.status})`
    try {
      const data = (await res.json()) as { detail?: string }
      if (data?.detail) detail = data.detail
    } catch {
      // ignore non-json error
    }
    throw new ApiError(detail, res.status)
  }
  const blob = await res.blob()
  const filename =
    kind === 'manifest'
      ? `${shipmentId}_manifest.csv`
      : `${shipmentId}_audit_log.csv`
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export async function deletePackageApi(packageId: string): Promise<void> {
  await requestJson<{ deleted?: string }>(
    `/api/packages/${encodeURIComponent(packageId)}`,
    { method: 'DELETE' },
  )
}

export function getPackageQrPngUrl(packageId: string): string {
  return `${API_BASE_URL}/api/packages/${encodeURIComponent(packageId)}/qr`
}

export function mapApiShipmentSummary(s: ApiShipmentSummary): ShipmentSummary {
  const titleParts = s.title.split('·')
  const routeSegment = titleParts.length > 1 ? titleParts.slice(1).join('·').trim() : s.title
  const originPart = routeSegment.split('→')[0]?.trim() || 'Origin Hub'
  const totalStops = Math.max(1, s.total_stops || s.stops_config?.length || 1)
  const stopsConfig: StopConfig[] =
    s.stops_config && s.stops_config.length > 0
      ? s.stops_config.map((c) => ({
          stopNumber: c.stop_number,
          city: c.city || `Stop ${c.stop_number}`,
          receiverUid: c.receiver_uid ?? null,
        }))
      : Array.from({ length: totalStops }, (_, i) => ({
          stopNumber: i + 1,
          city: `Stop ${i + 1}`,
          receiverUid: null,
        }))

  return {
    id: s.id,
    routeLabel: `${s.title} (${s.package_count} pkgs)`,
    origin: originPart,
    stops: stopsConfig.map((c) => c.city),
    totalStops: stopsConfig.length,
    containerCount: Math.max(1, s.container_count || 1),
    stopsConfig,
    vehicleId: s.vehicle_id,
    customVehicle: s.custom_vehicle
      ? {
          name: s.custom_vehicle.name,
          lengthCm: s.custom_vehicle.length_cm,
          widthCm: s.custom_vehicle.width_cm,
          heightCm: s.custom_vehicle.height_cm,
          maxPayloadKg: s.custom_vehicle.max_payload_kg,
        }
      : null,
    alignmentLocked: s.alignment_locked,
    assignedSenderUid: s.assigned_sender_uid ?? null,
    assignedReceiverUid: s.assigned_receiver_uid ?? null,
    dispatchDate: s.created_at.slice(0, 10),
    driverName: 'Assigned Transporter',
    vehiclePlate: s.vehicle_name || s.vehicle_id,
    packageCount: s.package_count,
  }
}

export function mapApiPackageToCargo(p: ApiPackageOut): CargoPackage {
  const stopNum = Math.max(1, Number(p?.stop_number ?? 1) || 1)
  return {
    id: String(p?.id ?? ''),
    qrToken: p?.qr_token ?? null,
    senderId: String(p?.sender_id ?? ''),
    senderName: String(p?.sender_name ?? 'Origin Shipper'),
    receiverId: String(p?.receiver_id ?? ''),
    receiverName: String(p?.receiver_name ?? 'Unassigned / Cargo'),
    assignedSenderUid: p?.assigned_sender_uid ?? null,
    assignedReceiverUid: p?.assigned_receiver_uid ?? null,
    stopNumber: stopNum,
    description: String(p?.description ?? 'Cargo Package'),
    lengthCm: Number(p?.length_cm ?? 0) || 0,
    widthCm: Number(p?.width_cm ?? 0) || 0,
    heightCm: Number(p?.height_cm ?? 0) || 0,
    weightKg: Number(p?.weight_kg ?? 0) || 0,
    fragile: Boolean(p?.fragile),
    keepUpright: Boolean(p?.keep_upright),
    stackable: p?.stackable !== undefined ? Boolean(p.stackable) : true,
    status: p?.status ?? 'expected',
    containerIndex: Math.max(1, Number(p?.container_index ?? 1) || 1),
    loadStep: p?.load_step ?? 1,
    isPlaced: p?.load_step !== null && p?.load_step !== undefined,
    rotatedDims:
      Number(p?.rot_w ?? 0) > 0 &&
      Number(p?.rot_h ?? 0) > 0 &&
      Number(p?.rot_l ?? 0) > 0
        ? { w: p.rot_w, h: p.rot_h, l: p.rot_l }
        : undefined,
    coordinates: {
      x: Number(p?.pos_x ?? 0) || 0,
      y: Number(p?.pos_y ?? 0) || 0,
      z: Number(p?.pos_z ?? 0) || 0,
    },
    lastScannedAt: p?.last_scanned_at ?? undefined,
  }
}

export function mapApiScanEvent(ev: ApiScanEventOut): ScanEvent {
  const validRole = (
    ['Sender', 'Warehouse', 'Transporter', 'Receiver'].includes(ev?.actor_role ?? '')
      ? ev.actor_role
      : 'Warehouse'
  ) as ScanEvent['actorRole']
  return {
    id: String(ev?.id ?? ''),
    packageId: String(ev?.package_id ?? ''),
    qrToken: String(ev?.qr_token ?? ev?.package_id ?? ''),
    timestamp: String(ev?.timestamp ?? ''),
    checkpoint: (ev?.checkpoint ?? 'loaded') as CheckpointStage,
    actorName: String(ev?.actor_name ?? 'Operator'),
    actorRole: validRole,
    location: String(ev?.location ?? 'Hub'),
    result: ev?.status ?? 'verified',
    reviewStatus: ev?.review_status,
    note: String(ev?.note ?? ''),
  }
}

export function mapApiDiscrepancy(d: ApiDiscrepancyItem): DiscrepancyAlert {
  return {
    id: String(d?.id ?? ''),
    eventId: String(d?.event_id ?? ''),
    type: d?.type ?? 'unexpected_qr',
    severity: d?.severity ?? 'warning',
    status: d?.status ?? 'open',
    packageId: String(d?.package_id ?? ''),
    qrToken: String(d?.qr_token ?? d?.package_id ?? ''),
    title: String(d?.title ?? 'Custody Discrepancy'),
    description: String(d?.description ?? ''),
    senderName: String(d?.sender_name ?? 'Origin Shipper'),
    receiverName: String(d?.receiver_name ?? 'Unassigned / Cargo'),
    expectedStop: d?.expected_stop ?? undefined,
    actualCheckpoint: (d?.actual_checkpoint ?? 'loaded') as CheckpointStage,
    reportedAt: String(d?.reported_at ?? ''),
    reportedBy: String(d?.reported_by ?? 'Operator'),
  }
}

export function mapExtractedToDraftRows(
  res: ApiCargoParseResponse,
  source: 'ai' | 'upload',
): CargoDraftRow[] {
  const badgeLabel = res.parser_used.toLowerCase().includes('gemini')
    ? 'Gemini AI'
    : res.parser_used.toLowerCase().includes('excel')
      ? 'Excel Parser'
      : res.parser_used.toLowerCase().includes('csv')
        ? 'CSV Parser'
        : res.parser_used

  return res.packages.map((pkg, idx) => {
    return {
      tempId: `${source.toUpperCase()}-${Date.now()}-${idx}`,
      description: pkg.description,
      qty: Math.max(0, pkg.quantity || 0),
      lengthCm: pkg.length_cm,
      widthCm: pkg.width_cm,
      heightCm: pkg.height_cm,
      weightKg: pkg.weight_kg,
      destination: pkg.destination,
      stopNumber: pkg.stop_number || 0,
      senderId: '',
      fragile: pkg.fragile,
      keepUpright: pkg.keep_upright,
      stackable: pkg.stackable,
      source,
      parserSource: badgeLabel,
      missingFields: pkg.missing_fields ?? [],
    }
  })
}
