# Recording movements

A movement is one line in an item's record: stock coming in, going out, or being corrected. Stores managers and storekeepers record them on [Record movement](/movements/new). Every movement belongs to one project and one item, and nothing is ever deleted.

# The types

Choose the **Movement type** at the top of the screen.

- **Receipt**: goods arriving from a supplier. The price is optional; see [valuation](/help/valuation). You can also enter the supplier and the number on the delivery note; both show on the item card, with anything you enter in your company's own fields. Supplier names already used in the project are suggested as you type: choosing one keeps the [Purchases by supplier](/reports?report=PURCHASES) report tidy. That report counts receipt lines: a delivery of three items counts as three.
- **Issue**: goods leaving the store for use on site. The screen shows the quantity available.
- **Return from site**: unused goods coming back. You can name the issue they came from. A project can't return more of an item than it issued. If the material was issued before you used Raseed Stock, a stores manager adds it with an adjustment.
- **Return to supplier**: goods sent back to the supplier, with the supplier and the delivery note number if you have them. Both kinds of return ask for a reason: Excess, Damaged, Not matching specification, or Other, which needs a note.
- **Adjustment** and **Opening balance**: stores managers only, in their own group of the list. An adjustment is in or out and needs a reason of at least 3 characters. An opening balance is stock already on hand when a project starts.

Moving stock to another project is not a movement type here: use [Transfers](/help/transfers).

# Several items at once

One delivery, or one trip to the site, is often several items. On a receipt or an issue choose **Several items**, or open [Record several items](/movements/several). Enter the project, the date, and the supplier and delivery note or the place once, then add up to 50 items, each with its quantity. An item can be on the list once.

They are recorded together or not at all. If one item is refused, for example because there is not enough of it, nothing is recorded and the message names that item: change it or take it off, then record again. Each item then has its own row on its own card, and is corrected there.

An issue beyond the plan that needs approval is recorded on its own, not in a list.

# A note to sign

After you record a receipt or an issue, choose **Print note** for a PDF with the items and room for the signatures. You can print it again later from [All movements](/movements). An entry of several items is one note. It shows no prices. Printing needs a connection.

Every page carries the note's **Reference**, eight letters and digits. The same reference is on the row in [All movements](/movements), and management and stores managers can find the entry by typing it in the search at the top. If the entry was corrected after you first recorded it, a new copy says so.

# Dates

The date is today unless you change it. It cannot be in the future. A date before today is recorded as back-dated, and the screen says so. Your company sets a back-dating limit in days on the [Company settings](/settings/company) screen, starting at 7. A date older than the limit is refused, and a stores manager records it for you; a stores manager is not held to the limit.

# Not enough stock

When an issue is larger than the quantity available, the screen warns you, but you can still try. The server decides: it refuses any movement that would take an item below zero in that project, with the message "There isn't enough stock for this quantity. Enter a smaller one, or check the item card." This includes a back-dated issue that would leave a later movement short. If a project has a plan and requires approval for issues beyond it, a storekeeper's issue that goes over the plan is sent to a stores manager for approval instead.

# Finding a movement

[All movements](/movements) lists what came in and went out, newest first, for every item. Filter it by type, item and period; stores managers and management also choose a project, while storekeepers and accountants see their own. Voided movements stay on the list, struck through. Press an item's name to open its card on that day, where the buttons are. The screen needs a connection.

# Fixing a mistake

Open the item's card, find the row, and use the buttons on it.

- **Void** cancels the movement. It stays on the card, struck through, and its effect on the balance is reversed. A reason of at least 3 characters is required.
- **Correct** voids the movement and records a replacement with the changed quantity, price or date.
- **Request change** asks a stores manager to decide. It appears for a storekeeper once 24 hours have passed since the movement was first entered; a correction does not restart those 24 hours. The row says **Change requested** until the manager decides.

A stores manager can void or correct any movement directly. Management can void any movement but cannot correct one. A storekeeper can void or correct only a movement they recorded, within the 24 hours. Accountants change no quantity. Transfer rows are not changed here: cancel the transfer instead. A project that is archived offers none of these.

A void or correction can be refused if later entries depend on the movement, for example an issue that has returns recorded against it, or stock that has since been issued.

# Counting the stock

A [stock count](/stock-counts) compares what is on the shelves with the books of one project and puts the difference right. It needs a connection.

1. A stores manager chooses **Start a count** and the project. The sheet lists every item the project has had in stock. A project has one open count at a time.
2. The storekeeper and the stores manager type what they counted. Each count is saved when you leave its box. If you prefer paper, download the blank sheet first. When you type it in, tick **I am typing in a paper sheet** and enter when the paper was counted. If you leave before you are done, the sheet goes on as a paper sheet when you open it again; on another day it asks for the time once more. Press **I am counting on the screen now** to stop. Use **Add an item** for something on the shelf that is not on the sheet.
3. The stores manager opens **Review**: what the books held, what was counted, the difference and its value.
4. **Post count** writes one adjustment for each difference and closes the count. An item nobody counted stays as it is.

You can go on recording while you count. Each item is compared with the books at the moment it was counted, so record what has already come in or gone out before you count it. The review marks an item when something was entered for it afterwards: check its card, or count it again. If the number is still the same, press **Counted again** beside it, or type the same number again on the sheet.

Without a connection, keep the sheet open and go on typing. Each count that is not saved yet says so beside its box, and is saved when the connection returns. If the page closes before then, the counts stay on your phone: open the stock count again on the same phone, and they are sent. Do not log out before then. A number you were still typing waits until you finish it or press **Save as it is**. To type it anew, leave its box and press it again. While a large count is being posted, entries for its items may have to wait a moment.

If more has gone out since than the count allows, posting is refused and names the items to count again.

To undo one adjustment, void it on the item's card. A count that is cancelled changes no stock. When a project is archived, its open count can only be cancelled.

Without a connection you can still record movements; they are sent when it returns, see [working offline](/help/offline).
