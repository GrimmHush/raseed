# Working without a connection

Raseed Stock is built for sites with a weak or missing signal. You can keep recording, and what you record is sent when the connection comes back.

# What works offline

- **Recording movements** on [Record movement](/movements/new): receipts, issues and returns, and for a stores manager adjustments and opening balances. [Several items](/movements/several) on one receipt or issue work too, and wait as one entry.
- **Receiving a transfer** that was sent to your project and is saved on your phone. The [Transfers](/transfers) screen then lists the incoming transfers waiting to be received.
- **The sync screen**, where you see what is waiting.

The items, projects and balances you pick from are the ones saved on the phone the last time it was online, and the Sync screen says when that was. An offline balance may be out of date, so the server checks it again when the entry syncs.

Everything else needs a connection: dispatching or cancelling a transfer, voiding or correcting a movement, requesting an edit, reports, search, settings and billing. The screen tells you when it needs one.

# The queue

An entry you record offline is saved on your phone with the note "Saved on this phone — will sync when online". The sync status in the top bar shows how many entries are waiting, and opens the [Sync](/sync) screen. Do not record an entry a second time: it is listed under **Waiting to sync**.

If entries wait more than 24 hours, the app warns you, because until they sync they exist only on that phone. If you log out with entries waiting, the app asks you to confirm: they stay on the phone, unsent, until you sign in again.

# When the server refuses an entry

The server checks every entry again when it arrives. It may refuse one, for example because the stock is no longer enough, or because the date is now older than your back-dating limit. A refused entry is listed on the Sync screen under **Refused by the server**, with the reason. An entry of several items is refused as a whole, and the reason names the item. Choose:

- **Edit and retry**, to change it and send it again;
- **Retry**, to send it unchanged;
- **Discard**, to remove it from the phone for good;
- **Copy details**, to send them to a stores manager.

If the reason says an entry may already be recorded, check the item's card first. If the movement is there, discard the entry.

# One device at a time

An account works on one device at a time. When you sign in on another device, the first one is signed out with the message that the account was opened on another device. Sign in again to use it there. Entries still waiting on a signed-out phone stay there until that person signs in again.

While the company's subscription is read-only, the server does not take synced entries, and they stay on the phone.

See also [Frequently asked questions](/help/faq).
