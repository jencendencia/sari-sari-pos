# Sari-Sari POS

A simple desktop point-of-sale for a small neighbourhood store. Built for one
person behind the counter: scan a barcode, take cash, give change — and keep
the stock list honest without typing much.

## What it does

**Getting around**
- Every tab carries its own key, printed at the bottom of the tab: **Ctrl+S**
  Sell, **Ctrl+I** Inventory, **Ctrl+A** Sales, **Ctrl+R** Reports, **Ctrl+U**
  Utang, **Ctrl+G** GCash, **Ctrl+L** Load and **Ctrl+M** Money. Pressing one
  opens that screen from wherever you are, so the counter never needs the mouse
  to move between screens. A dialog keeps the keyboard while it is open, and a
  locked app takes no keys at all.

**Sell (the screen it opens on)**
- The barcode scanner field is always ready. Scan an item and it lands in the
  cart with its name, price and picture.
- A scanner is just a fast keyboard, so scanning also works when the field is
  not clicked first.
- Unknown barcode? The app asks whether to add it as a new product right away.
- No barcode on the item (sachets, loose goods)? Press **Find item by name**.
- Quantity with big + / − buttons. Every line has its own **✕ Remove** button,
  for when the customer changes their mind about one item — the total updates
  at once, stock is untouched (nothing is sold until *Complete sale*), and an
  **Undo** toast appears so a mis-tap is never a disaster. Tapping **−** on a
  quantity of 1 removes that line too.
- **The cart works from the keyboard.** The line just scanned or added is
  highlighted with a green edge, and that highlight is what the keys act on:
  **+** / **−** add or take one, **↑** / **↓** move the highlight between lines,
  **Delete** removes the highlighted line (with the usual Undo toast), and
  **F4** — or the keypad's **\*** — turns its quantity into a box: type the
  figure and press **Enter** (Escape gives it up). Clicking a line also
  highlights it. These keys only work while the scan box is empty, so a barcode
  or a product name being typed is never mistaken for a shortcut; between sales
  it is just scan, **+**, scan, **+**.
- **Favourite-item hotkeys.** An item can be given one key, **Ctrl+1** to
  **Ctrl+9**, in the product form. Pressing that key on the Sell screen puts one
  of the item in the cart — no scanning, no search, and it works even while the
  scan box has text in it, because Ctrl is not typing. The key is printed as a
  small badge on the item's inventory row and beside it in **Find item by
  name**, so the pairing can be looked up without remembering it. One key
  belongs to one item: choosing a key an item already has takes it off that
  item. A key nothing is set to does nothing at all.
- **Utang (credit).** In the pay screen, **📒 Utang — charge to a customer**
  puts the sale under a name: the items come off the shelf, whatever the
  customer hands over today is money taken, and the rest waits on the **📒
  Utang** tab. There, each name shows what it still owes with every charge
  dated, **💵 Pay** records a part payment or a full one, and **📄 Save the list
  as PDF** prints who still owes what, oldest first. Unpaid utang is never
  counted in the day's takings; it is added on the day it is paid, and voiding
  the sale takes its utang off the list too.
- **⭐ Show favourite items** (or **F11**), under **Cancel this sale**, opens
  every favourite in one dialog in key order, with its picture, price and how
  many are already in the cart. Pressing a row adds one to the sale and keeps
  the dialog open, so several can go in without scanning; **Close** returns to
  the cart.
- **✅ Complete sale (F1)** is the way through the counter. It opens a two-panel
  screen: the cash box on the left, already filled in as the exact total, and the
  receipt it will print on the right. If the customer hands over a bigger note,
  type it instead — the first digit replaces the filled-in total — and the
  receipt and the **change due** update as you type; **🖨 Print receipt** under
  the preview prints that slip. The keypad and one-tap shortcuts for
  ₱50/₱100/₱200/₱500/₱1,000 and *Exact* are still there. Pressing **F1** (or
  **Enter**) books the sale and closes the screen at once — stock goes down, the
  cart empties, the change is said one last time, and the scanner has the cursor
  back for the next customer. The button stays greyed out until something is in
  the cart.
- **🏷️ Check price** answers “magkano ‘to?” without touching the sale. Scan a
  barcode **or type part of the item name** — the name, price and stock appear
  in big type. A few digits of a barcode also work. When several items match,
  they are listed underneath and tapping one shows its price. Nothing is added
  to the cart and no stock is touched.
- **🧊 Freeze this sale** parks the current cart so you can serve someone else.
  A frozen sale is stored in the database with its own button in **Frozen
  sales** (the badge counts them); **Bring back** puts the items and quantities
  straight back in the cart, or **Delete** throws it away. Stock is only
  reduced when a sale is finished, never when it is frozen.

**Inventory**
- Every product with name, barcode, price, stock on hand and picture.
- Product names are **proper-cased for you**: the first letter of every word
  is capitalised when you leave the field or save, so `safeguard soap 110g`
  is stored as `Safeguard Soap 110g`. Only capital letters are added — brand
  spellings like `Coca-Cola` or `3IN1` are never rewritten.
- **Original price (₱)** — what the shop paid for the item — is typed right
  beside the selling price when adding or editing a product. It shows in the
  inventory list under the price, and is **never shown on the Sell screen**:
  the cart, the receipt and the price checker only ever use the selling price.
  Leave it empty and no extra line appears. It is also what **profit** comes
  from: selling price minus original price, times how many were sold. Five
  Onion Rings at ₱9.00 with an original price of ₱7.40 makes ₱45.00 of sales
  and ₱37.00 of stock, so ₱8.00 of profit. The figure is **frozen onto each
  sale when it is rung up**, so changing a price later never rewrites an old
  day's profit. Leave it blank and the sale shows no profit at all rather than
  pretending every peso taken was earned.
- Scanning a barcode that is not in the inventory **looks it up online**: the
  name, brand, size and a product picture are filled in. If the catalogue has
  a price for it, the **SRP is converted to pesos and put in the Price field**
  — with the words *check it before you save* — so scanning often means no
  typing at all. A price you have already typed is never overwritten, and when
  nothing is priced online the app says *No price on the internet for this
  item — type the SRP* instead of leaving you guessing. (The free catalogues
  price in US dollars, so the peso figure comes from a daily rate check and is
  rounded to a whole peso; the rate is cached for 24 hours.) The same works
  with the **🔎 Look up** button in the product
  form. It tries free, keyless catalogues in this order — Open Food Facts,
  Open Beauty Facts, Open Products Facts, then a general UPC catalogue — and
  says plainly when nothing is online.
- **Scanning a barcode anywhere on this screen shows that item** — in the
  search box, or with nothing focused at all (a scanner is just a fast
  keyboard). On the inventory screen a scan never lands in the cart: it
  displays the product on its own with a *Scanned: …* bar and a **✕ Show all**
  button for the full list, leaves the search box empty for the next scan, and
  focuses it. Codes match even when the scanner sends a UPC-A as 12 digits and
  the catalogue stored EAN-13 (leading zeros and spaces are ignored). An item
  that is not stocked says *No product in your inventory has barcode …* and the
  full list stays put.
- The search box (**Search name or barcode**) filters as you type; pressing
  Enter on ordinary words keeps them and keeps the filter.
- **Favourite key** in the product form sets the **Ctrl+1 … Ctrl+9** shortcut
  the Sell screen uses for that item; **Not set** leaves it without one.
- Stock shows a plain-English flag: *In stock*, *Running low*, *Out of stock*.
- The stock figure sits beside its plain-English flag; it is not typed into
  directly. Stock moves when a sale is completed, when **＋ Add quantity** is
  used, or when the product is edited.
- **＋ Add quantity** on a row opens a box with the product's name and one
  field: how many are being added. It says what the count is now and what it
  will be, and **OK** puts exactly that many on the shelf — a whole delivery in
  one go. **Cancel** changes nothing.
- **📋 Report** on a row shows every quantity added to that product: the date
  and time of each entry, how many went on the shelf, the total added and the
  stock on hand now, newest first. **＋ Add quantity** is what records here; a
  sale only takes stock away, so it never appears in the report.
- **🙈 Hide** on a row takes an item out of sale without deleting it. It leaves
  the list, **Find item by name**, **Check price** and the scanner (scanning it
  anyway says *is hidden — press Show in Inventory*), while the record and its
  sales stay in the database. The **Hidden** chip beside the search box counts
  what is hidden and toggles those rows back into view — dimmed, dashed, with a
  *Hidden* badge and a **👁 Show** button — and the chip only disappears when
  nothing at all is hidden.
- **🗑 Delete** on a row removes the item for good, after a confirmation that
  names it (**No, go back** cancels). It is also still there in the product
  form. Past sales keep their own copy of what was sold, so history is never
  rewritten — but a delete cannot be undone, which is why it asks first.
- Pictures come from three places: **find one on the internet** (searches free
  photo libraries and saves the picture into the app), **paste a picture link**
  and download it, or **choose a file from this computer**.
- The picture a barcode lookup finds is downloaded for you, and it retries once
  before giving up — a dropped connection is what usually makes it fail. If it
  still cannot get through, the reason is shown in plain words (*the website
  answered 404*, *no answer from the website*) and the app **searches pictures
  for that product automatically**, so you only have to tap the one you like.

**Sales**
- Today's money, number of sales and items sold, plus a list of finished sales.
- Pick a **Day**, or type an **Item**, to narrow the list. The line beside the
  boxes says how many sales were found and the **profit** they made, added up
  over every sale found — not just the page on screen. Voided sales are left out,
  and a dash means no item in those sales has an Original price typed, so there
  is no profit to count. **✕ Show all** puts the everyday list back.
- **Hide** on a row puts it out of the way without touching the books: the sale
  still counts in the day's money and profit, and its stock is not changed. The
  **Hidden** chip above the list counts the sales put away; press it to show
  them — dimmed and dashed — and **Unhide** brings one back for good.
- Any receipt can be reopened and printed again.

**GCash** (💸 in the tab bar)
- Cash in and cash out are recorded here, apart from the sari-sari sales: no
  item is sold, no stock moves, and none of it goes into the day's sales
  figures.
- Pick **Cash in** or **Cash out**, type the amount, the GCash **reference
  number**, and the **Payment** — the fee you charge on top of the amount, if
  any — then press **Save GCash**. The record is listed at once with its time,
  type, reference and a signed amount — **+** for cash in, **−** for cash out —
  with the fee in small type under the amount, so the day can be checked against
  the GCash app. The fee is optional and may be left at ₱0.00.
- Every record has **✏️ Edit** and **✕ Delete** on its row. **Edit** opens the
  record with its type, amount, reference and fee ready to be corrected — the
  same time and day are kept, and the day's cards follow the correction at
  once. **Delete** asks first — *No, go back* is the button that starts
  selected — then takes the record out of the day's figures. A deleted record
  cannot be brought back, so correct a wrong one with **Edit** instead.
- The cards above the form describe one day — today, or the day picked in the
  **Day** box: **GCash change**, **Cash in**, **Cash out**, **Service fee** and
  **Left in GCash**. Every figure is added up from the whole day in the
  database, so nothing is missed however busy it was.
- **GCash change today** is the money you left in GCash to give out as cash out
  (say ₱1,000). Click that card to set or change it. Each day keeps its own
  figure, so a new day opens at ₱0.00 on its own without anyone clearing it, and
  **Left in GCash** is that day's change plus what came in, less what went out.
  Clicking the card while an earlier day is shown edits that day's figure.
- Pick a date in the **Day** box to look back at that day's GCash records,
  however far back it is; **✕ Show all** puts the newest ones back. The cards
  then describe that day too, so an old day can be read and checked in full.
- The amount and the reference number are both required, and are checked in the
  main process before anything is written.
- The cash a GCash transaction moves is part of the shop's money, so it shows on
  the **Money** screen: a cash in brings the amount to the counter, a cash out
  takes it away, and the fee you charged stays in the drawer.

**Load** (📲 in the tab bar)
- A load bought on Shopee and sold to a client is recorded here with the two
  amounts that matter: **Paid in Shopee** — what the load cost you — and **Paid
  by client** — what the customer handed over. Type ₱45 and ₱55 and the profit
  is ₱10, worked out as you type so a typo is seen before it is saved.
- **Save load** keeps the record with its time and an optional note (for example
  *Globe 50 load*), and the list beneath shows what each one cost, what it sold
  for and the profit between them. A client who paid less than Shopee was paid
  is shown as a loss in red, not hidden.
- The cards add up today: **Profit today**, **Loads today**, **Paid in Shopee
  today** and **Paid by clients today**, all added up by the database over the
  whole day. The **GCash** screen shows the same day's load profit as its own
  card; press it to come back here.
- Load profit is money the shop keeps, so the **Counter** on the **Money** screen
  counts it in — it is never typed there a second time. **✕ Delete** asks first,
  and the PIN is asked for when one is set.

**Money** (💰 in the tab bar)
- The **Counter** is counted for you and is never typed in: every sale that was
  not voided (an utang sale counts only the part paid at the counter), every
  utang payment collected, load profit, the cash a GCash cash in brought in and
  the fee you charged, less the cash a GCash cash out handed over and less every
  **Money out** whose source is **Counter** or **GCash**. Its card shows those
  parts beneath the balance, so the figure can be followed.
- Everything else is a pot you keep money in — the **rice bowls**, **capital**, a
  bank, a relative holding the day's sales. Pick **Money in** or **Money out**,
  type the source, the amount and an optional note, then press **Save money**.
  Each source's balance is everything put in for it less everything taken out,
  and **Money on hand** adds the counter and every one of those sources together.
- Typing **Counter** or **GCash** as **Money in** is refused, because that cash is
  already counted — the app says so in plain words. Both are still allowed as
  **Money out**, which is how cash leaves the drawer: a supplier, a delivery, a
  withdrawal. The GCash wallet itself is kept on the GCash screen; only the cash
  it moves belongs to the counter.
- Rows typed before the counter was counted — **Store**, or **GCash** as **Money
  in** — are still listed, but they are **not counted**, because the counter and
  the GCash screen already hold that cash. Each carries a **Not counted** badge,
  and a note above the cards says how much is being left out and why, so money on
  hand is never short without an explanation. Press **➕ Count it** on one to keep
  that money under a pot you keep yourself (*Capital*, *rice bowls*): it counts
  again under that name. Counter and GCash are refused there, in plain words,
  since they are counted already. Delete the row instead if the counter has the
  cash.
- The cards show one card per pot with its balance; press a typed card to fill
  the form with that source. Sources already used are offered in the **Source**
  box, so the same name keeps its money on one line. **Money in today** and
  **Money out today** count only what was typed in today, and a row left out of the
  total is not added in.
- **End today** counts the day and keeps the close above the form: the shop's
  profit, the money taken, the utang collected today, what customers still owe,
  GCash cash in, cash out, fee and what is left, the money taken out today, the
  counter and the money on hand. It asks first — *No, go back* starts selected —
  and pressing it again replaces that day's close. It never adds a peso to a
  balance: the sales, utang and GCash it counts are already in the books.
- Every entry is listed with its time, source, note and a signed amount — **+**
  for money in, **−** for money out — and **✕ Delete** asks first, then removes
  it and changes that source's balance. The balances are added up by the
  database over every entry, not just the newest ones on screen.

**Store settings** (⚙️ in the top bar) sets the store name printed on receipts
and the low-stock warning level.

**PIN for void and delete** (also in ⚙️ Store settings)
- Set 4 to 8 digits in Settings and press **Save**. After that a sale can only
  be **voided**, and an item, a GCash record, a load or a frozen sale only
  **deleted**,
  once the PIN is typed into the box that appears — Cancel or Escape leaves
  everything as it was. Type a new PIN to change it, or tick **Remove the PIN**
  to stop being asked.
- The PIN is stored as a salted SHA-256 hash in the database, never as the
  digits themselves, so it cannot be read back out of the file. A wrong PIN is
  said inside the dialog and nothing else happens.
- With no PIN set the app asks nothing, so an unset store works exactly as
  before.

**Updates**
- Also in ⚙️ Store settings: **🔄 Check for updates**. The installed app asks
  the GitHub release whether a newer version exists and answers in plain words
  (*You already have the newest version.* / *Version 1.1.0 is ready to
  download.*). Nothing is downloaded until the button is pressed, a progress
  bar shows the download, and **🔁 Close and install** restarts the app on the
  new version — closing the app after a finished download installs it too. The
  version you are running is shown above the button.

**Backup**
- Also in ⚙️ Store settings: **💾 Back up now** writes two dated files into a
  `backups` folder beside the database and reports both: a copy of the whole
  database — products, sales, frozen sales and settings — and a matching
  `sari-pictures <date>.zip` of the pictures those items point at. **📂 Open
  the folder** goes straight there so they can be copied to a USB stick.
  The database copy is made with SQLite's `VACUUM INTO`, so it is consistent
  even while the app is being used and the live file is never touched. Each
  press makes a new pair; nothing is overwritten.
- **Backing up by itself** can be left on in the same panel: once a day, a few
  seconds after the app opens, it writes an automatic copy and keeps only the
  newest few — `sari-pos-auto <date>.db`, seven copies by default (1–30). Older
  automatic copies are deleted for you; the copies made with **💾 Back up now**
  are never touched. The panel says when the last automatic copy was made, and
  the day is remembered in the database, so reopening the app does not make
  another one.
- The zip holds **only the pictures linked to an item**, not the leftovers of
  old searches sitting in the same folder, and each entry keeps its original
  file name — so unzipping the archive back into the `pictures` folder
  restores every product image exactly. A linked picture that is missing on
  this computer is reported instead of being skipped silently.

## Running it

```
npm install
npm start
```

To build the Windows installer (`dist/SariSariPOS.Setup.<version>.exe`, plus
its `.blockmap` and `latest.yml`):

```
npm run dist
```

The installer name is deliberately dot-separated with no spaces: GitHub keeps
asset names as they are, so `latest.yml` can never point at a filename that
404s — the usual cause of failed auto-updates. Publishing a release uploads
those three files:

```
gh release create v<version> \
  "dist/SariSariPOS.Setup.<version>.exe" \
  "dist/SariSariPOS.Setup.<version>.exe.blockmap" \
  "dist/latest.yml" \
  --repo jencendencia/sari-sari-pos \
  --title "v<version>" --notes "..."
```

Requirements: Node.js 18+ and a USB or Bluetooth barcode scanner that types
into the keyboard (almost all of them do).

## How it's built

| File | Role |
| --- | --- |
| `main.js` | Electron main process: window, SQLite data store, picture search/download, auto-updater |
| `preload.js` | The small, explicit API the window is allowed to use |
| `src/index.html` | The three screens and dialogs |
| `src/styles.css` | The visual design: pine & amber counter theme |
| `src/app.js` | Cart, scanning, payment, inventory, receipts and update UI |

Data lives in a **SQLite database** (`sari-pos.db`) inside the app's own data
folder, and pictures are kept beside it — nothing is deleted or overwritten
elsewhere on the computer. SQLite runs through `node-sqlite3-wasm`, so there is
no native compiler to install; it writes a normal `.db` file that can be opened
with any SQLite tool. A JSON file from an earlier version is imported once on
first start and then renamed to `sari-pos.json.migrated` as a backup. Tables:
`products`, `sales` (the line items are stored as JSON in the sale row) and
`settings`.

## Design notes

The interface is built for an older user reading at arm's length: 17px base
text, money at 38–44px, every button at least 46px tall, three fixed tabs that
never move, colour always paired with a word, and no destructive action without
a confirmation. The typeface is Atkinson Hyperlegible, designed for low vision
(with a system fallback when offline).

The palette is "pine & amber": deep pine chrome (`#0c2b29`) frames the screen
top and bottom like a sari-sari store's painted steel grille, amber (`#ffc24b`)
is spent only on money and on the active tab the way a price board spends
yellow, jade (`#0e8f5a`) means go, and red (`#c0271b`) means stop. Everything
else is a cool porcelain neutral so the numbers stay the loudest thing on
screen. All values live as tokens at the top of `styles.css`.
