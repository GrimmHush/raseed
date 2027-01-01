# Transfers between projects

A transfer moves stock from one project to another in two steps: the sending project dispatches it, and the receiving project confirms what arrived. Both steps are on the [Transfers](/transfers) screen.

# Dispatch

A stores manager or a storekeeper chooses **New transfer**, picks the source project and the destination project, a date, and one or more items with their quantities. An item can appear only once in a transfer. A document number and a note are optional. A storekeeper sends only from their own project; a stores manager can send from any project. Choose **Dispatch**.

The stock leaves the source project at once, as a Transfer out dated on the dispatch date. The same back-dating limit as for any movement applies to that date, and it cannot be in the future. You cannot dispatch more than is available.

Open the transfer and choose **Print note** for a PDF to send with the driver. It lists the items, with an empty column for what arrives and room for three signatures. It shows no prices. The **Reference** on every page is also shown on the transfer.

# In transit

A dispatched transfer has the status **In transit**. While it is in transit the stock counts in neither project: it has left the sender's balance and has not yet reached the receiver's. The Transfers screen has a tab for All, Incoming and Outgoing transfers, and you can filter by status and project.

If a transfer stays in transit longer than the company's "Transfer overdue after (days)" setting, which starts at 3, an alert called "Transfer not received" appears on the [Alerts](/alerts) screen.

# Receive

The people at the destination project, a stores manager or a storekeeper, open the transfer and fill in the form under it: the date received and, for each item, the quantity that actually arrived. Then choose **Confirm receipt**. The received date cannot be earlier than the dispatch date, and a received quantity cannot be more than the quantity sent.

The stock enters the destination project at the cost it left the sender. If you type less than was sent, the line is recorded as short: the transfer shows the status **Short**, its shortfall value, and an alert called "Transfer received short", which stays for 30 days. The missing quantity is not added to the destination.

# Receive the rest

If the missing stock arrives later, open the same transfer. Under **Receive the rest**, enter the date and what has arrived now: the missing quantity is filled in for you, and you can enter less. Use 0 for an item that has not arrived. The date cannot be earlier than the first receipt. You can do this as often as needed, until nothing is missing: the transfer then shows **Received**, and the shortfall and its alert go away. The stock enters at the same cost as the first part. This needs a connection, and the project must not be archived.

# Without a connection

The first receipt works without a connection too: it is saved on the phone and sent when the connection returns, see [working offline](/help/offline).

# Cancel

While a transfer is still in transit, the sending side can choose **Cancel transfer** on it, give a reason and confirm. The sender may be a stores manager, a storekeeper of the source project, or management. The stock goes back to the sending project, and the cancellation cannot be undone. Cancelling needs a connection. Once a transfer has been received, it can no longer be cancelled.

# Finding a transfer

Open any transfer to see its lines, who dispatched and received it, the dates, and the reason if it was cancelled. A transfer's movements also appear on each item's card, with a link back to the transfer.

Roles are explained in [Roles](/help/roles), and how the cost is calculated in [Valuation](/help/valuation).
