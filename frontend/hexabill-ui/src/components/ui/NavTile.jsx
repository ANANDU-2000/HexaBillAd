import { NAV_GLYPHS } from '../../navigation/navGlyphs'
import { navTileColor } from '../../navigation/navTiles'

/** White solid glyph on the area's colour. Decorative: the label beside or under it names the entry. */
export default function NavTile ({ id, icon: Fallback, className = '' }) {
  const Glyph = NAV_GLYPHS[id]
  return (
    <span className={`hb-navtile ${className}`} style={{ '--c': navTileColor(id) }} aria-hidden="true">
      {Glyph ? <Glyph weight="fill" className="h-[66%] w-[66%]" /> : Fallback ? <Fallback className="h-[62%] w-[62%]" /> : null}
    </span>
  )
}
