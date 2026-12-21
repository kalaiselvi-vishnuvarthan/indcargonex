import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  Box,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Lock,
  Printer,
  ShieldAlert,
  X,
} from 'lucide-react'
import { StopBadge } from '../components/ui/Badges'
import { buildDynamicStopZones } from '../data/mockData'
import { ApiError, downloadShipmentCsvApi, getPackageQrPngUrl } from '../services/api'
import type {
  CargoPackage,
  DiscrepancyAlert,
  NavScreen,
  PlacementResult,
  ScanEvent,
  ShipmentSummary,
  StopNumber,
  VehiclePreset,
} from '../types/cargo'

interface ReportsLabelsPageProps {
  hasShipment: boolean
  shipment: ShipmentSummary
  packages: CargoPackage[]
  scanEvents: ScanEvent[]
  discrepancies: DiscrepancyAlert[]
  placement: PlacementResult
  activeVehicle: VehiclePreset
  alignmentLocked: boolean
  onNavigate: (screen: NavScreen) => void
}

export const ReportsLabelsPage: React.FC<ReportsLabelsPageProps> = ({
  hasShipment,
  shipment,
  packages,
  scanEvents,
  discrepancies,
  placement,
  activeVehicle,
  alignmentLocked,
  onNavigate,
}) => {
  const [labelStopFilter, setLabelStopFilter] = useState<'all' | StopNumber>('all')
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [printTarget, setPrintTarget] = useState<'labels' | 'report'>('labels')
  const [downloadingKind, setDownloadingKind] = useState<'manifest' | 'audit' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const reportDialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = reportDialogRef.current
    if (!d) return
    if (reportModalOpen && !d.open) d.showModal()
    else if (!reportModalOpen && d.open) d.close()
  }, [reportModalOpen])

  useEffect(() => {
    const handleAfterPrint = () => setPrintTarget('labels')
    window.addEventListener('afterprint', handleAfterPrint)
    return () => window.removeEventListener('afterprint', handleAfterPrint)
  }, [])

  const filteredLabels = useMemo(() => {
    const withQr = packages.filter((p) => Boolean(p.qrToken))
    if (labelStopFilter === 'all') return withQr
    return withQr.filter((p) => p.stopNumber === labelStopFilter)
  }, [packages, labelStopFilter])

  const handleDownloadCsv = async (kind: 'manifest' | 'audit') => {
    setDownloadingKind(kind)
    setExportError(null)
    try {
      await downloadShipmentCsvApi(shipment.id, kind)
    } catch (err) {
      setExportError(
        err instanceof ApiError
          ? err.message
          : 'Failed to export CSV from Turso backend.',
      )
    } finally {
      setDownloadingKind(null)
    }
  }

  const stopZoneBreakdown = useMemo(() => {
    const zones = buildDynamicStopZones(shipment.totalStops, shipment.stopsConfig, packages)
    return zones.map((stop) => {
      const items = packages.filter((p) => p.stopNumber === stop.stopNumber)
      const weight = items.reduce((s, p) => s + p.weightKg, 0)
      const volM3 = items.reduce(
        (s, p) => s + (p.lengthCm * p.widthCm * p.heightCm) / 1_000_000,
        0,
      )
      return { ...stop, count: items.length, weight, volM3 }
    })
  }, [shipment.totalStops, shipment.stopsConfig, packages])

  if (!hasShipment) {
    return (
      <div className="p-5 lg:p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
          <FileText className="mx-auto h-10 w-10 text-[#94A3B8]" strokeWidth={1.5} />
          <h2 className="mt-3 text-base font-semibold text-[#0F172A]">
            No Shipment Active for Reports & Labels
          </h2>
          <p className="mt-1 text-xs text-[#64748B]">
            Create a shipment and finalize its 3D container alignment in Load Studio to export CSVs and print UID-bound QR labels.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('load-studio')}
            className="mt-4 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            Go to Load Studio
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 p-5 lg:p-6">
      {exportError && (
        <div
          role="alert"
          className="no-print rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C]"
        >
          {exportError}
        </div>
      )}

      {/* Export & Print Cards Grid (Hidden on Print) */}
      <section
        aria-label="Export and optimization reports"
        className="no-print grid grid-cols-1 gap-5 md:grid-cols-3"
      >
        {/* Card 1 */}
        <div className="flex flex-col justify-between rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC]">
                <FileSpreadsheet className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
              </div>
              <span className="font-mono text-[11px] text-[#94A3B8]">CSV / MANIFEST</span>
            </div>
            <h2 className="mt-3 text-sm font-semibold text-[#0F172A]">
              Shipment Manifest (CSV/PDF)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
              Export all {packages.length} packages with dimensions, weights, stop assignments, QR tokens, and loading steps.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 pt-3 border-t border-[#F1F5F9]">
            <button
              type="button"
              disabled={downloadingKind !== null}
              onClick={() => void handleDownloadCsv('manifest')}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              {downloadingKind === 'manifest' ? 'Downloading...' : 'Download Manifest CSV'}
            </button>
          </div>
        </div>

        {/* Card 2 */}
        <div className="flex flex-col justify-between rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC]">
                <Box className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
              </div>
              <span className="font-mono text-[11px] text-[#94A3B8]">LOAD SUMMARY</span>
            </div>
            <h2 className="mt-3 text-sm font-semibold text-[#0F172A]">
              3D Load Optimization Report
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
              Inspect printable utilization metrics ({placement.volumeUtilizationPct.toFixed(1)}%), CG/axle estimates, and LIFO zone breakdown.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 pt-3 border-t border-[#F1F5F9]">
            <button
              type="button"
              onClick={() => setReportModalOpen(true)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
              Open Optimization Report
            </button>
          </div>
        </div>

        {/* Card 3 */}
        <div className="flex flex-col justify-between rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC]">
                <ShieldAlert className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
              </div>
              <span className="font-mono text-[11px] text-[#94A3B8]">AUDIT TRAIL</span>
            </div>
            <h2 className="mt-3 text-sm font-semibold text-[#0F172A]">
              Discrepancy & Audit Log
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
              Download {discrepancies.length} flagged discrepancies and {scanEvents.length} timestamped QR custody scan events.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 pt-3 border-t border-[#F1F5F9]">
            <button
              type="button"
              disabled={downloadingKind !== null}
              onClick={() => void handleDownloadCsv('audit')}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              {downloadingKind === 'audit' ? 'Downloading...' : 'Download Audit CSV'}
            </button>
          </div>
        </div>
      </section>

      {/* Printable QR Label Sheet Preview */}
      <section
        className={`rounded-lg border border-[#E2E8F0] bg-white ${
          printTarget === 'report' ? 'no-print' : ''
        }`}
      >
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Printable QR Label Sheet Preview
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Thermal-ready package labels ({filteredLabels.length} labels shown). Formatted cleanly for A4 or thermal roll print.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
              {[
                { id: 'all' as const, label: `All (${packages.length})` },
                ...stopZoneBreakdown.map((z) => ({
                  id: z.stopNumber,
                  label: `Stop ${z.stopNumber}`,
                })),
              ].map((item) => (
                <button
                  key={String(item.id)}
                  type="button"
                  onClick={() => setLabelStopFilter(item.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    labelStopFilter === item.id
                      ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                      : 'border border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!alignmentLocked}
              onClick={() => {
                setPrintTarget('labels')
                window.setTimeout(() => window.print(), 40)
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-45"
            >
              <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
              Print Labels
            </button>
          </div>
        </div>

        {!alignmentLocked ? (
          <div className="p-8 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB]">
              <Lock className="h-5 w-5 text-[#B45309]" strokeWidth={1.75} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-[#0F172A]">
              QR Labels Pending Final Container Alignment
            </h3>
            <p className="mt-1 text-xs text-[#475569]">
              Finalize container alignment in Load Studio to generate QR codes for all boxes.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('load-studio')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
            >
              <Box className="h-3.5 w-3.5" strokeWidth={1.75} />
              Go to Load Studio
            </button>
          </div>
        ) : (
        <div className="print-only-container print-grid-container grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredLabels.map((pkg) => {
            const qrPngUrl = getPackageQrPngUrl(pkg.id)
            return (
              <article
                key={pkg.id}
                className="qr-label-card flex flex-col justify-between rounded-md border border-[#CBD5E1] bg-white p-3.5"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-[#0F172A]">
                      {pkg.id}
                    </span>
                    <span className="font-mono text-[10px] text-[#64748B]">
                      C{pkg.containerIndex || 1} · STEP #{pkg.loadStep}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StopBadge stop={pkg.stopNumber} compact />
                    <a
                      href={qrPngUrl}
                      download={`${pkg.id}_qr_label.png`}
                      className="no-print inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[10px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
                    >
                      <Download className="h-3 w-3" strokeWidth={1.75} />
                      PNG
                    </a>
                  </div>
                </div>

                {/* Real Downloadable PNG QR Label from GET /api/packages/{id}/qr */}
                <img
                  src={qrPngUrl}
                  alt={`Signed QR label for ${pkg.id}`}
                  loading="lazy"
                  className="w-full rounded border border-[#E2E8F0] bg-white object-contain"
                />

                <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] text-[#475569] tabular-nums">
                  <span>
                    Sender UID:{' '}
                    <strong className="text-[#0F172A]">
                      {pkg.assignedSenderUid || '—'}
                    </strong>
                  </span>
                  <span>
                    Receiver UID:{' '}
                    <strong className="text-[#0F172A]">
                      {pkg.assignedReceiverUid || 'Unassigned / Cargo'}
                    </strong>
                  </span>
                </div>
                {pkg.receiverName === 'Unregistered UID' && pkg.assignedReceiverUid && (
                  <div className="mt-0.5 text-[10px] font-medium text-[#B45309]">
                    Receiver: Unregistered UID ({pkg.assignedReceiverUid})
                  </div>
                )}

                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
                  <span className="truncate font-mono">{pkg.qrToken}</span>
                  <div className="flex shrink-0 items-center gap-1.5 font-medium">
                    {pkg.fragile && (
                      <span className="inline-flex items-center gap-0.5 text-[#B45309]">
                        <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                        FRAGILE
                      </span>
                    )}
                    {pkg.keepUpright && (
                      <span className="inline-flex items-center gap-0.5 text-[#0F172A]">
                        <ArrowUp className="h-3 w-3" strokeWidth={1.75} />
                        UPRIGHT
                      </span>
                    )}
                    {!pkg.stackable && (
                      <span className="inline-flex items-center gap-0.5 text-[#B91C1C]">
                        <Layers className="h-3 w-3" strokeWidth={1.75} />
                        NO-STACK
                      </span>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
        )}
      </section>

      {/* Printable 3D Load Optimization Report Sheet (Visible when printing report) */}
      <section
        aria-label="Printable 3D Load Optimization Report"
        className={
          printTarget === 'report'
            ? 'print-report-sheet block space-y-5 rounded-lg border border-[#E2E8F0] bg-white p-6'
            : 'hidden'
        }
      >
        <div className="border-b border-[#E2E8F0] pb-4">
          <h1 className="text-base font-semibold text-[#0F172A]">
            3D Load Optimization Summary — {shipment.id}
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            {activeVehicle.name} ({activeVehicle.lengthCm}×{activeVehicle.widthCm}×
            {activeVehicle.heightCm} cm
            {shipment.vehiclePlate && shipment.vehiclePlate !== activeVehicle.name
              ? ` · ${shipment.vehiclePlate}`
              : ''}
            )
          </p>
        </div>
        <div className="grid grid-cols-4 gap-3">
          <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">Volume Used</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums">
              {placement.volumeUtilizationPct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">Total Payload</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums">
              {placement.totalWeightKg.toLocaleString()} kg
            </div>
          </div>
          <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">Estimated CG</div>
            <div className="mt-1 font-mono text-xs font-semibold tabular-nums">
              {placement.centerOfGravity.x}/{placement.centerOfGravity.y}/
              {placement.centerOfGravity.z} cm
            </div>
          </div>
          <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">Axle Split (F/R)</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums">
              {placement.frontAxlePct}% / {placement.rearAxlePct}%
            </div>
          </div>
        </div>
        <table className="w-full border-collapse rounded-md border border-[#E2E8F0] text-left text-xs">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-semibold text-[#475569]">
              <th scope="col" className="px-3 py-2">Stop</th>
              <th scope="col" className="px-3 py-2">Destination</th>
              <th scope="col" className="px-3 py-2">Loading Zone</th>
              <th scope="col" className="px-3 py-2 text-right">Pkgs</th>
              <th scope="col" className="px-3 py-2 text-right">Weight</th>
              <th scope="col" className="px-3 py-2 text-right">Vol (m³)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {stopZoneBreakdown.map((z) => (
              <tr key={z.id}>
                <td className="px-3 py-2">
                  <StopBadge stop={z.stopNumber} compact />
                </td>
                <td className="px-3 py-2 font-medium text-[#0F172A]">{z.name}</td>
                <td className="px-3 py-2 text-[#475569]">{z.zoneLabel}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{z.count}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {z.weight.toLocaleString()} kg
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {z.volM3.toFixed(2)} m³
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* 3D Load Optimization Report Summary Modal */}
      <dialog
        ref={reportDialogRef}
        aria-labelledby="load-report-modal-title"
        onClick={(e) => {
          if (e.target === reportDialogRef.current) setReportModalOpen(false)
        }}
        onClose={() => setReportModalOpen(false)}
        className="no-print m-auto w-full max-w-2xl rounded-lg border border-[#E2E8F0] bg-white p-0 text-[#0F172A]"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
          <div>
            <h1 id="load-report-modal-title" className="text-sm font-semibold text-[#0F172A]">
              3D Load Optimization Summary — {shipment.id}
            </h1>
            <p className="text-xs text-[#64748B]">
              {activeVehicle.name} ({activeVehicle.lengthCm}×{activeVehicle.widthCm}×
              {activeVehicle.heightCm} cm
              {shipment.vehiclePlate && shipment.vehiclePlate !== activeVehicle.name
                ? ` · ${shipment.vehiclePlate}`
                : ''}
              )
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReportModalOpen(false)}
            aria-label="Close report modal"
            className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="space-y-5 p-6">
          {/* Summary KPI Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Volume Used</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                {placement.volumeUtilizationPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Total Payload</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                {placement.totalWeightKg.toLocaleString()} kg
              </div>
            </div>
            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Estimated CG</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums">
                {placement.centerOfGravity.x}/{placement.centerOfGravity.y}/
                {placement.centerOfGravity.z} cm
              </div>
            </div>
            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Axle Split (F/R)</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                {placement.frontAxlePct}% / {placement.rearAxlePct}%
              </div>
            </div>
          </div>

          {/* Stop Zone Breakdown Table */}
          <div>
            <h2 className="mb-2 text-xs font-semibold tracking-wider text-[#475569] uppercase">
              LIFO Stop Zone Breakdown
            </h2>
            <table className="w-full border-collapse rounded-md border border-[#E2E8F0] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-semibold text-[#475569]">
                  <th scope="col" className="px-3 py-2">Stop</th>
                  <th scope="col" className="px-3 py-2">Destination</th>
                  <th scope="col" className="px-3 py-2">Loading Zone</th>
                  <th scope="col" className="px-3 py-2 text-right">Pkgs</th>
                  <th scope="col" className="px-3 py-2 text-right">Weight</th>
                  <th scope="col" className="px-3 py-2 text-right">Vol (m³)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {stopZoneBreakdown.map((z) => (
                  <tr key={z.id}>
                    <td className="px-3 py-2">
                      <StopBadge stop={z.stopNumber} compact />
                    </td>
                    <td className="px-3 py-2 font-medium text-[#0F172A]">{z.name}</td>
                    <td className="px-3 py-2 text-[#475569]">{z.zoneLabel}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{z.count}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {z.weight.toLocaleString()} kg
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {z.volM3.toFixed(2)} m³
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-[#94A3B8]">
            Note: Center of gravity and axle split values are geometric decision-support estimates based on declared package weights and LIFO coordinates.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5">
          <button
            type="button"
            onClick={() => setReportModalOpen(false)}
            className="rounded-md border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              setPrintTarget('report')
              setReportModalOpen(false)
              window.setTimeout(() => window.print(), 60)
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B]"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
            Print Report
          </button>
        </div>
      </dialog>
    </div>
  )
}
