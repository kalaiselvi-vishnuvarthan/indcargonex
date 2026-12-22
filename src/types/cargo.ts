export type NavScreen =
  | 'overview'
  | 'network-overview'
  | 'load-studio'
  | 'cross-docking'
  | 'qr-verification'
  | 'custody-alerts'
  | 'reports-labels'

export type UserRole = 'Sender' | 'Warehouse' | 'Transporter' | 'Receiver'

export type StopNumber = number

export type PackageStatus =
  | 'expected'
  | 'collected'
  | 'loaded'
  | 'in_transit'
  | 'delivered'
  | 'missing'
  | 'unexpected'
  | 'damaged'

export type CheckpointStage =
  | 'depart'
  | 'collection'
  | 'collected'
  | 'warehouse_in'
  | 'loaded'
  | 'transit'
  | 'unloaded'
  | 'received'
  | 'delivered'

export type VehicleId = 'tata-ace' | 'eicher-14ft' | 'container-20ft' | 'custom'

export interface CustomVehicleSpec {
  name: string
  lengthCm: number
  widthCm: number
  heightCm: number
  maxPayloadKg: number
}

export interface VehiclePreset {
  id: VehicleId
  name: string
  code: string
  lengthCm: number // Z-axis (Cab -> Rear Door)
  widthCm: number  // X-axis (Left -> Right)
  heightCm: number // Y-axis (Floor -> Roof)
  maxPayloadKg: number
  axleBaseCm: number
}

export interface SenderOrg {
  id: string
  name: string
  city: string
  code: string
}

export interface ReceiverStop {
  id: string
  stopNumber: StopNumber
  name: string
  city: string
  zoneLabel: string
  colorHex: string
}

export interface CargoCoordinates {
  x: number // cm from left wall
  y: number // cm from floor
  z: number // cm from cab bulkhead (0 = cab, lengthCm = rear door)
}

export interface CargoPackage {
  id: string // e.g. PKG-001
  qrToken: string | null // e.g. ICN-8F4A-001 (null until alignment finalized)
  senderId: string
  senderName: string
  receiverId: string
  receiverName: string
  assignedSenderUid?: string | null
  assignedReceiverUid?: string | null
  stopNumber: StopNumber
  description: string
  lengthCm: number
  widthCm: number
  heightCm: number
  weightKg: number
  fragile: boolean
  keepUpright: boolean
  stackable: boolean
  status: PackageStatus
  containerIndex?: number
  loadStep: number // 1..N
  isPlaced?: boolean
  rotatedDims?: { w: number; h: number; l: number }
  coordinates: CargoCoordinates
  lastScannedAt?: string
}

export interface ScanEvent {
  id: string
  packageId: string
  qrToken: string
  timestamp: string
  checkpoint: CheckpointStage
  actorName: string
  actorRole: UserRole
  location: string
  result:
    | 'verified'
    | 'duplicate'
    | 'wrong_stop'
    | 'unexpected'
    | 'missing_flag'
    | 'invalid_signature'
    | 'unauthorized_sender'
    | 'unauthorized_receiver'
  reviewStatus?: DiscrepancyStatus
  note: string
}

export type DiscrepancySeverity = 'critical' | 'warning'
export type DiscrepancyType =
  | 'missing_package'
  | 'wrong_stop_scan'
  | 'duplicate_scan'
  | 'unexpected_qr'
  | 'invalid_signature'
  | 'unauthorized_sender'
  | 'unauthorized_receiver'
export type DiscrepancyStatus = 'open' | 'under_review' | 'resolved'

export interface DiscrepancyAlert {
  id: string
  eventId?: string
  type: DiscrepancyType
  severity: DiscrepancySeverity
  status: DiscrepancyStatus
  packageId: string
  qrToken: string
  title: string
  description: string
  senderName: string
  receiverName: string
  expectedStop?: StopNumber
  actualCheckpoint: CheckpointStage
  reportedAt: string
  reportedBy: string
}

export interface CargoDraftRow {
  tempId: string
  description: string
  qty: number
  lengthCm: number
  widthCm: number
  heightCm: number
  weightKg: number
  destination?: string
  stopNumber: StopNumber
  senderId: string
  assignedSenderUid?: string | null
  assignedReceiverUid?: string | null
  fragile: boolean
  keepUpright: boolean
  stackable: boolean
  source: 'ai' | 'upload' | 'manual'
  parserSource?: string
  missingFields?: string[]
}

export interface BackendHealth {
  connected: boolean
  database?: string
  geminiConfigured: boolean
  checked: boolean
}

export interface AuthUser {
  id: string
  uid: string
  name: string
  email: string | null
  organization: string
  role: 'member' | 'sender' | 'warehouse' | 'transporter' | 'receiver'
  auth_provider?: string
  email_verified?: boolean
  created_at?: string | null
}

export interface UserLookupResult {
  uid: string
  name: string
  organization: string
  role: string
}

export interface StopConfig {
  stopNumber: number
  city: string
  receiverUid?: string | null
}

export interface ShipmentSummary {
  id: string
  routeLabel: string
  origin: string
  stops: string[]
  totalStops: number
  containerCount?: number
  stopsConfig: StopConfig[]
  vehicleId: VehicleId
  customVehicle?: CustomVehicleSpec | null
  alignmentLocked: boolean
  assignedSenderUid?: string | null
  assignedReceiverUid?: string | null
  dispatchDate: string
  driverName: string
  vehiclePlate: string
  packageCount?: number
}

export interface RolePersona {
  role: UserRole
  personName: string
  organization: string
  badgeLabel: string
  primaryHint: string
}

export interface PlacementResult {
  placed: Array<CargoPackage & { placedCoords: CargoCoordinates; containerIndex?: number }>
  unplaced: Array<{ pkg: CargoPackage; reason: string }>
  containerCount?: number
  volumeUsedCm3: number
  volumeUtilizationPct: number
  totalWeightKg: number
  payloadUtilizationPct: number
  centerOfGravity: { x: number; y: number; z: number }
  frontAxlePct: number
  rearAxlePct: number
  cgStatus: 'Balanced CG' | 'Front Heavy' | 'Rear Heavy' | 'Overweight'
}
