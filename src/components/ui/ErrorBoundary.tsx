import React from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'

interface ErrorBoundaryProps {
  children: React.ReactNode
  fallbackTitle?: string
  onReset?: () => void
}

interface ErrorBoundaryState {
  hasError: boolean
  errorMessage: string
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error
          ? error.message
          : 'An unexpected rendering error occurred.',
    }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[IndCargoNex ErrorBoundary]', error, info.componentStack)
  }

  handleReloadView = () => {
    this.setState({ hasError: false, errorMessage: '' })
    this.props.onReset?.()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-5 lg:p-6">
          <div
            role="alert"
            className="mx-auto max-w-xl rounded-lg border border-[#FECACA] bg-white p-6"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#FECACA] bg-[#FEF2F2]">
                <AlertTriangle className="h-4 w-4 text-[#B91C1C]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  {this.props.fallbackTitle || 'View encountered an unexpected error'}
                </h2>
                <p className="mt-1 break-words rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 font-mono text-xs text-[#B91C1C]">
                  {this.state.errorMessage || 'Unknown UI error'}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={this.handleReloadView}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Reload View
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
