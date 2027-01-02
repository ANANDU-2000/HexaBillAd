import { MessageCircle } from 'lucide-react'
import { paymentReminder } from '../../utils/paymentReminder'

// Opens WhatsApp with the reminder already written. Nothing is sent until the person presses send there.
export default function RemindButton ({ customer, companyName, withLabel = false, className = '' }) {
  const reminder = paymentReminder({
    name: customer?.name,
    phone: customer?.phone,
    balance: customer?.balance,
    // 'HexaBill' is the placeholder shown until the company's own name has loaded.
    companyName: companyName === 'HexaBill' ? '' : companyName,
  })
  if (!reminder) return null
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); window.open(reminder.url, '_blank', 'noopener,noreferrer') }}
      className={`btn btn-secondary min-h-[32px] min-w-[40px] px-2.5 text-[13px] max-xl:min-h-[40px] ${className}`}
      aria-label={`Send a WhatsApp reminder to ${customer.name}`}
      title="WhatsApp reminder (you press send)"
    >
      <MessageCircle className="h-4 w-4 text-[#248A3D]" aria-hidden />
      {withLabel && <span>Remind</span>}
    </button>
  )
}
