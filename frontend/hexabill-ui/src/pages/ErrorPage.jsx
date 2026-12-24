import { useNavigate, useLocation } from 'react-router-dom'
import { AlertTriangle, Home, RefreshCw, SearchX, Lock } from 'lucide-react'
import { LoadingButton } from '../components/Loading'

const ErrorPage = ({ status }) => {
  const navigate = useNavigate()
  const location = useLocation()
  // Use location.state when navigated with error info; works with BrowserRouter (no data router)
  const error = location.state?.error || null
  const errorMessage = error?.statusText || location.state?.message || 'An unexpected error occurred'
  // This page is also the catch-all route: with no error handed to it, the address simply doesn't exist (404).
  const errorStatus = error?.status || location.state?.status || status || 404
  const is404 = errorStatus === 404
  const Icon = is404 ? SearchX : errorStatus === 403 ? Lock : AlertTriangle

  const getErrorTitle = () => {
    switch (errorStatus) {
      case 404:
        return 'Page Not Found'
      case 403:
        return 'Access Denied'
      case 500:
        return 'Server Error'
      default:
        return 'Something Went Wrong'
    }
  }

  const getErrorDescription = () => {
    switch (errorStatus) {
      case 404:
        return "The page you're looking for doesn't exist or has been moved."
      case 403:
        return "You don't have permission to access this resource. Contact your administrator if you believe this is an error."
      case 500:
        return 'Our servers encountered an error. Please try again later.'
      default:
        return 'We encountered an unexpected error. Our team has been notified.'
    }
  }

  return (
    <div className="min-h-screen bg-[#F2F2F7] flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl p-8 text-center">
        <div className="mb-6">
          <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl ${is404 ? 'bg-neutral-100 text-neutral-500' : errorStatus === 403 ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-[#D70015]'}`}>
            <Icon className="h-8 w-8" aria-hidden="true" />
          </div>
          {is404 && <p className="mb-1 text-sm font-semibold tabular-nums text-neutral-500">404</p>}
          <h1 className="text-xl font-semibold text-neutral-900 mb-2">{getErrorTitle()}</h1>
          <p className="text-neutral-600 mb-4">{getErrorDescription()}</p>
          {!is404 && (
            <div className="bg-neutral-50 rounded-lg p-4 text-left">
              <p className="text-sm text-neutral-500 font-mono break-all">{errorMessage}</p>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <LoadingButton
            onClick={() => navigate('/dashboard')}
            className="flex-1 bg-primary-600 hover:bg-primary-700 text-white"
          >
            <Home className="h-4 w-4 mr-2" />
            Go to Dashboard
          </LoadingButton>
          {is404 ? (
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg bg-neutral-100 px-4 text-sm font-semibold text-neutral-900 hover:bg-neutral-200"
            >
              Go back
            </button>
          ) : (
            <LoadingButton
              onClick={() => window.location.reload()}
              variant="outline"
              className="flex-1"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Reload Page
            </LoadingButton>
          )}
        </div>

        <div className="mt-6 pt-6 border-t border-neutral-200">
          <p className="text-sm text-neutral-500">
            Need help?{' '}
            <a href="/help" className="text-primary-600 hover:text-primary-700 font-medium">
              Contact Support
            </a>
          </p>
        </div>
      </div>
    </div>
  )
}

export default ErrorPage
