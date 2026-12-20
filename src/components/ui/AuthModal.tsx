import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  Mail,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react'
import {
  API_BASE_URL,
  ApiError,
  bindEmailApi,
  bindGoogleApi,
  fetchGoogleConfigApi,
  googleAuthApi,
  loginApi,
  registerApi,
} from '../../services/api'
import type { AuthUser } from '../../types/cargo'

interface AuthModalProps {
  open: boolean
  embedded?: boolean
  currentUser: AuthUser | null
  onClose: () => void
  onAuthenticated: (user: AuthUser, isNew: boolean) => void
  onUserUpdated?: (user: AuthUser) => void
  onSignOut?: () => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string
            callback: (resp: { credential?: string }) => void
          }) => void
          renderButton: (
            el: HTMLElement,
            opts: Record<string, string | number>,
          ) => void
        }
      }
    }
  }
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  embedded = false,
  currentUser,
  onClose,
  onAuthenticated,
  onUserUpdated,
  onSignOut,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const gsiContainerRef = useRef<HTMLDivElement>(null)
  const bindGsiContainerRef = useRef<HTMLDivElement>(null)

  const [tab, setTab] = useState<'signin' | 'signup'>(currentUser ? 'signin' : 'signup')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bindSuccess, setBindSuccess] = useState<string | null>(null)
  const [createdUser, setCreatedUser] = useState<AuthUser | null>(null)
  const [copiedUid, setCopiedUid] = useState(false)
  const [googleClientId, setGoogleClientId] = useState<string>('')
  const [googleStatus, setGoogleStatus] = useState<
    'loading' | 'ready' | 'unconfigured' | 'offline'
  >('loading')

  const [loginIdentifier, setLoginIdentifier] = useState('')
  const [loginPassword, setLoginPassword] = useState('')

  const [regName, setRegName] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regOrg, setRegOrg] = useState('')

  const [bindEmailInput, setBindEmailInput] = useState('')

  const activeAccount = createdUser || currentUser

  useEffect(() => {
    if (embedded) return
    const d = dialogRef.current
    if (!d) return
    if (open && !d.open) d.showModal()
    else if (!open && d.open) d.close()
  }, [open, embedded])

  useEffect(() => {
    if (!open && !embedded) return
    let cancelled = false
    void fetchGoogleConfigApi()
      .then((res) => {
        if (cancelled) return
        if (res.configured && res.google_client_id) {
          setGoogleClientId(res.google_client_id)
          setGoogleStatus('ready')
        } else {
          setGoogleStatus('unconfigured')
        }
      })
      .catch(() => {
        if (!cancelled) setGoogleStatus('offline')
      })
    return () => {
      cancelled = true
    }
  }, [open, embedded])

  // Render Google Identity Services button for either unauthenticated auth OR post-signup email binding
  useEffect(() => {
    if ((!open && !embedded) || !googleClientId) return
    const isBindMode = Boolean(activeAccount && !activeAccount.email)
    const targetEl = isBindMode ? bindGsiContainerRef.current : gsiContainerRef.current
    if (!targetEl || (activeAccount && activeAccount.email)) return

    const mountButton = () => {
      const container = isBindMode ? bindGsiContainerRef.current : gsiContainerRef.current
      if (!window.google?.accounts?.id || !container) return
      container.innerHTML = ''
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp) => {
          if (!resp.credential) return
          setLoading(true)
          setError(null)
          setBindSuccess(null)
          try {
            if (isBindMode) {
              const updated = await bindGoogleApi(resp.credential)
              if (createdUser) {
                setCreatedUser(updated.user)
              } else {
                onUserUpdated?.(updated.user)
              }
              setBindSuccess(`Gmail bound: ${updated.user.email}`)
            } else {
              const auth = await googleAuthApi({
                id_token: resp.credential,
                role: 'member',
                organization: regOrg.trim() || undefined,
              })
              if (auth.is_new_user) {
                setCreatedUser(auth.user)
              } else {
                onAuthenticated(auth.user, false)
                onClose()
              }
            }
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Google authentication failed.')
          } finally {
            setLoading(false)
          }
        },
      })
      window.google.accounts.id.renderButton(container, {
        theme: 'outline',
        size: 'large',
        width: 360,
        text: isBindMode
          ? 'continue_with'
          : tab === 'signup'
            ? 'signup_with'
            : 'continue_with',
      })
    }

    if (window.google?.accounts?.id) {
      mountButton()
      return
    }
    const existingScript = document.querySelector(
      'script[src="https://accounts.google.com/gsi/client"]',
    )
    if (existingScript) {
      existingScript.addEventListener('load', mountButton)
      return () => {
        existingScript.removeEventListener('load', mountButton)
      }
    }
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.defer = true
    s.onload = mountButton
    document.head.appendChild(s)
    return undefined
  }, [
    open,
    embedded,
    googleClientId,
    tab,
    regOrg,
    activeAccount,
    createdUser,
    onAuthenticated,
    onUserUpdated,
    onClose,
  ])

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const res = await loginApi(loginIdentifier.trim(), loginPassword)
      onAuthenticated(res.user, false)
      onClose()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed.')
    } finally {
      setLoading(false)
    }
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setBindSuccess(null)
    try {
      const res = await registerApi({
        name: regName.trim(),
        password: regPassword,
        organization: regOrg.trim() || undefined,
        role: 'member',
      })
      setCreatedUser(res.user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Account creation failed.')
    } finally {
      setLoading(false)
    }
  }

  const handleBindEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!bindEmailInput.trim()) return
    setLoading(true)
    setError(null)
    setBindSuccess(null)
    try {
      const res = await bindEmailApi(bindEmailInput.trim())
      setBindEmailInput('')
      if (createdUser) {
        setCreatedUser(res.user)
      } else {
        onUserUpdated?.(res.user)
      }
      setBindSuccess(`Email bound: ${res.user.email}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to bind email.')
    } finally {
      setLoading(false)
    }
  }

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid)
      setCopiedUid(true)
      window.setTimeout(() => setCopiedUid(false), 1800)
    } catch {
      // ignore clipboard restriction
    }
  }

  const renderEmailBindingSection = (account: AuthUser) => (
    <div className="space-y-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#0F172A]">
            Email / Gmail Binding
          </div>
          <p className="text-[11px] text-[#64748B]">
            Optional — bind an email or Gmail to your UID for recovery and sign-in.
          </p>
        </div>
        {account.email ? (
          <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#047857]">
            <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
            Bound
          </span>
        ) : (
          <span className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
            Not bound
          </span>
        )}
      </div>

      {bindSuccess && (
        <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#047857]">
          {bindSuccess}
        </div>
      )}

      {account.email ? (
        <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 font-mono text-xs text-[#0F172A]">
          {account.email}
        </div>
      ) : (
        <div className="space-y-2.5">
          <form onSubmit={handleBindEmailSubmit} className="flex gap-2">
            <label htmlFor="bind-email-input" className="sr-only">
              Email address to bind
            </label>
            <input
              id="bind-email-input"
              type="email"
              required
              placeholder="you@gmail.com"
              value={bindEmailInput}
              onChange={(e) => setBindEmailInput(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
            />
            <button
              type="submit"
              disabled={loading || !bindEmailInput.trim()}
              className="shrink-0 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              {loading ? 'Binding...' : 'Bind Email'}
            </button>
          </form>

          {googleClientId ? (
            <div ref={bindGsiContainerRef} className="flex justify-center pt-1" />
          ) : (
            <button
              type="button"
              onClick={async () => {
                setError(null)
                try {
                  const res = await fetchGoogleConfigApi()
                  if (res.configured && res.google_client_id) {
                    setGoogleClientId(res.google_client_id)
                    setGoogleStatus('ready')
                  } else {
                    setError('Configure GOOGLE_CLIENT_ID in backend/.env to bind Gmail.')
                  }
                } catch {
                  setError(`Backend API unreachable at ${API_BASE_URL}.`)
                }
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#CBD5E1] bg-white py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              <Mail className="h-3.5 w-3.5 text-[#EA580C]" strokeWidth={1.75} />
              Bind with Gmail
            </button>
          )}
        </div>
      )}
    </div>
  )

  const cardBody = (
    <div className="w-full rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A]">
      <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC]">
            <ShieldCheck className="h-4 w-4 text-[#0F172A]" strokeWidth={1.75} />
          </div>
          <div>
            <h1 id="auth-modal-title" className="text-sm font-semibold text-[#0F172A]">
              IndCargoNex Account & 10-Digit UID
            </h1>
            <p className="text-[11px] text-[#64748B]">
              {currentUser
                ? `${currentUser.name} · UID ${currentUser.uid}`
                : 'Create an account with Name & Password to generate your 10-digit UID'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {currentUser && onSignOut && !embedded && (
            <button
              type="button"
              onClick={() => {
                setCreatedUser(null)
                setBindSuccess(null)
                setError(null)
                onSignOut()
                onClose()
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-[11px] font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]"
            >
              <LogOut className="h-3 w-3" strokeWidth={1.75} />
              Sign Out
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              onClick={() => {
                setCreatedUser(null)
                setBindSuccess(null)
                setError(null)
                onClose()
              }}
              aria-label="Close auth modal"
              className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {createdUser ? (
        <div className="space-y-4 p-6">
          <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-4">
            <div className="text-xs font-semibold text-[#047857]">
              Account Created Successfully
            </div>
            <p className="mt-1 text-xs text-[#065F46]">
              Welcome, <strong>{createdUser.name}</strong>. Your unique 10-digit Logistics UID is ready — use it as Sender, Receiver, or both across shipments:
            </p>
            <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-[#A7F3D0] bg-white px-3 py-2.5">
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-[#64748B] uppercase">
                  Your 10-Digit UID
                </div>
                <div className="font-mono text-lg font-bold tracking-wider text-[#0F172A] tabular-nums">
                  {createdUser.uid}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyUid(createdUser.uid)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                {copiedUid ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#10B981]" strokeWidth={2} />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Copy UID
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {renderEmailBindingSection(createdUser)}

          <button
            type="button"
            onClick={() => {
              const u = createdUser
              setCreatedUser(null)
              setBindSuccess(null)
              onAuthenticated(u, true)
              onClose()
            }}
            className="w-full rounded-md bg-[#0F172A] py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            Continue to Workspace
          </button>
        </div>
      ) : currentUser && !embedded ? (
        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
            <div>
              <div className="text-xs font-semibold text-[#0F172A]">{currentUser.name}</div>
              <div className="text-[11px] text-[#64748B]">{currentUser.organization}</div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                UID: {currentUser.uid}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyUid(currentUser.uid)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              {copiedUid ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#10B981]" strokeWidth={2} />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Copy UID
                </>
              )}
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {renderEmailBindingSection(currentUser)}
        </div>
      ) : (
        <div className="space-y-4 p-5">
          <div
            role="tablist"
            className="grid grid-cols-2 rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'signin'}
              onClick={() => {
                setTab('signin')
                setError(null)
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-semibold ${
                tab === 'signin'
                  ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'signup'}
              onClick={() => {
                setTab('signup')
                setError(null)
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-semibold ${
                tab === 'signup'
                  ? 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
              Create Account
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {tab === 'signin' ? (
            <form onSubmit={handleSignIn} className="space-y-3">
              <div>
                <label
                  htmlFor="auth-login-identifier"
                  className="mb-1 block text-xs font-medium text-[#475569]"
                >
                  Account Name, 10-Digit UID, or Bound Email
                </label>
                <input
                  id="auth-login-identifier"
                  type="text"
                  required
                  placeholder="Enter name, UID, or email"
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="auth-login-pw" className="mb-1 block text-xs font-medium text-[#475569]">
                  Password
                </label>
                <input
                  id="auth-login-pw"
                  type="password"
                  required
                  placeholder="Enter your password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-md bg-[#0F172A] py-2 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                {loading ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-3">
              <div>
                <label htmlFor="auth-reg-name" className="mb-1 block text-xs font-medium text-[#475569]">
                  Account Name *
                </label>
                <input
                  id="auth-reg-name"
                  type="text"
                  required
                  placeholder="Choose a unique name"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="auth-reg-pw" className="mb-1 block text-xs font-medium text-[#475569]">
                  Password (min 6 chars) *
                </label>
                <input
                  id="auth-reg-pw"
                  type="password"
                  minLength={6}
                  required
                  placeholder="Create password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="auth-reg-org" className="mb-1 block text-xs font-medium text-[#475569]">
                  Organization / Hub <span className="text-[#94A3B8]">(optional)</span>
                </label>
                <input
                  id="auth-reg-org"
                  type="text"
                  placeholder="Company or hub name"
                  value={regOrg}
                  onChange={(e) => setRegOrg(e.target.value)}
                  className="w-full rounded-md border border-[#CBD5E1] px-2.5 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <p className="text-[11px] text-[#64748B]">
                No email needed at sign-up — your 10-digit UID is generated immediately and you can bind an email or Gmail anytime after.
              </p>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-md bg-[#0F172A] py-2 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                {loading ? 'Creating Account...' : 'Create Account & Generate 10-Digit UID'}
              </button>
            </form>
          )}

          <div className="border-t border-[#E2E8F0] pt-3">
            {googleClientId ? (
              <div ref={gsiContainerRef} className="flex justify-center" />
            ) : (
              <button
                type="button"
                onClick={async () => {
                  setError(null)
                  try {
                    const res = await fetchGoogleConfigApi()
                    if (res.configured && res.google_client_id) {
                      setGoogleClientId(res.google_client_id)
                      setGoogleStatus('ready')
                    } else {
                      setGoogleStatus('unconfigured')
                      setError(
                        'Configure GOOGLE_CLIENT_ID in backend/.env to enable Google Identity Services Gmail login.',
                      )
                    }
                  } catch {
                    setGoogleStatus('offline')
                    setError(
                      `Backend API unreachable at ${API_BASE_URL} — verify the backend server is running and CORS allows this origin.`,
                    )
                  }
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <Mail className="h-3.5 w-3.5 text-[#EA580C]" strokeWidth={1.75} />
                {googleStatus === 'offline'
                  ? 'Retry Gmail Login (Start Backend First)'
                  : tab === 'signup'
                    ? 'Sign up with Gmail'
                    : 'Continue with Gmail'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )

  if (embedded) {
    return <div className="w-full max-w-md">{cardBody}</div>
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          setCreatedUser(null)
          setBindSuccess(null)
          setError(null)
          onClose()
        }
      }}
      onClose={() => {
        setCreatedUser(null)
        setBindSuccess(null)
        setError(null)
        onClose()
      }}
      className="m-auto w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-0 text-[#0F172A]"
    >
      {cardBody}
    </dialog>
  )
}
