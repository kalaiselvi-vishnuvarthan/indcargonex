import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Html5Qrcode } from 'html5-qrcode'
import {
  Box,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  ImageUp,
  Lock,
  QrCode,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { StatusBadge, StopBadge } from '../components/ui/Badges'
import { playQrBeep } from '../utils/audioFeedback'
import type {
  AuthUser,
  BackendHealth,
  CargoPackage,
  CheckpointStage,
  NavScreen,
  ScanEvent,
} from '../types/cargo'

interface QrVerificationPageProps {
  hasShipment: boolean
  packages: CargoPackage[]
  scanEvents: ScanEvent[]
  authUser: AuthUser | null
  alignmentLocked: boolean
  backendHealth: BackendHealth
  onNavigate: (screen: NavScreen) => void
  onVerifyToken: (
    checkpoint: CheckpointStage,
    token: string,
  ) => Promise<{
    ok: boolean
    tone: 'emerald' | 'amber' | 'red'
    headline: string
    detail: string
    pkgId?: string
  }>
  onSelectPackage: (pkg: CargoPackage) => void
}

const CHECKPOINTS: Array<{ id: CheckpointStage; label: string; allowedRoles: string }> = [
  { id: 'depart', label: 'Depart', allowedRoles: 'Assigned Sender UID only' },
  { id: 'collected', label: 'Collected', allowedRoles: 'Assigned Sender UID only' },
  { id: 'warehouse_in', label: 'Warehouse In', allowedRoles: 'Any Verified Account' },
  { id: 'loaded', label: 'Loaded', allowedRoles: 'Any Verified Account' },
  { id: 'transit', label: 'Transit', allowedRoles: 'Any Verified Account' },
  { id: 'unloaded', label: 'Unloaded', allowedRoles: 'Any Verified Account' },
  { id: 'delivered', label: 'Delivered', allowedRoles: 'Assigned Receiver UID (or Authorized if Optional)' },
]

function safeStopScanner(inst: Html5Qrcode | null): void {
  if (!inst) return
  try {
    const scanning = Boolean((inst as unknown as { isScanning?: boolean }).isScanning)
    if (scanning) {
      void inst
        .stop()
        .then(() => {
          try {
            inst.clear()
          } catch {
            // ignore clear error
          }
        })
        .catch(() => {
          try {
            inst.clear()
          } catch {
            // ignore clear error
          }
        })
    } else {
      inst.clear()
    }
  } catch {
    // never let scanner cleanup throw during React unmount/toggle
  }
}

export const QrVerificationPage: React.FC<QrVerificationPageProps> = ({
  hasShipment,
  packages,
  authUser,
  alignmentLocked,
  backendHealth,
  onNavigate,
  onVerifyToken,
  onSelectPackage,
}) => {
  const [isVerifying, setIsVerifying] = useState(false)
  const [checkpoint, setCheckpoint] = useState<CheckpointStage>('depart')
  const [cameraActive, setCameraActive] = useState(false)
  const [isScanningPhoto, setIsScanningPhoto] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const lastDecodedRef = useRef<string>('')
  const [manualToken, setManualToken] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'verified' | 'pending' | 'flagged'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [recentBanner, setRecentBanner] = useState<{
    tone: 'emerald' | 'amber' | 'red'
    headline: string
    detail: string
  } | null>(null)
  const [recentTopIds, setRecentTopIds] = useState<string[]>([])

  const handleRealVerify = async (token: string) => {
    setIsVerifying(true)
    try {
      const res = await onVerifyToken(checkpoint, token)
      const tone = res?.tone ?? 'red'
      playQrBeep(tone === 'emerald' ? 'valid' : tone === 'amber' ? 'warning' : 'invalid')
      setRecentBanner({
        tone,
        headline: res?.headline ?? 'Scan Processed',
        detail: res?.detail ?? '',
      })
      if (res?.pkgId) {
        setRecentTopIds((prev) => [res.pkgId!, ...prev.filter((id) => id !== res.pkgId)])
      }
      if (res?.ok) {
        setManualToken('')
      }
    } catch (err) {
      playQrBeep('invalid')
      setRecentBanner({
        tone: 'red',
        headline: 'Verification Error',
        detail:
          err instanceof Error
            ? err.message
            : 'Unexpected error verifying signed QR token.',
      })
    } finally {
      setIsVerifying(false)
    }
  }

  const handleToggleCamera = () => {
    setCameraError(null)
    if (cameraActive) {
      setCameraActive(false)
      return
    }
    if (typeof window === 'undefined' || !window.isSecureContext) {
      setCameraError(
        'Camera access requires HTTPS (or localhost). Paste the signed QR token manually below.',
      )
      return
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Camera API is unavailable in this browser or context. Paste the signed QR token manually below.',
      )
      return
    }
    setCameraActive(true)
  }

  const handleScanPhotoFile = async (file: File | null) => {
    if (!file) return
    setCameraError(null)
    setIsScanningPhoto(true)
    let fileScanner: Html5Qrcode | null = null
    try {
      fileScanner = new Html5Qrcode('indcargonex-qr-file-reader', false)
      const decodedText = await fileScanner.scanFile(file, false)
      const trimmed = (decodedText || '').trim()
      if (!trimmed) {
        setCameraError('QR code image decoded empty text. Try another image or enter the token manually.')
        return
      }
      setManualToken(trimmed)
      await handleRealVerify(trimmed)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      setCameraError(
        msg && /no multiFormat|not found|No barcode/i.test(msg)
          ? 'No readable QR code found in the selected photo. Try a closer, well-lit image or paste the token manually.'
          : 'Unable to decode a QR code from this image. Ensure the QR label is clear and uncropped, or paste the token manually below.',
      )
    } finally {
      if (fileScanner) {
        try {
          fileScanner.clear()
        } catch {
          // ignore cleanup error
        }
      }
      if (photoInputRef.current) {
        photoInputRef.current.value = ''
      }
      setIsScanningPhoto(false)
    }
  }

  useEffect(() => {
    if (!cameraActive || !alignmentLocked) {
      const inst = scannerRef.current
      scannerRef.current = null
      safeStopScanner(inst)
      return
    }

    if (
      typeof window === 'undefined' ||
      !window.isSecureContext ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setCameraError(
        'Camera access requires HTTPS and browser mediaDevices support. Use Scan from Photo or enter the QR token manually.',
      )
      setCameraActive(false)
      return
    }

    let cancelled = false
    let qrReader: Html5Qrcode | null = null

    const onDecodedSuccess = (decodedText: string) => {
      const trimmed = (decodedText || '').trim()
      if (cancelled || !trimmed || trimmed === lastDecodedRef.current) return
      lastDecodedRef.current = trimmed
      setManualToken(trimmed)
      void handleRealVerify(trimmed)
      window.setTimeout(() => {
        lastDecodedRef.current = ''
      }, 2500)
    }

    const startScanner = async () => {
      try {
        const readerEl = document.getElementById('indcargonex-qr-reader')
        if (!readerEl) {
          setCameraError('Scanner element unavailable. Use Scan from Photo or paste the QR token manually.')
          setCameraActive(false)
          return
        }

        qrReader = new Html5Qrcode('indcargonex-qr-reader', false)
        scannerRef.current = qrReader

        const scanCfg = { fps: 10, qrbox: { width: 200, height: 200 } }
        try {
          await qrReader.start(
            { facingMode: 'environment' },
            scanCfg,
            onDecodedSuccess,
            () => undefined,
          )
        } catch {
          const cameras = await Html5Qrcode.getCameras()
          if (cancelled) return
          if (!cameras || cameras.length === 0) {
            throw new Error('No camera devices detected')
          }
          const preferred =
            cameras.find((cam) => /back|rear|environment/i.test(cam.label || '')) ||
            cameras[0]
          await qrReader.start(preferred.id, scanCfg, onDecodedSuccess, () => undefined)
        }
        if (!cancelled) setCameraError(null)
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : ''
          setCameraError(
            msg && /permission|notallowed/i.test(msg)
              ? 'Camera permission denied by browser. Allow camera access, use Scan from Photo, or paste the token manually below.'
              : 'No webcam accessible in this browser session — use Scan from Photo / Image or paste the signed QR token manually below.',
          )
          setCameraActive(false)
        }
      }
    }

    void startScanner()

    return () => {
      cancelled = true
      const inst = scannerRef.current || qrReader
      scannerRef.current = null
      safeStopScanner(inst)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraActive, alignmentLocked])

  const counts = useMemo(() => {
    const flagged = packages.filter(
      (p) => p.status === 'missing' || p.status === 'unexpected' || p.status === 'damaged',
    ).length
    const pending = packages.filter((p) => p.status === 'expected').length
    const verified = packages.length - flagged - pending
    return { verified, pending, flagged }
  }, [packages])

  const sortedChecklist = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = packages.filter((p) => {
      const isFlagged =
        p.status === 'missing' || p.status === 'unexpected' || p.status === 'damaged'
      const isPending = p.status === 'expected'
      if (filterMode === 'flagged' && !isFlagged) return false
      if (filterMode === 'pending' && !isPending) return false
      if (filterMode === 'verified' && (isFlagged || isPending)) return false
      if (q) {
        const hay = `${p.id} ${p.qrToken || ''} ${p.description} ${p.receiverName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return [...filtered].sort((a, b) => {
      const ai = recentTopIds.indexOf(a.id)
      const bi = recentTopIds.indexOf(b.id)
      if (ai !== -1 && bi !== -1) return ai - bi
      if (ai !== -1) return -1
      if (bi !== -1) return 1
      return a.id.localeCompare(b.id)
    })
  }, [packages, filterMode, searchQuery, recentTopIds])

  if (!hasShipment || !alignmentLocked) {
    return (
      <div className="p-5 lg:p-6">
        <div className="mx-auto max-w-2xl rounded-lg border border-[#FDE68A] bg-white p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB]">
            <Lock className="h-6 w-6 text-[#B45309]" strokeWidth={1.75} />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#0F172A]">
            {!hasShipment
              ? 'No Shipment Active for QR Verification'
              : 'QR Scanner Locked Until Alignment Finalization'}
          </h2>
          <p className="mt-1.5 text-sm text-[#475569]">
            {!hasShipment
              ? 'Create a shipment and finalize its 3D alignment in Load Studio to generate signed QR tokens.'
              : 'Finalize container alignment in Load Studio to generate UID-bound signed QR codes for all placed boxes.'}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('load-studio')}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            <Box className="h-4 w-4" strokeWidth={1.75} />
            Go to Load Studio
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-5 p-5 lg:grid-cols-12 lg:p-6">
      {/* Left Panel (5 cols): Scanner Console */}
      <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              QR Verification Console
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Select checkpoint and scan UID-bound HMAC-SHA256 QR tokens.
            </p>
          </div>
          {authUser && (
            <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
              My UID: {authUser.uid}
            </span>
          )}
        </div>

        {/* Checkpoint Selector Pills */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
            <span>Active Checkpoint</span>
            <span className="font-normal normal-case text-[#64748B]">
              Allowed:{' '}
              <strong className="text-[#0F172A]">
                {CHECKPOINTS.find((c) => c.id === checkpoint)?.allowedRoles}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CHECKPOINTS.map((cp) => {
              const active = checkpoint === cp.id
              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => setCheckpoint(cp.id)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                  }`}
                >
                  {cp.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Dark-Slate Camera Scanner Frame with html5-qrcode */}
        <div className="relative flex h-64 flex-col items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#0F172A] p-4 text-center">
          <div
            id="indcargonex-qr-reader"
            className={
              cameraActive
                ? 'h-full w-full overflow-hidden rounded'
                : 'pointer-events-none absolute inset-0 opacity-0'
            }
          />
          <div id="indcargonex-qr-file-reader" className="hidden" />
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              void handleScanPhotoFile(f)
            }}
          />

          {!cameraActive && (
            <>
              <div className="pointer-events-none absolute inset-6">
                <span className="absolute top-0 left-0 h-5 w-5 border-t-2 border-l-2 border-[#38BDF8]" />
                <span className="absolute top-0 right-0 h-5 w-5 border-t-2 border-r-2 border-[#38BDF8]" />
                <span className="absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 border-[#38BDF8]" />
                <span className="absolute right-0 bottom-0 h-5 w-5 border-r-2 border-b-2 border-[#38BDF8]" />
              </div>
              <div className="relative z-10 space-y-2 pb-6">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B]">
                  <QrCode className="h-6 w-6 text-[#38BDF8]" strokeWidth={1.75} />
                </div>
                <div className="font-mono text-xs font-medium text-white">
                  HMAC-SHA256 SCANNER READY · {checkpoint.toUpperCase()}
                </div>
                <p className="max-w-xs text-[11px] text-[#94A3B8]">
                  {cameraError || 'Use Start Camera, Scan from Photo / Image, or paste a signed QR token below.'}
                </p>
              </div>
            </>
          )}

          <div className="absolute right-3 bottom-3 left-3 z-10 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={isScanningPhoto || isVerifying || !backendHealth.connected}
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#334155] disabled:opacity-50"
            >
              <ImageUp className="h-3.5 w-3.5 text-[#38BDF8]" strokeWidth={1.75} />
              {isScanningPhoto ? 'Decoding Photo...' : 'Scan from Photo / Image'}
            </button>

            <button
              type="button"
              onClick={handleToggleCamera}
              className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#334155]"
            >
              {cameraActive ? (
                <>
                  <CameraOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Stop Camera
                </>
              ) : (
                <>
                  <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Start Camera
                </>
              )}
            </button>
          </div>
        </div>

        {/* Live Scan Feedback Banner */}
        {recentBanner && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start gap-2.5 rounded-md border p-3 ${
              recentBanner.tone === 'emerald'
                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                : recentBanner.tone === 'amber'
                  ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                  : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {recentBanner.tone === 'emerald' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            ) : recentBanner.tone === 'amber' ? (
              <Clock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            )}
            <div className="text-xs">
              <div className="font-semibold">{recentBanner.headline}</div>
              <div className="mt-0.5 opacity-90">{recentBanner.detail}</div>
            </div>
          </div>
        )}

        {/* Manual QR Token Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!manualToken.trim()) return
            void handleRealVerify(manualToken.trim())
          }}
          className="space-y-1.5"
        >
          <label
            htmlFor="manual-qr-input"
            className="block text-[11px] font-semibold tracking-wider text-[#64748B] uppercase"
          >
            Manual Signed QR Token Entry
          </label>
          <div className="flex gap-2">
            <input
              id="manual-qr-input"
              type="text"
              placeholder="Paste signed token (e.g. ICN|SHP-2026-0001|PKG-001|...)"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              className="flex-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
            />
            <button
              type="submit"
              disabled={isVerifying || !backendHealth.connected || !manualToken.trim()}
              className="rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              {isVerifying ? 'Verifying...' : 'Verify'}
            </button>
          </div>
        </form>
      </section>

      {/* Right Panel (7 cols): Live Manifest Verification Checklist */}
      <section className="flex flex-col rounded-lg border border-[#E2E8F0] bg-white lg:col-span-7">
        {/* Summary Strip */}
        <div className="border-b border-[#E2E8F0] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Live Manifest Verification Checklist
            </h2>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
              <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#047857]">
                Verified: {counts.verified} / {packages.length}
              </span>
              <span className="rounded border border-[#E2E8F0] bg-[#F1F5F9] px-2 py-0.5 font-medium text-[#475569]">
                Pending: {counts.pending}
              </span>
              <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-semibold text-[#B91C1C]">
                Flagged: {counts.flagged}
              </span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'verified', label: 'Verified' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'flagged', label: 'Flagged' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    filterMode === f.id
                      ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                      : 'border border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <search className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]"
                strokeWidth={1.75}
              />
              <input
                type="search"
                aria-label="Filter checklist"
                placeholder="Search ID or token..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-48 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-2.5 pl-8 text-xs text-[#0F172A]"
              />
            </search>
          </div>
        </div>

        {/* Checklist Table */}
        <div className="max-h-[560px] flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-semibold tracking-wide text-[#475569] uppercase">
              <tr>
                <th scope="col" className="px-4 py-3">Package ID</th>
                <th scope="col" className="px-4 py-3">QR Token</th>
                <th scope="col" className="px-4 py-3">Allotted UIDs</th>
                <th scope="col" className="px-4 py-3">Stop</th>
                <th scope="col" className="px-4 py-3">Expected vs Actual</th>
                <th scope="col" className="px-4 py-3 text-right">Latest Scan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {sortedChecklist.map((pkg, rowIdx) => {
                const isRecent = recentTopIds[0] === pkg?.id
                const sMatch = Boolean(authUser?.uid && pkg?.assignedSenderUid === authUser.uid)
                const rMatch = Boolean(authUser?.uid && pkg?.assignedReceiverUid === authUser.uid)
                const safeStatus = pkg?.status ?? 'expected'
                const safeStop = pkg?.stopNumber ?? 1
                return (
                  <tr
                    key={pkg?.id || `pkg-row-${rowIdx}`}
                    onClick={() => pkg && onSelectPackage(pkg)}
                    className={`cursor-pointer transition-colors hover:bg-[#F8FAFC] ${
                      isRecent ? 'bg-[#ECFDF5]/60' : ''
                    }`}
                  >
                    <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">
                      {pkg?.id || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#475569]">
                      <div
                        title={pkg?.qrToken || undefined}
                        className="max-w-[140px] truncate"
                      >
                        {pkg?.qrToken || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[10px] tabular-nums">
                      <div className={sMatch ? 'font-semibold text-[#047857]' : 'text-[#475569]'}>
                        S: {pkg?.assignedSenderUid || '—'}
                      </div>
                      <div className={rMatch ? 'font-semibold text-[#1D4ED8]' : 'text-[#64748B]'}>
                        R: {pkg?.assignedReceiverUid || 'Unassigned / Cargo'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StopBadge stop={safeStop} compact />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#64748B]">
                          Exp: Stop {safeStop}
                        </span>
                        <StatusBadge status={safeStatus} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#64748B] tabular-nums">
                      {pkg?.lastScannedAt || '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
