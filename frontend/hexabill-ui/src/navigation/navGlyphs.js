// Solid glyph for each menu entry (Phosphor, MIT; drawn with weight="fill"). Ids match moreMenuConfig and navTiles.
// One import per file so the dev server does not load the whole set.
import { Archive } from '@phosphor-icons/react/dist/csr/Archive'
import { ArrowUUpLeft } from '@phosphor-icons/react/dist/csr/ArrowUUpLeft'
import { BookOpen } from '@phosphor-icons/react/dist/csr/BookOpen'
import { Buildings } from '@phosphor-icons/react/dist/csr/Buildings'
import { Calculator } from '@phosphor-icons/react/dist/csr/Calculator'
import { CalendarCheck } from '@phosphor-icons/react/dist/csr/CalendarCheck'
import { Certificate } from '@phosphor-icons/react/dist/csr/Certificate'
import { ChartBar } from '@phosphor-icons/react/dist/csr/ChartBar'
import { ChatCircle } from '@phosphor-icons/react/dist/csr/ChatCircle'
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise'
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree'
import { FolderOpen } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix'
import { HandArrowDown } from '@phosphor-icons/react/dist/csr/HandArrowDown'
import { HourglassMedium } from '@phosphor-icons/react/dist/csr/HourglassMedium'
import { House } from '@phosphor-icons/react/dist/csr/House'
import { ListBullets } from '@phosphor-icons/react/dist/csr/ListBullets'
import { MapPin } from '@phosphor-icons/react/dist/csr/MapPin'
import { NavigationArrow } from '@phosphor-icons/react/dist/csr/NavigationArrow'
import { Package } from '@phosphor-icons/react/dist/csr/Package'
import { Percent } from '@phosphor-icons/react/dist/csr/Percent'
import { Question } from '@phosphor-icons/react/dist/csr/Question'
import { Quotes } from '@phosphor-icons/react/dist/csr/Quotes'
import { Receipt } from '@phosphor-icons/react/dist/csr/Receipt'
import { Scroll } from '@phosphor-icons/react/dist/csr/Scroll'
import { ShieldCheck } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { ShoppingCart } from '@phosphor-icons/react/dist/csr/ShoppingCart'
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut'
import { Signature } from '@phosphor-icons/react/dist/csr/Signature'
import { SquaresFour } from '@phosphor-icons/react/dist/csr/SquaresFour'
import { Stack } from '@phosphor-icons/react/dist/csr/Stack'
import { Table } from '@phosphor-icons/react/dist/csr/Table'
import { TrendUp } from '@phosphor-icons/react/dist/csr/TrendUp'
import { Truck } from '@phosphor-icons/react/dist/csr/Truck'
import { User } from '@phosphor-icons/react/dist/csr/User'
import { Users } from '@phosphor-icons/react/dist/csr/Users'
import { Wallet } from '@phosphor-icons/react/dist/csr/Wallet'

export const NAV_GLYPHS = {
  dashboard: House,
  pos: ShoppingCart,
  'billing-history': ClockCounterClockwise,
  'sales-ledger': Table,
  quotations: Quotes,
  'delivery-notes': Truck,
  'returns-create': ArrowUUpLeft,
  pricelist: ListBullets,
  ledger: BookOpen,
  payments: Wallet,
  'pending-bills': HourglassMedium,
  purchases: HandArrowDown,
  expenses: Receipt,
  customers: Users,
  suppliers: Buildings,
  products: Package,
  'stock-adjustments': Stack,
  branches: SquaresFour,
  'my-routes': NavigationArrow,
  'route-map': MapPin,
  reports: ChartBar,
  'daily-close': CalendarCheck,
  'vat-return': Percent,
  'profit-history': TrendUp,
  worksheet: Calculator,
  documents: FolderOpen,
  agreements: Signature,
  'salary-certificates': Certificate,
  users: ShieldCheck,
  settings: GearSix,
  audit: Scroll,
  backup: Archive,
  profile: User,
  help: Question,
  feedback: ChatCircle,
  signout: SignOut,
  more: DotsThree,
}
