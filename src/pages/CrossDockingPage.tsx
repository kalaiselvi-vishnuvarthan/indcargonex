import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  Unlock,
} from 'lucide-react'
import { StopBadge } from '../components/ui/Badges'
import { toPlannerPackages } from '../hooks/useContainerNetwork'
import { CONTAINER_TYPE_SPECS, type ContainerNode, type NetworkRole } from '../types/network'
import { computeLoadPlan } from '../utils/loadPlanner'

interface CrossDockingPageProps {
  containers: ContainerNode[]
  activeRole: NetworkRole
  hasActiveShipment: boolean
  activeShipmentId?: string
  onTransferBox: (
    fromId: string,
    toId: string,
    itemId: string,
  ) => { ok: boolean; error?: string }
  onToggleSeal: (containerId: string) => void
  onSyncActiveShipment: () => void
  onOpenNetwork: () => void
}

export const CrossDockingPage: React.FC<CrossDockingPageProps> = ({
  containers,
  activeRole,
  hasActiveShipment,
  activeShipmentId,
  onTransferBox,
  onToggleSeal,
  onSyncActiveShipment,
  onOpenNetwork,
}) => {
  const [sourceId, setSourceId] = useState<string>(containers[0]?.id || '')
  const [targetId, setTargetId] = useState<string>(
    containers[1]?.id || containers[0]?.id || '',
  )
  const [transferFeedback, setTransferFeedback] = useState<{
    ok: boolean
    text: string
  } | null>(null)

  const sourceContainer = useMemo(
    () => containers.find((c) => c.id === sourceId) || containers[0] || null,
    [containers, sourceId],
  )
  const targetContainer = useMemo(
    () =>
      containers.find((c) => c.id === targetId && c.id !== sourceContainer?.id) ||
      containers.find((c) => c.id !== sourceContainer?.id) ||
      null,
    [containers, targetId, sourceContainer],
  )

  const combinedAuditLog = useMemo(() => {
    return containers
      .flatMap((c) =>
        c.auditLog.map((entry) => ({
          ...entry,
          containerId: c.id,
          containerName: c.name,
        })),
      )
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  }, [containers])

  if (containers.length === 0) {
    return (
      <div className="p-5 lg:p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
          <h2 className="text-base font-semibold text-[#0F172A]">
            Cross-Docking Board &amp; Digital Seal Audit
          </h2>
          <p className="mt-1.5 text-xs text-[#64748B]">
            Add at least two intermodal containers or sync an active shipment to transfer cargo boxes side-by-side and lock digital seals.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            {hasActiveShipment && (
              <button
                type="button"
                onClick={onSyncActiveShipment}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                Sync Active Shipment ({activeShipmentId})
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNetwork}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              Go to Intermodal Network
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5 p-5 lg:p-6">
      {/* Top Controls + Printable Shift Handover Trigger */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Intermodal Cross-Docking &amp; Digital Seal Board
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Signed in operational role:{' '}
            <strong className="text-[#0F172A]">{activeRole}</strong>. Unsealed containers allow instant box transfer; sealed containers enforce tamper protection.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
        >
          <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
          Print Shift Handover
        </button>
      </div>

      {transferFeedback && (
        <div
          role="status"
          className={`no-print flex items-center gap-2 rounded-md border px-4 py-2.5 text-xs font-medium ${
            transferFeedback.ok
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
          }`}
        >
          {transferFeedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          )}
          <span>{transferFeedback.text}</span>
        </div>
      )}

      {/* Side-by-Side Cross-Docking Containers */}
      <div className="no-print grid grid-cols-1 gap-5 lg:grid-cols-2">
        {[
          {
            label: 'Source Container',
            node: sourceContainer,
            selectedId: sourceContainer?.id || '',
            onChangeSelect: setSourceId,
            otherId: targetContainer?.id || '',
            direction: 'right' as const,
          },
          {
            label: 'Target Container',
            node: targetContainer,
            selectedId: targetContainer?.id || '',
            onChangeSelect: setTargetId,
            otherId: sourceContainer?.id || '',
            direction: 'left' as const,
          },
        ].map((pane) => {
          const node = pane.node
          return (
            <section
              key={pane.label}
              className="flex flex-col rounded-lg border border-[#E2E8F0] bg-white"
            >
              <div className="space-y-2.5 border-b border-[#E2E8F0] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                    {pane.label}
                  </span>
                  {node && (
                    <button
                      type="button"
                      onClick={() => onToggleSeal(node.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        node.isSealed
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
                          : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {node.isSealed ? (
                        <>
                          <Unlock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Sealed ({node.sealId}) · Unlock
                        </>
                      ) : (
                        <>
                          <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Lock &amp; Seal Container
                        </>
                      )}
                    </button>
                  )}
                </div>

                {node && (() => {
                  const plan = computeLoadPlan(
                    toPlannerPackages(node),
                    CONTAINER_TYPE_SPECS[node.containerType],
                  )
                  return (
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#475569] tabular-nums">
                      <span>Items: <strong className="text-[#0F172A]">{node.items.length}</strong></span>
                      <span>Vol: <strong className="text-[#0F172A]">{plan.volumeUtilizationPct.toFixed(1)}%</strong></span>
                      <span>Weight: <strong className="text-[#0F172A]">{plan.totalWeightKg.toLocaleString()} kg</strong></span>
                    </div>
                  )
                })()}

                <select
                  value={pane.selectedId}
                  onChange={(e) => pane.onChangeSelect(e.target.value)}
                  className="h-9 w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 font-mono text-xs font-semibold text-[#0F172A]"
                >
                  {containers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} · {c.name} ({c.items.length} boxes)
                    </option>
                  ))}
                </select>

                {node?.tamperWarning && (
                  <div className="flex items-start gap-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{node.tamperWarning}</span>
                  </div>
                )}
              </div>

              <div className="flex-1 divide-y divide-[#E2E8F0] p-2">
                {!node || node.items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#94A3B8]">
                    No boxes inside this container.
                  </div>
                ) : (
                  node.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2 py-2.5 hover:bg-[#F8FAFC]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#0F172A]">
                            {item.id}
                          </span>
                          <StopBadge stop={item.stopNumber} compact />
                          {item.flaggedReason && (
                            <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
                              Flagged
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[#334155]">
                          {item.description}
                        </div>
                        <div className="font-mono text-[10px] text-[#64748B] tabular-nums">
                          {item.lengthCm}×{item.widthCm}×{item.heightCm} cm · {item.weightKg} kg
                        </div>
                      </div>

                      {pane.otherId && pane.otherId !== node.id && (
                        <button
                          type="button"
                          onClick={() => {
                            const res = onTransferBox(node.id, pane.otherId, item.id)
                            setTransferFeedback({
                              ok: res.ok,
                              text: res.ok
                                ? `Transferred ${item.id} (${item.description}) from ${node.id} to ${pane.otherId}.`
                                : res.error || 'Transfer blocked',
                            })
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:bg-[#0F172A] hover:text-white"
                        >
                          {pane.direction === 'left' && (
                            <ArrowLeft className="h-3 w-3" strokeWidth={1.75} />
                          )}
                          Transfer
                          {pane.direction === 'right' && (
                            <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                          )}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          )
        })}
      </div>

      {/* Audit Log & Printable Shift Handover Sheet */}
      <section className="print-handover-sheet rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="border-b border-[#E2E8F0] pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Shift Handover &amp; Intermodal Security Audit Log
              </h3>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Prepared by role: <strong className="text-[#0F172A]">{activeRole}</strong> · Printed summary covers seals, leg transitions, cross-dock transfers, and flagged issues.
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#64748B]">
              {containers.length} Containers · {combinedAuditLog.length} Events
            </span>
          </div>
        </div>

        {/* Fleet Seal Summary Table (renders cleanly in Print Handover) */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[10px] font-semibold text-[#475569] uppercase">
              <tr>
                <th className="px-3 py-2">Container</th>
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2">Digital Seal</th>
                <th className="px-3 py-2">QR Verified</th>
                <th className="px-3 py-2">Flagged Issues</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {containers.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2 font-mono font-semibold text-[#0F172A]">
                    {c.id} ({c.containerType})
                  </td>
                  <td className="px-3 py-2 text-[#475569]">
                    {c.origin} → {c.destination}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {c.isSealed ? (
                      <span className="text-[#047857]">{c.sealId} (LOCKED)</span>
                    ) : (
                      <span className="text-[#B45309]">UNSEALED</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {c.qrVerifiedIds.length} / {c.items.length}
                  </td>
                  <td className="px-3 py-2 text-[#B91C1C]">
                    {c.flaggedIssues.length > 0 ? c.flaggedIssues.join('; ') : 'None'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Chronological Role Audit Log */}
        <div className="mt-5">
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
            Recent Custody &amp; Cross-Dock Audit Events
          </h4>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {combinedAuditLog.slice(0, 25).map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A]">
                    {ev.role}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#2563EB]">
                    {ev.containerId}
                  </span>
                  <span className="font-medium text-[#0F172A]">{ev.action}</span>
                  {ev.details && <span className="text-[#475569]">· {ev.details}</span>}
                </div>
                <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                  {ev.timestamp}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
