import { useNavigate } from 'react-router-dom'
import { Check, ChevronRight, X } from 'lucide-react'
import ProgressBar from '../../components/ui/ProgressBar'
import { DocumentsIllustration } from '../../components/ui/EmptyStateIllustrations'
import { setupProgress } from '../../utils/setupGuide'

// A new company's first steps: what is done, and the one to do next. Everything shown comes from the server's setup status.
export default function SetupGuideCard ({ status, onDismiss }) {
  const navigate = useNavigate()
  const { steps, done, total, next } = setupProgress(status)

  return (
    <section aria-label="Setup guide" data-testid="setup-guide" className="relative rounded-2xl bg-white p-4 shadow-card sm:p-5">
      <button type="button" onClick={onDismiss} className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100" aria-label="Dismiss the setup guide">
        <X className="h-4 w-4" aria-hidden />
      </button>
      <div className="flex items-center gap-4 pr-10">
        <div className="hidden shrink-0 sm:block [&_svg]:h-auto [&_svg]:w-[112px]" aria-hidden><DocumentsIllustration /></div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-bold tracking-[-0.02em] text-neutral-900">Set up your company</h2>
          <p className="mb-2 text-[13px] text-neutral-500">{done} of {total} done</p>
          <ProgressBar value={done} max={total} showValue={false} tone="success" className="max-w-md" />
        </div>
      </div>
      <ol className="mt-3 sm:grid sm:grid-cols-2 sm:gap-x-6">
        {steps.map((step, i) => {
          const isNext = step === next
          return (
            <li key={step.label} className={isNext ? 'sm:col-span-2' : ''}>
              <button
                type="button"
                onClick={() => navigate(step.path)}
                className={`flex min-h-[48px] w-full items-center gap-3 whitespace-normal rounded-xl px-2 py-2 text-left ${isNext ? 'bg-primary-50' : 'hover:bg-neutral-50'}`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${step.done ? 'bg-success text-white' : isNext ? 'bg-primary-600 text-white' : 'bg-neutral-100 text-neutral-700'}`}>
                  {step.done ? <Check className="h-4 w-4" aria-label="Done" /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-[15px] font-medium ${step.done ? 'text-neutral-500' : 'text-neutral-900'}`}>{step.label}</span>
                  {isNext && <span className="block text-[13px] text-neutral-600">{step.hint}</span>}
                </span>
                {isNext
                  ? <span className="shrink-0 rounded-full bg-primary-600 px-4 py-2 text-[13px] font-semibold text-white">Start</span>
                  : <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300" aria-hidden />}
              </button>
            </li>
          )
        })}
      </ol>
      <p className="mt-2 px-2 text-[13px] text-neutral-500">
        Stuck? <button type="button" className="min-h-[32px] font-medium text-primary-700 underline" onClick={() => navigate('/help')}>Open Help</button>
      </p>
    </section>
  )
}
