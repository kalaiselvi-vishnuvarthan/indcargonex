import type { VehiclePreset } from './cargo'

export type TransportMode = 'sea' | 'land_truck' | 'land_rail'

export type NetworkRole = 'Dispatcher' | 'Loader' | 'Driver' | 'Receiver'

export type ContainerSizeType = '20ft' | '40ft' | '40ft_HC'

export interface RouteLeg {
  id: string
  mode: TransportMode
  from: string
  to: string
  label?: string
}

export interface LocationBeacon {
  lat: number
  lng: number
  mode: TransportMode
  source: 'manual' | 'simulated' | 'browser_gps' | 'external_gps' | 'ais_vessel'
  heading?: number
  speedKnotsOrKmh?: number
  updatedAt: string
  label?: string
}

export interface AuditEntry {
  id: string
  timestamp: string
  role: NetworkRole
  action: string
  details?: string
}

export interface NetworkCargoItem {
  id: string
  description: string
  stopNumber: number
  lengthCm: number
  widthCm: number
  heightCm: number
  weightKg: number
  fragile: boolean
  keepUpright: boolean
  stackable: boolean
  senderId: string
  senderName: string
  receiverId: string
  qrToken: string
  flaggedReason?: string
}

export interface ContainerNode {
  id: string
  name: string
  containerType: ContainerSizeType
  status: 'planning' | 'loading' | 'sealed' | 'in_transit' | 'delivered'
  origin: string
  destination: string
  stops?: string[]
  legs: RouteLeg[]
  activeLegIndex: number
  items: NetworkCargoItem[]
  qrVerifiedIds: string[]
  flaggedIssues: string[]
  isSealed: boolean
  sealId?: string
  tamperWarning?: string
  location?: LocationBeacon
  liveBroadcast?: boolean
  locationSourceMode?: 'simulated' | 'browser_gps' | 'manual'
  auditLog: AuditEntry[]
}

export const CONTAINER_TYPE_SPECS: Record<ContainerSizeType, VehiclePreset> = {
  '20ft': {
    id: 'container-20ft',
    name: '20ft ISO Sea Container',
    code: 'ISO-20F',
    lengthCm: 590,
    widthCm: 235,
    heightCm: 239,
    maxPayloadKg: 21700,
    axleBaseCm: 480,
  },
  '40ft': {
    id: 'custom',
    name: '40ft ISO Sea Container',
    code: 'ISO-40F',
    lengthCm: 1203,
    widthCm: 235,
    heightCm: 239,
    maxPayloadKg: 26680,
    axleBaseCm: 920,
  },
  '40ft_HC': {
    id: 'custom',
    name: '40ft High-Cube Sea Container',
    code: 'ISO-40HC',
    lengthCm: 1203,
    widthCm: 235,
    heightCm: 269,
    maxPayloadKg: 26460,
    axleBaseCm: 920,
  },
}
