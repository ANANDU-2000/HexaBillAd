import { useEffect, useId, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

/**
 * "More" menu for secondary page or row actions, so a view keeps one primary button.
 *
 * items: [{ label, icon?, onClick, danger?, disabled?, hidden?, separatorBefore? }]
 * Keyboard: Enter/Space opens, arrows move, Home/End jump, Esc closes and returns focus.
 */
export default function OverflowMenu({ items = [], label = 'More actions', buttonText, buttonClassName = '', showLabel = false, align = 'end', className = '', icon: ButtonIcon = MoreHorizontal }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const menuId = useId()
  const visible = items.filter((i) => i && !i.hidden)

  const focusItem = (index) => {
    const nodes = rootRef.current?.querySelectorAll('[role="menuitem"]:not([disabled])')
    if (!nodes?.length) return
    nodes[(index + nodes.length) % nodes.length].focus()
  }

  useEffect(() => {
    if (!open) { setPos(null); return }
    const rect = buttonRef.current?.getBoundingClientRect()
    if (rect) {
      const menuHeight = Math.min(visible.length * 44 + 16, 360)
      const below = window.innerHeight - rect.bottom
      const top = below >= menuHeight + 8 || rect.top < menuHeight ? rect.bottom + 4 : rect.top - menuHeight - 4
      setPos(align === 'end' ? { top, right: Math.max(8, window.innerWidth - rect.right) } : { top, left: Math.max(8, rect.left) })
    }
    const close = () => setOpen(false)
    window.addEventListener('resize', close)
    document.addEventListener('scroll', close, true)
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    const t = setTimeout(() => focusItem(0), 0)
    return () => {
      clearTimeout(t)
      window.removeEventListener('resize', close)
      document.removeEventListener('scroll', close, true)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
    }
  }, [open])

  if (visible.length === 0) return null

  const onMenuKeyDown = (e) => {
    const nodes = [...rootRef.current.querySelectorAll('[role="menuitem"]:not([disabled])')]
    const i = nodes.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(i + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(i - 1) }
    else if (e.key === 'Home') { e.preventDefault(); focusItem(0) }
    else if (e.key === 'End') { e.preventDefault(); focusItem(nodes.length - 1) }
    else if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); buttonRef.current?.focus() }
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={`relative inline-flex ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={showLabel && !buttonText ? undefined : label}
        onClick={() => setOpen((v) => !v)}
        className={`btn btn-secondary ${showLabel ? '' : 'px-2.5'} ${buttonClassName}`}
      >
        <ButtonIcon className="h-4 w-4" aria-hidden />
        {showLabel && <span>{buttonText || label}</span>}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={pos || { visibility: 'hidden' }}
          className="fixed z-dropdown min-w-[13rem] max-w-[calc(100vw-2rem)] rounded-xl bg-white/95 p-1 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.35),0_0_0_0.5px_rgba(0,0,0,0.10)] backdrop-blur-xl"
        >
          {visible.map((item, idx) => {
            const Icon = item.icon
            return (
              <div key={item.label}>
                {item.separatorBefore && idx > 0 && <div className="mx-2 my-1 border-t border-black/[0.08]" role="separator" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => { setOpen(false); item.onClick?.() }}
                  className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-[14px] xl:min-h-[34px] disabled:cursor-not-allowed disabled:opacity-40 ${
 item.danger ? 'text-error-fg hover:bg-error-bg focus:bg-error-bg' : 'text-text-primary hover:bg-black/[0.05] focus:bg-black/[0.05]'
 } focus:outline-none`}
                >
                  {Icon && <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />}
                  {item.label}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
