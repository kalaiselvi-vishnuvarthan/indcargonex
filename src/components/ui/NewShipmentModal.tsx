import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, Truck, X } from 'lucide-react'
import { getStopColorHex, VEHICLE_PRESETS } from '../../data/mockData'
import type { ShipmentSummary, StopConfig, VehicleId } from '../../types/cargo'

interface NewShipmentModalProps {
  open: boolean
  onClose: () => void
  onCreate: (shipment: ShipmentSummary) => Promise<void>
}

export const NewShipmentModal: React.FC<NewShipmentModalProps> = ({
  open,
  onClose,
  onCreate,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [origin, setOrigin] = useState('')
  const [totalStops, setTotalStops] = useState<number>(1)
  const [stopRows, setStopRows] = useState<StopConfig[]>([
    { stopNumber: 1, city: '', receiverUid: '' },
  ])
  const [vehicleId, setVehicleId] = useState<VehicleId>('eicher-14ft')
  const [driverName, setDriverName] = useState('')
  const [vehiclePlate, setVehiclePlate] = useState('')
  const [senderUid, setSenderUid] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [slowHint, setSlowHint] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setSubmitError(null)
      setSlowHint(false)
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleStopCountChange = (rawVal: number) => {
    const nextCount = Math.max(1, Math.min(20, Number.isFinite(rawVal) ? rawVal : 1))
    setTotalStops(nextCount)
    setStopRows((prev) =>
      Array.from({ length: nextCount }, (_, idx) => {
        const stopNum = idx + 1
        const existing = prev.find((r) => r.stopNumber === stopNum)
        return existing || { stopNumber: stopNum, city: '', receiverUid: '' }
      }),
    )
  }

  const updateStopRow = (stopNum: number, field: 'city' | 'receiverUid', val: string) => {
    setStopRows((prev) =>
      prev.map((row) =>
        row.stopNumber === stopNum
          ? {
              ...row,
              [field]:
                field === 'receiverUid' ? val.replace(/\D/g, '').slice(0, 10) : val,
            }
          : row,
      ),
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitError(null)
    setSubmitting(true)
    setSlowHint(false)

    const hintTimer = window.setTimeout(() => {
      setSlowHint(true)
    }, 4000)

    const normalizedStops: StopConfig[] = stopRows.map((r) => ({
      stopNumber: r.stopNumber,
      city: r.city.trim() || `Stop ${r.stopNumber}`,
      receiverUid: /^\d{10}$/.test((r.receiverUid || '').trim())
        ? (r.receiverUid || '').trim()
        : null,
    }))
    const stops = normalizedStops.map((s) => s.city)
    const firstReceiverUid = normalizedStops.find((s) => s.receiverUid)?.receiverUid ?? null

    const newShipment: ShipmentSummary = {
      id: '',
      routeLabel: `${origin.split(' ')[0]} → ${stops.join(' → ')}`,
      origin: origin.trim(),
      stops,
      totalStops: normalizedStops.length,
      stopsConfig: normalizedStops,
      vehicleId,
      alignmentLocked: false,
      assignedSenderUid: /^\d{10}$/.test(senderUid.trim()) ? senderUid.trim() : null,
      assignedReceiverUid: firstReceiverUid,
      dispatchDate: new Date().toISOString().slice(0, 10),
      driverName: driverName.trim(),
      vehiclePlate: vehiclePlate.trim().toUpperCase(),
    }

    try {
      await onCreate(newShipment)
      setOrigin('')
      setTotalStops(1)
      setStopRows([{ stopNumber: 1, city: '', receiverUid: '' }])
      setDriverName('')
      setVehiclePlate('')
      setSenderUid('')
      setSubmitError(null)
      onClose()
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Failed to create shipment. Check your connection and try again.',
      )
    } finally {
      window.clearTimeout(hintTimer)
      setSubmitting(false)
      setSlowHint(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="new-shipment-title"
      onCancel={(e) => {
        if (submitting) e.preventDefault()
      }}
      onClick={(e) => {
        if (!submitting && e.target === dialogRef.current) onClose()
      }}
      onClose={() => {
        if (!submitting) onClose()
      }}
      className="m-auto w-full max-w-2xl overflow-hidden rounded-lg border border-[#E2E8F0] bg-white p-0 text-[#0F172A]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex max-h-[85vh] flex-col">
        {/* Sticky Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-white px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC]">
              <Truck className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
            </div>
            <div>
              <h1 id="new-shipment-title" className="text-sm font-semibold text-[#0F172A]">
                Create New Shipment Manifest
              </h1>
              <p className="text-xs text-[#64748B]">
                Set total delivery stops (1..N), stop destinations, receiver UIDs, and vehicle
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#EF4444] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" strokeWidth={1.75} />
              <span>{submitError}</span>
            </div>
          )}

          {submitting && slowHint && (
            <div className="flex items-center gap-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#B45309]">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#F59E0B]" />
              <span>Waking up backend server...</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="shp-origin"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Origin Consolidation Hub *
              </label>
              <input
                id="shp-origin"
                name="origin"
                type="text"
                required
                placeholder="Origin hub / city"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-[#0F172A] focus:border-[#0F172A]"
              />
            </div>
            <div>
              <label
                htmlFor="shp-total-stops"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                How many stops? *
              </label>
              <input
                id="shp-total-stops"
                type="number"
                min={1}
                max={20}
                required
                value={totalStops}
                onChange={(e) => handleStopCountChange(Number(e.target.value))}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-sm font-semibold text-[#0F172A] tabular-nums focus:border-[#0F172A]"
              />
            </div>
          </div>

          {/* Dynamic Stops List */}
          <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wider text-[#475569] uppercase">
              <span>
                {totalStops === 1
                  ? 'DELIVERY STOP (1 = UNLOAD 1ST · SINGLE STOP)'
                  : `DELIVERY STOPS (1 = UNLOAD 1ST · ${totalStops} = DEEPEST CAB ZONE)`}
              </span>
              <span className="shrink-0 font-mono text-[#64748B] tabular-nums">
                {totalStops} stop{totalStops > 1 ? 's' : ''}
              </span>
            </div>
            <div className="space-y-2">
              {stopRows.map((row) => (
                <div
                  key={row.stopNumber}
                  className="grid grid-cols-1 gap-2 rounded-md border border-[#E2E8F0] bg-white p-2 sm:grid-cols-12 sm:items-center"
                >
                  <div className="flex items-center gap-1.5 sm:col-span-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: getStopColorHex(row.stopNumber) }}
                    />
                    <span className="font-mono text-xs font-semibold whitespace-nowrap text-[#0F172A]">
                      Stop #{row.stopNumber}
                    </span>
                  </div>
                  <div className="sm:col-span-5">
                    <input
                      type="text"
                      required
                      aria-label={`Stop ${row.stopNumber} destination city`}
                      placeholder={`Stop ${row.stopNumber} destination city`}
                      value={row.city}
                      onChange={(e) => updateStopRow(row.stopNumber, 'city', e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-[#0F172A]"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <input
                      type="text"
                      maxLength={10}
                      aria-label={`Stop ${row.stopNumber} receiver UID (optional)`}
                      placeholder="Receiver UID (Optional)"
                      value={row.receiverUid || ''}
                      onChange={(e) =>
                        updateStopRow(row.stopNumber, 'receiverUid', e.target.value)
                      }
                      className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-[#0F172A] tabular-nums"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="shp-vehicle"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Assigned Vehicle Preset
              </label>
              <select
                id="shp-vehicle"
                name="vehicleId"
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value as VehicleId)}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-xs text-[#0F172A]"
              >
                {VEHICLE_PRESETS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.lengthCm}×{v.widthCm}×{v.heightCm} cm · {v.maxPayloadKg.toLocaleString()} kg)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="shp-sender-uid"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Assign Sender UID (10-digit, optional)
              </label>
              <input
                id="shp-sender-uid"
                type="text"
                maxLength={10}
                placeholder="10-digit Sender UID"
                value={senderUid}
                onChange={(e) => setSenderUid(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-xs text-[#0F172A] tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="shp-driver"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Transporter / Driver Name
              </label>
              <input
                id="shp-driver"
                name="driverName"
                type="text"
                placeholder="Transporter name (optional)"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-xs text-[#0F172A]"
              />
            </div>
            <div>
              <label
                htmlFor="shp-plate"
                className="mb-1 block text-xs font-medium text-[#475569]"
              >
                Vehicle Registration
              </label>
              <input
                id="shp-plate"
                name="vehiclePlate"
                type="text"
                placeholder="Plate number (optional)"
                value={vehiclePlate}
                onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-xs text-[#0F172A] placeholder:font-sans placeholder:normal-case"
              />
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-white px-6 py-4">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {submitting ? 'Creating...' : 'Create Shipment'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
