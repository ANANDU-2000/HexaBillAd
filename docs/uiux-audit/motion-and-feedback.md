# Motion and feedback

## Motion (`src/index.css`)
- Page enter 180 ms fade and lift, dialogs and sheets slide up in 260 ms, buttons press to 98.5% scale, skeleton shimmer while loading.
- All of it is switched off under `prefers-reduced-motion: reduce`.
- No fake progress bars: loading uses skeletons shaped like the content.

## Sounds (`src/utils/sounds.js`)
- Off by default. The choice is kept per device in Settings > Notifications, with a volume slider and two test buttons.
- Two tones only: a short rising tone when a payment is saved (Payments, Customer ledger, payment dialog, supplier payments) and a double tone when a new alert arrives. Never on ordinary clicks, never repeated within 4 seconds.
- Tones are synthesised with Web Audio, so no audio files ship. Everything a sound says is also shown on screen.

## Alerts
The bell in the top bar is a working notification centre backed by the alerts API (unread count, mark read, mark resolved, mark all, clear resolved, optional browser notifications). Email, SMS and WhatsApp alerts are not offered: they need server work (delivery provider, per-event preferences table and endpoints) before they can be built.
