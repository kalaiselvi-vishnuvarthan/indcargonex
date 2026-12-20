import React, { useEffect, useRef, useState } from 'react'
import { Truck, X } from 'lucide-react'
import { getStopColorHex, VEHICLE_PRESETS } from '../../data/mockData'
import type { ShipmentSummary, StopConfig, VehicleId } from '../../types/cargo'

interface NewShipmentModalProps {
  open: boolean
  onClose: () => void
  onCreate: (shipment: ShipmentSummary) => void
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

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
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
    onCreate(newShipment)
    setOrigin('')
    setTotalStops(1)
    setStopRows([{ stopNumber: 1, city: '', receiverUid: '' }])
    setDriverName('')
    setVehiclePlate('')
    setSenderUid('')
    onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="new-shipment-title"
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
      onClose={onClose}
      className="m-auto w-full max-w-xl rounded-lg border border-[#E2E8F0] bg-white p-0 text-[#0F172A]"
    >
      <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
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
          onClick={onClose}
          aria-label="Close modal"
          className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="max-h-[80vh] space-y-4 overflow-y-auto p-6">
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
              className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F172A]"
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
              className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-sm font-semibold text-[#0F172A] tabular-nums focus:border-[#0F172A]"
            />
          </div>
        </div>

        {/* Dynamic Stops List */}
        <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold tracking-wider text-[#475569] uppercase">
            <span>Delivery Stops (1 = Unload 1st · {totalStops} = Deepest Cab Zone)</span>
            <span className="font-mono text-[#64748B] tabular-nums">{totalStops} stop{totalStops > 1 ? 's' : ''}</span>
          </div>
          <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
            {stopRows.map((row) => (
              <div
                key={row.stopNumber}
                className="grid grid-cols-1 gap-2 rounded-md border border-[#E2E8F0] bg-white p-2 sm:grid-cols-12 sm:items-center"
              >
                <div className="flex items-center gap-1.5 sm:col-span-3">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: getStopColorHex(row.stopNumber) }}
                  />
                  <span className="font-mono text-xs font-semibold text-[#0F172A]">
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
                    className="w-full rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <input
                    type="text"
                    maxLength={10}
                    aria-label={`Stop ${row.stopNumber} receiver UID`}
                    placeholder="Receiver UID (opt)"
                    value={row.receiverUid || ''}
                    onChange={(e) =>
                      updateStopRow(row.stopNumber, 'receiverUid', e.target.value)
                    }
                    className="w-full rounded border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums"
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
              className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A]"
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
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 font-mono text-xs text-[#0F172A] tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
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
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#0F172A]"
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
              onChange={(e) => setVehiclePlate(e.target.value)}
              className="w-full rounded-md border border-[#CBD5E1] font-mono text-xs text-[#0F172A] uppercase"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
          >
            Create Shipment
          </button>
        </div>
      </form>
    </dialog>
  )
}
