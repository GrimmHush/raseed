# How stock is valued

Raseed Stock values stock with a weighted average cost. Each item has its own average in each project, and the item card, which you open from [Items](/items), shows it beside the balance.

# Weighted average cost

The average cost is what the stock on hand cost, weighted by quantity. Each priced receipt moves it. For example, 10 units on hand at 5.00 and a receipt of 10 more at 7.00 give an average of 6.00 for the 20 units.

An issue leaves at the average cost at that moment, and it does not change the average. A return from site comes back at the cost of the issue it names, and at the current average if it names none. A transfer enters the destination project at the cost it left the sender. When the balance reaches zero, the average is cleared, and the next priced receipt starts a new one.

The value of the stock is its quantity times its average cost. The company's currency is only a label shown beside amounts: Raseed Stock does no conversion.

# Price pending

A receipt can be saved without a price: leave the price blank. Its quantity counts at once, so you can issue it, but it carries no cost yet. The card marks the row **Price pending**, and every figure that includes it is **Provisional**: the card says how many receipts are waiting for a price, with a link to the first one, and the dashboard and the reports mark the value as provisional too.

To set the price, open the item's card and choose **Enter price** on the receipt, type the unit price and choose **Save price**. The accountant, a stores manager and management can do this, and a storekeeper only where the project's "Storekeepers may enter prices" setting is on.

# Recalculation

Movements are ordered by their date, and then by when they were recorded. When something changes in the past, Raseed Stock recalculates that item in that project from that movement forward, and every later movement and balance takes its new figure. This happens when:

- a late price is saved on a receipt;
- a movement is recorded with an earlier date than movements already there;
- a movement is voided or corrected.

An issue that comes after a late price is therefore revalued at the new average. Movements before the changed one keep their figures.

A change that would take the balance below zero at any point is refused. A history that already goes below zero, for example imported history, still shows, and the card marks those rows **Below zero here**.

# Where the figures appear

The card shows each movement's unit cost and value and the running balance. The stock valuation report and the dashboard's total stock value use the same figures, and are open to the accountant, the stores manager and management.

See also [Recording movements](/help/movements) and [Transfers](/help/transfers).
