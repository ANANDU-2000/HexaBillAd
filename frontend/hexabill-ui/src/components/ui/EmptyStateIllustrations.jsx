/**
 * Minimal Apple-inspired layered SVG empty-state illustrations.
 * Deliberately restrained: crisp geometric layers, HexaBill palette (#0066CC, #EEF5FF, #DCEBFD, #1E7D36),
 * zero cartoon clutter or neon gradients.
 */

// One soft colour block per area, so an empty screen still says where you are.
export const EMPTY_TINTS = {
  documents: { block: '#E8F1FD', ink: '#0066CC' },
  payments: { block: '#E6F6EB', ink: '#1E8E3E' },
  people: { block: '#F3EAFB', ink: '#8944AB' },
  products: { block: '#FFF3D1', ink: '#9A6700' },
  search: { block: '#EDF0F5', ink: '#4B5563' },
  delivery: { block: '#E3F5F3', ink: '#0F766E' },
}

function CardShell({ children, kind = 'documents', width = 176, height = 120 }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="select-none"
    >
      <defs>
        <filter id="hb-es-shadow" x="-16%" y="-16%" width="132%" height="145%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#1D1D1F" floodOpacity="0.08" />
        </filter>
        <linearGradient id="hb-es-blue" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3399FF" />
          <stop offset="100%" stopColor="#0066CC" />
        </linearGradient>
      </defs>
      <rect x="0" y="4" width={width} height={height - 8} rx="24" fill={EMPTY_TINTS[kind].block} />
      {/* The drawings below are laid out on 132 x 104 */}
      <g transform="translate(22 8)">
        <ellipse cx="66" cy="96" rx="44" ry="6" fill="#1D1D1F" fillOpacity="0.05" />
        {children}
      </g>
    </svg>
  )
}

export function DocumentsIllustration() {
  return (
    <CardShell>
      {/* Back tilted sheet */}
      <rect x="30" y="18" width="58" height="72" rx="10" transform="rotate(-7 30 18)" fill="#E4ECF7" />
      {/* Front main sheet */}
      <g filter="url(#hb-es-shadow)">
        <rect x="38" y="14" width="60" height="74" rx="10" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.05" strokeWidth="1" />
      </g>
      {/* Header accent line */}
      <rect x="48" y="26" width="26" height="5" rx="2.5" fill="url(#hb-es-blue)" />
      {/* Body lines */}
      <rect x="48" y="38" width="40" height="4" rx="2" fill="#E3E6EC" />
      <rect x="48" y="47" width="32" height="4" rx="2" fill="#ECEEF3" />
      <rect x="48" y="56" width="38" height="4" rx="2" fill="#ECEEF3" />
      {/* Summary row */}
      <rect x="48" y="69" width="18" height="5" rx="2.5" fill="#DCEBFD" />
      <rect x="74" y="69" width="14" height="5" rx="2.5" fill="#0066CC" fillOpacity="0.7" />
      {/* Small floating plus badge */}
      <circle cx="96" cy="22" r="10" fill="url(#hb-es-blue)" />
      <path d="M96 18v8M92 22h8" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
    </CardShell>
  )
}

export function PaymentsIllustration() {
  return (
    <CardShell kind="payments">
      {/* Back slate card */}
      <rect x="20" y="32" width="76" height="48" rx="10" transform="rotate(-6 20 32)" fill="#E5EBF5" />
      {/* Front card */}
      <g filter="url(#hb-es-shadow)">
        <rect x="30" y="24" width="76" height="50" rx="10" fill="#FFFFFF" stroke="#D1D9E6" strokeWidth="1" />
      </g>
      {/* Card chip */}
      <rect x="40" y="35" width="14" height="10" rx="3" fill="#DCEBFD" />
      {/* Amount bars */}
      <rect x="40" y="53" width="32" height="4" rx="2" fill="#E3E6EC" />
      <rect x="40" y="61" width="22" height="3.5" rx="1.75" fill="#ECEEF3" />
      {/* Crisp green check badge */}
      <circle cx="96" cy="28" r="11" fill="#34C759" />
      <path d="M91.5 28.2l3 3 6-6.2" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </CardShell>
  )
}

export function PeopleIllustration() {
  return (
    <CardShell kind="people">
      <rect x="24" y="26" width="84" height="26" rx="9" fill="#E9EEF6" />
      <g filter="url(#hb-es-shadow)">
        <rect x="28" y="42" width="76" height="34" rx="10" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.05" strokeWidth="1" />
      </g>
      <circle cx="44" cy="59" r="9" fill="#F2E8FB" />
      <circle cx="44" cy="56.5" r="3.2" fill="#AF52DE" />
      <path d="M38.5 65c1.1-2.5 3.1-3.6 5.5-3.6s4.4 1.1 5.5 3.6" fill="#AF52DE" />
      <rect x="59" y="54" width="34" height="4" rx="2" fill="#D8DDE6" />
      <rect x="59" y="62" width="22" height="3.5" rx="1.75" fill="#E9ECF1" />
    </CardShell>
  )
}

export function ProductsIllustration() {
  return (
    <CardShell kind="products">
      <g filter="url(#hb-es-shadow)">
        <path d="M66 16l30 16v36L66 84 36 68V32l30-16z" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.06" strokeWidth="1" />
      </g>
      <path d="M66 16l30 16-30 16-30-16 30-16z" fill="#EEF5FF" />
      <path d="M66 48v36L36 68V32l30 16z" fill="#F7F9FC" />
      <path d="M66 48l30-16v36L66 84V48z" fill="#E5EEFA" />
      <path d="M51 24l30 16" stroke="#0066CC" strokeOpacity="0.45" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="96" cy="24" r="9" fill="#FFCC00" />
      <path d="M96 20v8M92 24h8" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
    </CardShell>
  )
}

export function SearchIllustration() {
  return (
    <CardShell kind="search">
      <g filter="url(#hb-es-shadow)">
        <rect x="26" y="18" width="66" height="62" rx="10" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.05" strokeWidth="1" />
      </g>
      <rect x="36" y="30" width="40" height="4" rx="2" fill="#DCEBFD" />
      <rect x="36" y="40" width="46" height="4" rx="2" fill="#E6EAF0" />
      <rect x="36" y="50" width="34" height="4" rx="2" fill="#ECEFF4" />
      <rect x="36" y="60" width="28" height="4" rx="2" fill="#ECEFF4" />
      <circle cx="84" cy="58" r="14" fill="#FFFFFF" stroke="#0066CC" strokeWidth="3" />
      <path d="M94.5 68.5L103 77" stroke="#0066CC" strokeWidth="3.2" strokeLinecap="round" />
    </CardShell>
  )
}

export function DeliveryIllustration() {
  return (
    <CardShell kind="delivery">
      <g filter="url(#hb-es-shadow)">
        <rect x="24" y="30" width="56" height="42" rx="8" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.05" strokeWidth="1" />
        <path d="M82 44h16l12 14v14H82V44z" fill="#FFFFFF" stroke="#000000" strokeOpacity="0.05" strokeWidth="1" />
      </g>
      <rect x="34" y="42" width="30" height="5" rx="2.5" fill="#0F766E" fillOpacity="0.8" />
      <rect x="34" y="53" width="22" height="4" rx="2" fill="#E3E6EC" />
      <path d="M88 50h8l7 9H88v-9z" fill="#CDEDE9" />
      <circle cx="42" cy="74" r="9" fill="#374151" />
      <circle cx="42" cy="74" r="3.5" fill="#FFFFFF" />
      <circle cx="94" cy="74" r="9" fill="#374151" />
      <circle cx="94" cy="74" r="3.5" fill="#FFFFFF" />
    </CardShell>
  )
}

export function resolveEmptyIllustration(kind, title = '') {
  if (kind) return kind
  const t = String(title || '').toLowerCase()
  if (/match|filter|search|result/.test(t)) return 'search'
  if (/payment|receipt|collection/.test(t)) return 'payments'
  if (/deliver|route|driver|vehicle/.test(t)) return 'delivery'
  if (/customer|supplier|user|contact|staff/.test(t)) return 'people'
  if (/product|stock|item|inventory/.test(t)) return 'products'
  if (/quotation|quote|invoice|agreement|certificate|document|purchase|bill|return/.test(t)) return 'documents'
  return 'documents'
}

export default function EmptyStateIllustration({ kind = 'documents' }) {
  switch (kind) {
    case 'payments': return <PaymentsIllustration />
    case 'people': return <PeopleIllustration />
    case 'products': return <ProductsIllustration />
    case 'search': return <SearchIllustration />
    case 'delivery': return <DeliveryIllustration />
    case 'documents':
    default:
      return <DocumentsIllustration />
  }
}
