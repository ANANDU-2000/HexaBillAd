import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { getTheme, setTheme } from '../../utils/theme'

export default function ThemeSwitch({ className = '' }) {
  const [theme, setCurrent] = useState(getTheme)
  useEffect(() => {
    const sync = () => setCurrent(getTheme())
    window.addEventListener('hb-theme', sync)
    return () => window.removeEventListener('hb-theme', sync)
  }, [])
  const dark = theme === 'dark'
  const Icon = dark ? Sun : Moon
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={`flex shrink-0 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-black/[0.05] ${className}`}
      aria-label={label}
      title={label}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
    </button>
  )
}
