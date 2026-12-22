import type { LocationBeacon } from '../types/network'

export interface ExternalTelemetryProvider {
  id: string
  name: string
  source: 'ais_vessel' | 'external_gps'
  subscribe: (
    containerId: string,
    emitBeacon: (beacon: LocationBeacon) => void,
  ) => () => void
}

const registeredProviders = new Map<string, ExternalTelemetryProvider>()
const registryListeners = new Set<() => void>()

/**
 * Plug-in hook for real AIS vessel feeds or truck telematics GPS providers.
 * UI components consume beacons uniformly through `useContainerNetwork`.
 */
export function registerExternalTelemetryProvider(
  provider: ExternalTelemetryProvider,
): () => void {
  registeredProviders.set(provider.id, provider)
  registryListeners.forEach((fn) => fn())
  return () => {
    registeredProviders.delete(provider.id)
    registryListeners.forEach((fn) => fn())
  }
}

export function getExternalTelemetryProviders(): ExternalTelemetryProvider[] {
  return Array.from(registeredProviders.values())
}

export function subscribeTelemetryRegistry(listener: () => void): () => void {
  registryListeners.add(listener)
  return () => {
    registryListeners.delete(listener)
  }
}
