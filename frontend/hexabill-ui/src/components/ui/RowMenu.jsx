import OverflowMenu from './OverflowMenu'

/** Quiet icon-only "..." for a row's secondary actions. Same items as OverflowMenu. */
export default function RowMenu({ items, label = 'More actions' }) {
  return (
    <OverflowMenu
      items={items}
      label={label}
      buttonClassName="!min-h-9 !min-w-9 !px-0 !bg-transparent hover:!bg-black/[0.05] text-neutral-600 rounded-full max-xl:!min-h-11 max-xl:!min-w-11"
    />
  )
}
