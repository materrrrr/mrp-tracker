# Submitting Real MRP to the Chrome Web Store

Everything in `store/` is prepared. What is left is the part only you can do:
a developer account, a live privacy-policy URL, and one decision about the
default tracker address.

## Before you start

- [ ] **Deploy your tracker** (`docs/DEPLOY.md`). Two things below depend on it:
      the privacy policy needs a public URL, and a reviewer needs the extension
      to actually do something when they install it.
- [ ] **Chrome Web Store developer account** — a one-off US$5 registration at
      [chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole).
      Google now requires the account's contact email to be verified before you
      can publish, so do that first; it is a common cause of a stalled first
      submission.

## The decision worth making first

As shipped, the extension defaults to `http://localhost:8000`. That is right for
someone who cloned the repo. It is wrong for the store, for two reasons: a
reviewer who installs it sees an extension that appears to do nothing, and an
ordinary visitor has nothing to point it at.

Pick one:

**A. Default to your deployed tracker** *(recommended if you want installs)*
Set `apiBase` in `extension/background.js` (`DEFAULT_SETTINGS`) to your URL, add
that origin to `host_permissions` in `manifest.json`, and mention in the listing
that people can point it at their own instead. The extension then works the
moment it is installed. You are then running a service other people write to, so
keep `INGEST_TOKEN` set and watch the rate limits.

**B. Keep localhost, and say so plainly**
Leave the default, and open the detailed description with a line like *"Requires
a price tracker you run yourself — see the setup guide."* Honest, and much
lower-traffic. If you take this route, put setup instructions in the reviewer
notes field, because a reviewer will otherwise reject it as non-functional.

Nothing else in the submission depends on which you choose.

## Package

```bash
./store/package-extension.sh
```

Produces `store/real-mrp-<version>.zip`, containing only what runs in the
browser — no tests, no `node_modules`, no build scripts. The script fails loudly
if anything the manifest references is missing from the package, or if a
developer-only file has crept in.

Bump `version` in `extension/manifest.json` for every upload; the store rejects a
re-upload of a version it already has.

## Fill in the dashboard

All copy is in `store/LISTING.md`, ready to paste.

**Store listing tab**
- [ ] Name, summary and description — from `LISTING.md`
- [ ] Category: **Shopping**; Language: **English (India)**
- [ ] Store icon: `extension/icons/icon128.png`
- [ ] Screenshots: the four 1280×800 files in `store/screenshots/`
- [ ] Small promo tile: `store/promo/small-tile.png` (optional but it makes the
      listing look finished)

**Privacy tab**
- [ ] Single purpose statement — from `LISTING.md`
- [ ] A justification for each permission — from `LISTING.md`
- [ ] Data collection: declare **website content** and **user activity**;
      everything else, no
- [ ] Tick all three certifications — all three are honestly true here
- [ ] **Privacy policy URL**: `https://<your-tracker>/privacy.html`. The page is
      built and served by your own deployment — it is `frontend/public/privacy.html`
      and lands at `/privacy.html`. Check it loads before you submit; a
      privacy-policy URL that 404s is an instant rejection.

**Distribution tab**
- [ ] Public, or Unlisted if you would rather share a link than be listed.
      Unlisted still goes through the same review.

## What review will look at hardest

Worth knowing in advance rather than discovering in a rejection email:

- **The `https://*/*` optional permission.** This exists so you can point the
  extension at your own tracker, whatever its address. Reviewers treat wildcard
  host permissions carefully. The justification in `LISTING.md` explains that it
  is optional, requested at runtime for the single origin the user types in, and
  never used for any other host — but be ready to answer a follow-up. If it is
  refused outright, the fallback is to drop it and require users to grant the
  origin manually from `chrome://extensions` → Details → Site access.
- **Does it work?** See the decision above. This is the likeliest cause of a
  rejection, and it is not really about your code.
- **Permissions matching behaviour.** Everything requested is used; nothing used
  is unrequested. That is already true of this manifest.
- **Remote code.** None — every script is in the package. Declare it as such.

First review typically takes a few days. Updates are usually faster, except when
they change permissions, which resets you to the back of the queue.

## After it is published

- The extension id is fixed at publication. If you narrowed `CORS_ORIGINS` on
  your tracker to a `chrome-extension://` origin during development, that id
  changes when you install the published version — update the server.
- Watch the popup's self-test rather than the review dashboard. A retailer
  changing its markup will break extraction long before anyone thinks to leave a
  review about it.
