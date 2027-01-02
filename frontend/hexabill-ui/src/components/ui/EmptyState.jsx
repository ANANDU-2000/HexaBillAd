import { Inbox } from 'lucide-react'
import EmptyStateIllustration, { EMPTY_TINTS, resolveEmptyIllustration } from './EmptyStateIllustrations'

/**
 * Empty state: custom crisp SVG illustration on full-page views, compact icon inside dense tables/cards.
 * `illustration` accepts: 'documents' | 'payments' | 'people' | 'products' | 'search' | 'delivery' (auto-detected from title if omitted).
 */
export default function EmptyState({
  icon: Icon = Inbox,
  illustration,
  title = 'Nothing here yet',
  description,
  primaryAction,
  secondaryAction,
  compact = false,
  className = '',
}) {
  const PrimaryIcon = primaryAction?.icon
  const artKind = resolveEmptyIllustration(illustration, title)
  const tint = EMPTY_TINTS[artKind] || EMPTY_TINTS.documents
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${compact ? 'px-4 py-8' : 'px-6 py-16'} ${className}`}
    >
      {compact ? (
        <div className="hb-empty-tile mb-3 flex h-11 w-11 items-center justify-center rounded-2xl" style={{ background: tint.block, color: tint.ink }} aria-hidden="true">
          {typeof Icon === 'string' ? <span className="text-lg">{Icon}</span> : <Icon className="h-5 w-5" strokeWidth={1.75} />}
        </div>
      ) : (
        <div className="hb-art mb-4" aria-hidden="true">
          <EmptyStateIllustration kind={artKind} />
        </div>
      )}
      <h2 className={`${compact ? 'text-[14.5px]' : 'text-[19px] tracking-[-0.018em]'} font-semibold text-neutral-900 text-balance`}>{title}</h2>
      {description && <p className={`mt-1.5 max-w-sm text-neutral-500 text-pretty ${compact ? 'text-[13px]' : 'text-[14.5px] leading-[1.45]'}`}>{description}</p>}
      {(primaryAction || secondaryAction) && (
        <div className="mt-5 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {primaryAction && (
            <button type="button" onClick={primaryAction.onClick} className="btn btn-primary min-h-[42px] rounded-full px-5 font-semibold">
              {PrimaryIcon && <PrimaryIcon className="h-4 w-4" aria-hidden />}
              {primaryAction.label}
            </button>
          )}
          {secondaryAction && (
            <button type="button" onClick={secondaryAction.onClick} className="btn btn-secondary min-h-[42px] rounded-full px-5 font-semibold">
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
