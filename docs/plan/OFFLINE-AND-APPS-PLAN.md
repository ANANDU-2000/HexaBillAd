# HexaBill: offline billing, Windows app, Android and tablet app

Plan only. Nothing here is built yet. Written 2027-01-02.

## What you already have

| Item | State |
|---|---|
| Windows app (`apps/desktop`, Electron, installer) | Built. Opens your live website. |
| Android app (`apps/android`) | Built. Opens your live website. |
| Automatic update of the apps | Built. Windows checks every 4 hours, Android every 6 hours. |
| Released to users | **No.** There are no releases yet. |
| Android signing key in GitHub | **Missing.** Android cannot be released without it. |
| Works without internet | **No.** No internet means no billing. |

Two things already help offline work:
- The POS keeps the product list on the device (`utils/posCatalog.js`).
- Each sale carries a one-time key (`pos/saleSubmitKey.js`), so sending it twice does not make two invoices.

## The main idea: one change, both apps

Both apps show the website. If the website can open and bill without internet, then the Windows app,
the Android app, the tablet and the browser all get offline billing together. No second desktop
program to write and maintain.

```
Tablet / phone / PC
  HexaBill screens (saved on the device)
  Products and customers (saved on the device)
  Waiting bills  --->  sent when internet returns  --->  server (the only true record)
```

## Steps, in order

### Step 1. Release the apps as they are (needs internet)
- You create the Android signing key once and add four GitHub secrets (`apps/README.md`, "One-time setup").
- Release version 1.0.0. Install on one tablet and one PC. Use it for a few days.
- Optional: Windows signing certificate, to remove the "unknown publisher" warning.
- Done when: both install, open your company, and update from 1.0.0 to 1.0.1 by themselves.

### Step 2. App opens without internet (look only)
- Save the screens on the device (a "service worker").
- Show a clear "No internet" bar. Product and customer search still works.
- Saving is switched off, with a plain message.
- Done when: airplane mode, close the app, open again, and the POS still appears.

### Step 3. Make bills without internet
- POS only. A bill made offline waits on the device.
- A "3 bills waiting" button shows them and sends them when the internet returns.
- A bill the server refuses (price changed, no stock, customer removed) stays in the list with the
  reason. It is never deleted silently and never sent twice.
- The app warns before sign out or uninstall while bills are waiting.

### Step 4. Print and cash offline
- Print the bill from the device.
- Take cash. Cheque, credit limit and ledger payments stay online only at first.

Reports, VAT return, purchases, ledger edits, users and settings stay online only.

## Decisions I need from you before step 3

1. **Invoice numbers offline.** My suggestion is B, after your accountant agrees.
   - A: print "temporary receipt" offline; the real invoice number comes when sent.
   - B: each device gets its own number series (for example T1-0001), so a real tax invoice prints at once.
2. **Companies with stock lock** (FrozenHub 2 must not bill without stock): offline billing off for them,
   or allowed only up to the last known stock? Offline, two devices can sell the same box.
3. **Which company and which tablet first?** One company, one tablet, for two weeks, before anyone else.

## Automatic updates (how each part reaches users)

| Part | How it updates | What you do |
|---|---|---|
| Website | Push to `main`; Vercel publishes it | Nothing more |
| Server | **Manual** on Render (auto deploy is off) | Start the deploy after the push |
| Windows and Android apps | Raise `apps/VERSION`, push; GitHub builds and releases | Change one number |

Later improvements:
- Let Render deploy by itself only after all GitHub checks pass. The checks have been failing only
  because the security scan asks for a tool version that no longer exists (fix is in this release).
- Keep the server accepting bills from the previous app version, so a tablet that was offline for a week
  can still send them.

## Risks to know
- Bills waiting on a device are lost if the tablet is broken or wiped before they are sent.
- A signed-in tablet holds your product and customer list. Use a screen lock.
- Your sign-in can expire while offline. Step 3 must keep the waiting bills and ask you to sign in again.
- The GitHub repository is public. The apps download updates from it, so if you make it private the
  updates need another home first.

## Tests before offline billing goes to a client
Airplane mode during save; app closed with bills waiting; same bill sent twice; price changed before
sending; stock gone before sending; two tablets selling the last item; sign-in expired; device clock
wrong; old app version sending to a new server.
