# Chrome Web Store listing copy

Everything below is ready to paste into the Developer Dashboard. Character limits
are Google's; the counts in brackets are what these drafts actually use.

---

## Store listing tab

**Extension name** (45 max) — matches `manifest.json`, which is what the store reads:

```
Real MRP — price history
```
[24]

**Summary / short description** (132 max) — also from `manifest.json`:

```
Logs the price and MRP of Indian shopping pages you visit, so you can tell a real discount from an inflated one.
```
[111]

**Category:** Shopping
**Language:** English (India)

**Detailed description** (16,000 max):

```
Real MRP answers one question: was it ever actually that price?

A "70% off" banner is measured against an MRP the retailer chose. If that MRP went up
the week the sale started, the discount is arithmetic rather than a saving. Real MRP
records what a product actually costs over time, so the claim can be checked against
the product's own history.

HOW IT WORKS

Open a product page on Flipkart, Myntra or Amazon.in and the extension quietly notes
the asking price and the struck-through MRP. Nothing is scraped and no site is crawled
— it reads only the pages you were already looking at, once every few hours per
product. Click the toolbar icon to see what that product has been costing, and what
the advertised discount looks like next to the real one:

  MRP INFLATED — 51% advertised, 3% real
  The 51% is measured against an MRP of ₹4,000, but this product has been
  selling at about ₹2,001. Against that, today's price is only 3% off.

Once there is enough history, every product gets one of these verdicts:

  • GENUINE SALE — the advertised discount matches the price history
  • PARTIALLY INFLATED — a real cut, but smaller than the banner claims
  • MRP INFLATED — the discount comes from the MRP, not from the price coming down
  • COSTS MORE THAN USUAL — it is dearer today than it normally is
  • NOT ENOUGH DATA — said plainly, rather than guessing

That last one matters. A product seen twice in one afternoon has no usual price, and
the extension says so instead of inventing a confident answer.

YOU RUN THE TRACKER

This extension has no server of its own. It sends prices to a tracker you run — on
your own machine, or hosted somewhere you control — and the price history belongs to
you. The backend, the dashboard and the extension are all open source, and setting one
up takes a single command. There is no account to create and nothing to subscribe to.

WHAT IT RECORDS

Product data only: the retailer's product id, the title, the price, the MRP, the
product page's address with tracking parameters stripped, and the time it was read.

It does not record your name, email, account, orders, addresses or payment details; it
cannot see any page that is not a product page on those three sites; and it does not
touch your browsing history, searches, cookies or anything you type. The author
operates no service and receives no data whatsoever.

WHEN A SITE CHANGES

Retailers change their page markup without warning, and a price scraper that quietly
starts recording nothing looks healthy for months. This one reads prices from three
different sources in order of reliability and tells you in the popup which one it used
— so if a site changes and a reading has to be guessed from the page layout, or cannot
be made at all, you find out on the next product page rather than months later in the
data.

YOUR DATA, AND ERASING IT

The only thing the tracker stores that points at you rather than at a product is a
random identifier generated when you install the extension, used so a server can
slow down one malfunctioning copy without affecting anyone else. The settings page
shows you what is held against it and erases the link on request. The recorded
prices stay — once the identifier is gone they describe products and nobody else —
and the tracker is yours to delete outright if you would rather.

NOT AFFILIATED WITH ANY RETAILER

Real MRP is an independent tool, not affiliated with, endorsed by or connected to
Flipkart, Myntra, Amazon or any brand. Trade marks belong to their owners. Prices
shown are observations read from pages you opened, not a retailer feed, and they can
be missing, stale or wrong where a site has changed its layout. A verdict is a reason
to look closer, not a statement of fact about a seller — check the retailer's own
page before buying.

OPEN SOURCE

github.com/materrrrr/mrp-tracker — the extension, the API, the dashboard, and the
tests for all three.
```

---

## Privacy practices tab

**Single purpose description:**

```
Real MRP records the price and MRP shown on product pages the user visits on
Flipkart, Myntra and Amazon.in, and shows that product's price history back to
them, so they can tell whether an advertised discount reflects a real price drop
or an inflated MRP.
```

**Permission justifications** — one is required for each permission in the manifest:

| Permission | Justification to paste |
|---|---|
| `storage` | Stores the user's own settings (the address of the price tracker they run), a randomly generated installation identifier used for server-side rate limiting, and a record of which products were recently recorded so the same product is not sent repeatedly. All of it stays on the user's device. |
| `activeTab` | When the user clicks the toolbar icon, the popup asks the page in the active tab which product it is displaying, so it can show that product's price history. Access is granted only by that click and only for that tab. |
| Host permission: `http://localhost:8000/*`, `http://127.0.0.1:8000/*` | The extension sends the price it read to a price-tracking server that the user runs themselves. The default is a server on the user's own machine, so these are the only host permissions requested at install time. |
| Optional host permission: `https://*/*` | Users who host their own tracker on the internet rather than on localhost must be able to point the extension at their own address. The extension does not know that address in advance, so it is requested at runtime, for the single origin the user types into the settings page, at the moment they save it. No request is ever made to any host the user has not entered themselves. |
| Content scripts on flipkart.com, myntra.com, amazon.in | Reading the displayed price and struck-through MRP from a product page is the extension's entire function. The script runs only on product pages on these three retailers and reads only those two prices, the product title and the product identifier. |
| Remote code | None. The extension executes no remotely hosted code. All scripts are included in the package. |

**Data usage — what to declare.** Declare these as collected:

- **Website content** — yes. The price, MRP and title are read from the page.
- **User activity** — yes. Which product pages the user opened, implicitly, since a
  snapshot is created by visiting one.

Declare everything else as **not** collected: personally identifiable information,
health information, financial and payment information, authentication information,
personal communications, and location.

Do not be tempted to declare less than this. "Website content" is plainly true, and
under-declaring is a far more common cause of removal than declaring accurately.

**The three certifications** — all three can be checked honestly:

- Not being sold to third parties: true, there is no third party.
- Not being used or transferred for purposes unrelated to the single purpose: true.
- Not being used or transferred to determine creditworthiness or for lending: true.

**Privacy policy URL:** see `store/SUBMISSION.md` — it has to be a live page before
you submit.

---

## Assets

| Asset | Requirement | Where |
|---|---|---|
| Store icon | 128×128 PNG | `extension/icons/icon128.png` |
| Screenshots | 1280×800 or 640×400, 1–5 of them | `store/screenshots/` (generated) |
| Small promo tile | 440×280, optional | `store/promo/small-tile.png` (generated) |
| Marquee promo tile | 1400×560, only for featuring | not generated; skip it |
