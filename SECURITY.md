# Security Policy

## Supported versions

Backchannel (formerly HNewhere) is distributed as a single userscript that auto-updates from `main`.
Only the latest release is supported -- there are no maintenance branches, and a
fix ships as a new version that existing installs pick up automatically.

| Version    | Supported |
| ---------- | --------- |
| 2.0.0      | Yes       |
| < 2.0.0    | No        |

Your installed version is shown under Settings › General › Updates.

## Reporting a vulnerability

Please report privately rather than opening a public issue, using
[GitHub's private vulnerability reporting](https://github.com/Triglavis/Backchannel/security/advisories/new)
on this repository.

Include what you need to reproduce it: the page or page type, your browser and
userscript manager, and the behavior you observed. A proof of concept helps but
is not required to report something.

This is a small project maintained by one person. Expect an acknowledgement
within about a week. If a fix is warranted it will ship as a version bump, and
you will be credited in the changelog unless you would rather not be.

## What this script can do

Worth stating plainly, because the permissions are broad by necessity:

- **It runs on every `http` and `https` page** you visit, injected by your
  userscript manager, except the addresses its header excludes. Since 2.0.0
  those include about 90 advertising, consent and captcha hosts. Since 1.6.14
  it also loads in frames inside those pages, where it stops almost at once
  except in the reader's own article frame on backchnnl.app and in
  Backchannel's own Settings and composer frames.
- **It listens for one key on every page.** Since 1.6.17, ⌘. (Ctrl+. off Apple
  platforms), or the key you set in Settings › Shortcuts, shows or hides the
  Sidebar. While one of Backchannel's own views, menus or settings is open, it
  also handles the keys that view uses, such as Escape and the Search shortcut.
  Every other key is left to the page, typing in a field included, and no key
  is kept or sent anywhere.
- **It can make cross-origin requests**, via `GM.xmlHttpRequest`, restricted by
  the `@connect` header. Which hosts it *actually* contacts depends on which
  comment sources you have enabled, and on the topics you pick for the front
  page:

  | Source | Hosts contacted | What they are told |
  | --- | --- | --- |
  | Hacker News (search) | `hn.algolia.com` | the URL of each page you visit, with no persistent identifier attached, and the number of a comment you saved without its thread |
  | Hacker News | `hacker-news.firebaseio.com`, `news.ycombinator.com` | story and comment numbers, never the URL of the page you are on. Signed in to Hacker News, the requests to news.ycombinator.com arrive as your account |
  | Reddit | `www.reddit.com` | the URL of each page you visit, and the identifiers of the posts and comments it loads. Since 2.0.0, when Reddit refuses the usual lookups, the URL goes to Reddit's search page instead. Signed in to Reddit, these requests arrive authenticated as your account; signed out, they carry a long-lived device identifier |
  | Reddit (fallback) | `arctic-shift.photon-reddit.com` | the URL of each page you visit, and post or comment identifiers when loading discussions, with no identifier attached. Used when Safari's Userscripts extension has no Reddit tab open, when a response is too large to transfer, for ten minutes after reddit.com refuses a Front Pages list, and for the Reddit comments a Topic Article loads by itself. Since 2.0.0 it is no longer asked when reddit.com refuses a page lookup or a thread |
  | Bluesky (discovery) | `constellation.microcosm.blue` | the URL of each page you visit, with no identifier attached |
  | Bluesky | `public.api.bsky.app` | post identifiers and, for some posts in a Topic Article, the author's handle -- never the URL of the page you are on |
  | X | `publish.x.com`, `t.co` and the pages its links lead to; signed in, also `x.com` and `cdn.syndication.twimg.com` | X is off by default. Without an account it is asked only about X posts the page itself links to, never the URL of the page. Once you sign in to X from Backchannel, the URL of each page you visit is searched on X, under your account |
  | Lobsters | `lobste.rs` | the domain of each page you visit -- never the full address. It has no URL search, so the exact match is made here |
  | Wikipedia | `en.wikipedia.org` | the URL of each page you visit, to find the Talk pages citing it, and then those pages' names to read what was said. Signed in to Wikipedia, these requests carry your session; signed out, they carry a device identifier that lasts a year |
  | Lemmy | `lemmy.world` | the URL of each page you visit, with no account |
  | Mastodon (discovery) | `www.tootfinder.ch` | the domain of each page you visit -- never the full address. An opt-in index of Mastodon posts, not Mastodon, and it holds only people who chose to be searchable |
  | Mastodon (front page) | `mastodon.social` | what that instance is currently linking to and, when you open one of those links in the reader or visit it on its own site, that link's address, to find the posts sharing it |
  | Front Pages | `www.reddit.com`, `news.ycombinator.com`, `lemmy.world`, `lobste.rs` and `public.api.bsky.app`, each only while that source is on | nothing about the page you are on, only a request for the source's general list or for the topics you picked. Signed in to Reddit or Hacker News, those requests arrive as your account |
  | Hypothes.is | `api.hypothes.is` | the URL of each page you visit, to find public annotations on it. No account, signed in or out |
  | *no source enabled* | none | nothing -- the script performs no lookup at all. Kind of weird to use it this way, but no judgements. |

  The script also makes these requests.

  | Host | When | What it is told |
  | --- | --- | --- |
  | `www.youtube.com` and `i.ytimg.com` | when fetching missing titles and thumbnails for YouTube videos | the video ID |
  | `backchnnl.app` | when checking for an app download in the web Reader | the platform name, macOS or iOS |
  | `old.reddit.com` | only when you press vote or reply | the post or comment you are acting on, in a popup window you can see. Nothing at page load |
  | `backchnnl.app` | when the Reddit connection notice is shown | a fixed illustration image, requested without a referrer. No article URL or Reddit session is sent |
  | `topics.backchnnl.app` or `backchannel-topics.triglavis-llc.workers.dev` | when a view uses the shared topic index | an anonymous request for the public index, with the ETag of Reader's copy when it has one. Link and topic matching takes place on your device |
  | `topics.backchnnl.app` or `backchannel-topics.triglavis-llc.workers.dev` | since 1.6.21, when Reader shows Front Pages or a Topic Article or opens a topic link, when Settings shows its Filters, and when Backchannel looks for the event a page you visit belongs to | an anonymous request for the public placement file, the same for everyone, with the ETag of the saved copy when there is one. Links and the page are placed in their topics and events on your device |
  | `topics.backchnnl.app` or `backchannel-topics.triglavis-llc.workers.dev` | since 1.6.21, when Best sorts a Hacker News discussion | an anonymous request for the public file of comment grades, the same for everyone, with the ETag of the saved copy when there is one. Nothing about the discussion you open is sent |
  | `topics.backchnnl.app` | when you open a published Topic Article or load its hidden links | the public topic ID |
  | `en.wikipedia.org`, `commons.wikimedia.org` | when Reader needs a topic image or its credit | short topic subject names and the names of the resulting Wikimedia files. Anonymous requests omit saved link addresses and article bodies |
  | `backchnnl.app` and `topics.backchnnl.app` | when you confirm a topic report for a link in Reader | the Account service issues a five-minute reporting credential. Topics receives that credential, the link address, displayed topic and optional suggestion. Older Reader and Account versions use a session for this request. Backchannel stores a hashed account identifier and drops the link's query and fragment before saving the report. Reports expire after 90 days and are queued for removal on account deletion |
  | `upload.wikimedia.org` or `thumb.wikimedia.org` | when a topic with a verified subject image comes into view | the image address without a referrer. The Topics Worker looks up images using subjects from public feeds |
  | publisher photo hosts and, since 2.0.0, wherever Bluesky, Mastodon or Lemmy says a link's picture is | when Reader shows the picture in the Timeline, on a topic card or in a Topic Article | the image address without a referrer. The browser may include cookies for that host |
  | `cdn.jsdelivr.net` | when your manager fetches the script's declared resources and, with Enhanced PDF support on, when you open a PDF and your manager kept no copy of them or, since 2.0.0, the PDF needs a font, a character table or a picture decoder it does not bring along | only requests for fixed, versioned files. When the page itself has to ask, the request also names the site the PDF is on |
  | the page you open in the reader on backchnnl.app | when that page gives no usable answer from inside its frame, when its address is `http` and, since 2.0.0, when you choose Reader View or a crash reopens the story there | nothing but the request itself: one `GET` without cookies, to read whether it may be framed, whether it is a picture and, when Reader shows it as text, its text |
  | the pages of the articles in the reader's Front Pages and Topic Articles | when a topic has no publisher's photo or description yet and, since 2.0.0, when a link on screen has no picture yet: at most four at a time for the list and four more for a Topic Article | nothing but the request itself: one `GET` without cookies, to read the page's picture, description, date, site name and language |
  | the site of each article in the reader's Front Pages and Queue | when the list shows an article it has no picture for yet | nothing but a request for its icon, `/favicon.ico`, sent without a referrer. Since 2.0.0 the lists in the Sidebar load no pictures or icons |
  | wherever the pictures of an article shown as text are hosted | when Reader shows that article | nothing but the requests for the images and the author's photo, over https and without a referrer |
  | wherever a page you open in the reader says its preview image is | once that page has loaded in the reader, since 1.6.15.1 | nothing but the request for the image, sent without a referrer |
  | the site of each page in your Collection | when the Collection shows a card that has no picture or colors kept for its page, since 1.6.17: at most six at a time, and each card once until the page reloads | nothing but the request itself: one `GET` without cookies, to read the page's picture, colors, fonts and icon |
  | wherever a page in your Collection says its picture and icon are | when Reader's Collection shows its card | nothing but the requests for the images, sent without a referrer |
  | wherever an image in a comment is hosted | only with *Show images in comments* on, and it is off until you turn it on | nothing but the request for the image, over https and without a referrer |
  | the page you ask the reader to scrape | only when you press *Scrape link content* | what any visit tells it: the page opens in a tab of your own browser, signed in if you are |
  | `api.github.com` | once a day while *Check for new versions automatically* is on, and when you press *Check for updates*, since 1.6.18 | nothing but the request itself: one `GET` without cookies for Backchannel's list of releases |

  "Without cookies" means that the script asks your userscript manager to leave
  them out, and the manager carries that out.

- **Automatic source refresh follows your Settings choice.** Settings → Content
  has one Sync schedule for Front Pages. Automatic feed requests run while that
  view is visible. Manual pauses automatic feed and Collection checks; opening
  an article, saving a page or pressing Sync can still request source data.

- **Private reading surfaces use a separate document.** The Sidebar shows
  Queue and Collection in sandboxed frames without fetching previews for those
  links. If a publisher blocks a saved-list frame, that list opens directly
  on Backchannel's HTTPS origin. Sidebar Settings isolates bookmark import
  and exports, hidden links and topics, and disabled sites from the publisher
  in sandboxed frames. If a page blocks those settings, the Sidebar loads the
  same controls in a frame from Backchannel's HTTPS origin, or links to a
  Backchannel Settings window when the page blocks that too. The Sidebar
  composer accepts text in an isolated frame and submits it through a private
  channel. When a publisher blocks the inline script, the Sidebar can load
  the editor on Backchannel's Topics origin. If the page blocks both frames,
  you can open that composer in a separate Backchannel window. The editor's
  network request uses a fixed path without a referrer. The article and
  discussion context passes through private userscript storage. Reader keeps
  notes and drafts in its own document when displaying a publisher page.

- **It checks saved Collection links for new discussion.** A check sends the
  page's address to enabled sources that support checks. Those sources are
  Hacker News search, Bluesky's Constellation and, while Backchannel is reading
  Reddit through it, the Reddit archive. Background
  requests omit fragments, tracking parameters and save dates. Imported
  bookmarks, previously unwatched links and links with other query parameters
  are looked up when you open them. Each automatic check covers up to four
  links whose last check was at least an hour ago. When a count changes, all enabled
  sources look for matching discussions, X included if you signed in to it from
  Backchannel. Backchannel waits for you to view new
  discussion before checking that link again. Checks stop after five
  unanswered attempts. Turning off *Send notifications for watched items* in
  Settings → Notifications stops them all.
- **Browser notifications are optional.** Since 2.0.0 Reader asks for your
  browser's permission only when you press *Allow browser notifications*. A
  notification says that a saved story, or how many of them, has new discussion,
  and appears only while Reader is open. A separate setting, off by default,
  shows the unread count on the installed web app's icon.
- **Enhanced PDF support downloads a copy of pdf.js.** The reader is
  [pdf.js](https://mozilla.github.io/pdf.js/), declared as two `@resource` files
  on `cdn.jsdelivr.net` -- 0.49 MiB for the viewer and 1.25 MiB for its worker,
  1.74 MiB in all, pinned to one version rather than tracking latest. Your
  userscript manager fetches declared resources for you; if it hands back
  nothing, the script fetches the same two URLs itself when the reader opens.
  Since 2.0.0 some PDFs need more files of the same version from the same host:
  a stand-in for a common font, a table for Asian text or a decoder for fax and
  JPEG 2000 pictures. Their names say what kind of text or picture a PDF has,
  not which PDF it is. The script asks through your manager first. Only when
  that fails does the page itself ask. That request names the site the PDF is on
  but not its address. Either way it is a file download from a CDN that carries
  nothing else about you, and the code is only loaded into a page when the
  setting is on and you are on a PDF. Whichever way it arrives, it is only run if
  it is the published one, byte for byte. This is the one thing in the script
  that is not self-contained, which is why the setting is off until you turn it
  on.
- **Reading a PDF means reading the file you already have open.** With the
  setting off, the script reads a PDF's text only on a page that shows it with
  pdf.js itself, as some sites do. With it on, the script's own reader parses the
  bytes instead -- the same bytes your browser downloaded to show you. If the
  browser kept no copy of them, as Chrome does for a PDF you open from another
  site's link, the script asks the PDF's own site for the file once more, the way
  opening it did. It does not ask when it can see that you opened the PDF from
  that same site, since it may be the answer to a form, and it breaks off as soon
  as the file turns out to be larger than 32 MiB. Either way a quoted passage can
  be found on a page that is not on screen yet, and either way nothing about the
  document is sent anywhere else.
   - **None of this happens in Firefox.** Firefox reserves its built-in PDF viewer
  and lets no extension run there, userscript managers included, so on a PDF the
  script never starts: nothing is read, no host is contacted, and no button or
  Sidebar appears. This is a limit of the browser rather than a setting, and it
  applies whatever Enhanced PDF support is set to.
- **`@connect` is a ceiling, not a statement of use.** The header is static, so
  it lists every host any source *could* contact, including sources you have
  switched off. A disabled source issues no requests, except that Reader still
  looks up topic pictures on Wikipedia; otherwise the entry is a permission the
  script is allowed but does not exercise. Since 1.6.14 it also lists `*`,
  for requests to pages on any site: the page you open in the reader, previews
  of listed articles, pages in your Collection, YouTube titles and the pages
  X's short links lead to.
  Tampermonkey may ask before the first such request to a host outside the
  named list. Since 1.6.18 it also names `api.github.com`, for the check for a
  new version.
- **It stores data locally** through `GM.getValue` / `GM.setValue` -- settings,
  per-site Sidebar widths, the zoom level of the last forty sites you visited,
  button position, collapsed threads, seen-comment timestamps, remembered votes
  and your Collection, with each saved page's picture, colors and icon, your
  reading queue, the sites you have hidden, the page color and font you pick
  for read-outs (since 1.6.18), when Backchannel last checked for a new version
  and the notes of any newer ones (since 1.6.18), and anything you write in the
  notepad. It also keeps the sites where you left the Sidebar open, hidden
  links, recent searches, the last page you opened from Backchannel or
  Hacker News, and the picture, colors, icon and description of up to 500 pages
  you saved or opened in the reader. Comments you open, and which Reddit
  threads belong to a page, are kept for reuse within five minutes. Since 2.0.0
  it keeps whether you appear signed in to Hacker News, Reddit and X, without
  an account name, and for each Reader tab the story or topic you have open and
  up to 50 addresses you chose Reader View for, so a reload can bring them
  back. An article you ask the reader to scrape passes through the same storage
  on its way from its tab: the reader removes it once it is shown, and if the
  reader has gone by then it stays until the next scrape replaces it. Temporary
  helper records also retain the requested address and a random code until the
  daily pass below, so delayed openings can close safely without rereading the
  page. On backchnnl.app it also keeps your theme and the reader's two page
  colors in that site's own local storage, under `backchannel:chrome`, so the
  page can take your color before the script runs and, since 1.6.17.1, show the
  reader's frame instead of the promotion page while it loads. If the reader
  has not appeared within four seconds, the page deletes that entry itself.
  Since 2.0.0 that site's session storage, which belongs to one tab, holds a
  random ID for the tab and, while a publisher's original page is on screen, a
  random marker that lets the reader notice a crash. Neither contains an
  address. While a vote, reply, sign-in or Reddit refresh is in progress, a
  short entry with a one-time code and the action sits in that tab's session
  storage on Hacker News, Reddit or X; for a Hacker News reply it includes the
  start of your comment. Since 1.6.20.2 Reader keeps its copy of the public
  topic index in backchnnl.app's own IndexedDB, under
  `backchannel-topic-index`, instead of the userscript manager. Since 1.6.21 it
  asks the Topics Worker again, with the copy's ETag, at the time the Worker
  names for its next refresh, or after three hours when it names none, and
  downloads the index again only if it changed. On other sites the index stays
  in memory. Since 1.6.21 Reader keeps the public placement file in
  backchnnl.app's IndexedDB, under `backchannel-topic-placement`, and other
  sites keep it in the userscript manager, as they do the public comment
  grades. Both are checked for changes the same way. Since 1.6.20.2 Clear cache
  keeps your settings, shortcuts, Collection, notes, drafts, reading queue,
  votes, hidden links, recent searches and account. It also keeps the sites you
  disabled, Sidebar widths, zoom levels, layout and button position, the
  pictures and colors kept for pages, the read-out color and font, the last
  version check, temporary helper records, the last page you opened, the last
  article you scraped and which notices you have seen. It deletes the rest,
  including the topic index, placement file, comment grades, stored comments,
  sign-in status, Reader tabs and which links and topics you have read. A clear
  from the Sidebar records its time, and Reader discards any older copy of the
  index the next time it opens. Since 1.6.17.2 the script is also granted
  `GM.deleteValue`, `GM.deleteValues` and `GM.listValues`, which reach only its
  own stored values. It deletes a value rather than leave an empty one behind,
  and once a day it lists its values and deletes what it no longer reads: what
  older versions left behind, comments stored more than five minutes ago,
  Reader tabs after a week, Front Pages feeds unused for 30 days (a week before
  2.0.0), and when you last visited a discussion, after 90 days. That pass
  reads only the values it needs to decide, and never deletes your Collection,
  queue, notes or settings. The script also holds `GM.openInTab` and
  `GM.closeTab`, for its own tabs on Hacker News, Reddit, X and pages you
  scrape, `GM.getResourceText`, for the pdf.js files, and `unsafeWindow`, to
  read Reddit's form token in the vote and reply window and to work with the
  PDF viewer. Backchannel sends requests to the hosts documented here.
- **Account sync is optional.** The same-origin account API verifies passkeys
  and issues expiring device sessions. The Sidebar shows your account in a
  private frame on Backchannel's own site. It opens a Backchannel Settings window
  for passkeys, creating or deleting the account and changing its email.
  Cloudflare D1 holds public
  credential records, hashed session tokens, the current encrypted snapshot,
  and one previous version. Settings, Collection items, notes, and the reading queue
  are encrypted before upload. Uploading requires a live session and a proof
  derived from the sync key. If the current snapshot is unreadable, Reader can
  offer to restore the previous readable version while preserving local edits.
  Account setup requires a passkey that supplies
  WebAuthn PRF output during an assertion. Reader uses that output to encrypt
  the random recovery key for that passkey. The PRF output and unencrypted
  key stay on the device. Cloudflare holds the encrypted key and a public
  key for checking signatures from Reader. A fresh passkey sign-in upgrades
  older accounts that still store a symmetric verifier. Sign-in releases the
  encrypted key after checking the passkey and creates a session after
  Reader opens the key and proves possession on a single-use challenge.
  Active sessions contain a random device ID, a browser and platform label,
  and a last-active timestamp for the linked-devices list. A verified recovery
  address lets Cloudflare deliver a one-time code. Account recovery checks the
  saved recovery key before replacing the passkey, preserves the encrypted
  snapshot, and revokes old credentials and sessions. Signing out another
  device or all other sessions requires a fresh passkey. Sign-out clears the
  local session and decryption key and requests revocation. The encrypted
  checkpoint lets Reader recognize deletions after you sign back in.
  Deleting the account requires fresh passkey confirmation and removes the
  account, snapshots, encrypted recovery key,
  and all sessions. Reader then asks supported passkey providers to remove
  the credential. Local settings, Collection items, notes, and the reading
  queue remain. Cloudflare D1 backups may retain prior account data for up to
  30 days on the paid plan. [Cloudflare D1 retention](https://developers.cloudflare.com/d1/reference/time-travel/)
- **It keeps what Hacker News answered about the last pages you looked up**, for
  follow-up lookups such as the one after you change sources. Visiting a page or
  opening a story asks again. Since 1.6.15.2 that
  is one stored value holding thirty pages at most, by address. A page is used
  for an hour and dropped the next time a lookup is saved, so the value can
  still name a page for longer than that if you look nothing up in between.
  Before 1.6.15.2 every page had a stored value of its own, named
  `HNewhere:hn_cache:` followed by its address, and none was removed. Since
  1.6.17.2 the daily pass above deletes them.
- **The notepad uses your userscript manager's storage.** Notes are keyed by
  page address or by a PDF fingerprint Reader can verify for that document.
  With Account sync enabled, encrypted notes sync across your devices. The
  export option lets you save notes before clearing your manager's storage.
- **Cloudflare records operational requests.** Backchannel uses these logs
  to run and troubleshoot the site and Account API. The host table above
  describes the requests made while you browse and look up discussions.
- **Diagnostic sharing starts off.** You can opt in during Account signup or
  in Reader under Settings → Account → Manage account → Privacy. The choice
  is part of the encrypted account snapshot and takes effect on each device
  when it syncs. Reports are sent only while signed in with sharing enabled.
  Reports contain an operation, outcome, duration bucket, Backchannel version,
  and source name where relevant. Cloudflare Workers Analytics Engine retains
  these reports for three months. Turning sharing off stops future reports
  on this device immediately and on other devices when they sync.
  [Analytics Engine retention](https://developers.cloudflare.com/analytics/analytics-engine/limits/#data-retention)

## Design decisions that limit the blast radius

- **Sensitive sites are excluded** both in the userscript header and at runtime.
  `isHiddenSite()` blocks anything that is not `http` or `https`, private and
  single-label hostnames, and a list covering webmail, banking, auth flows and
  cloud consoles -- matched on the hostname and on the path, so a sign-in page
  is caught on a host that is otherwise fine. A blocked page
  gets no lookup, no button and no Sidebar, and nothing about it is stored.
  Since 1.6.21 a page that looks like a sign-in form or a web app gets none
  either, unless you arrived from a discussion. PDFs were on
  that list until 1.6.7; they are read like any other page now, and a PDF on an
  excluded host stays excluded.
- **Credentials never leave the site they belong to.** Everything that writes --
  voting and replying on Hacker News and on Reddit -- happens in a
  popup window on that site's own domain, using the session your browser
  already has there. The script never handles either password and never
  posts a session cookie anywhere. Those two are the only sources with write
  access; the rest are read-only.
- **You sign in to a source on its own site.** Since 2.0.0, turning on
  Hacker News or Reddit in Settings, or choosing to sign in to X, opens that
  site in a tab with a one-time code after the `#`. The script in that tab reads
  whether you are signed in and, on X, whether the account is restricted, and
  closes the tab once you are signed in, or right after the check when you turn
  on Hacker News. The status stays on this device and is
  not synced. Logging out on Reddit or X turns that source off in Backchannel.
- **Safari's Userscripts extension reads Reddit in a background tab.** Since
  1.6.18.1, confirming the introduction starts a refresh on `www.reddit.com`,
  using that site's existing session; since 1.6.18.3 that refresh runs in a tab
  the extension opens in the background and closes when finished, where
  1.6.18.1 and 1.6.18.2 used a popup window. Article lists then try
  automatically on their first load and, while one is on screen, on the Sync
  schedule in Settings › Content, every five minutes unless you change it.
  Sync, or a pull on a phone, refreshes them at once. Closing the introduction
  counts as confirming it. The answer is stored locally with the app's data and
  survives cache cleanup. Opening an article in Reader, opening the Sidebar on
  a page, pressing Sync or loading more replies can also open the tab.
  Background page discovery opens no tab and can use cached content or the
  existing archive fallback. An internal `/api/me.json` check determines
  whether sign-in is needed; its account data stays in the Reddit tab. Only
  allowed public feed, post and comment fields return through userscript
  storage, with rate-limit metadata. Cookies, authorization headers, tokens and
  Reddit's modhash are never copied to the calling page or its responses. Each
  read session requires a stored, random code, expires within five minutes,
  accepts only the supported read endpoints, respects server waits, and stops
  if Reddit is disabled. The helper closes when finished through the manager or
  a nonce-bound signal to the helper. Only the current opening operation
  retains a native tab handle; numeric tab IDs are never saved for reuse. A
  same-origin background cleanup helper can signal an interrupted helper
  without taking focus. Navigation elsewhere relinquishes helper ownership.
  Completed markers contain no queued requests and become eligible for cleanup
  after ten minutes. If sign-in returns to an unmarked Reddit homepage,
  Continue is required before that page is used as a helper and closed.
  Settings › Content keeps the explanation under (?). An illustrated notice
  explains Reddit's access changes and session refreshes, with Continue to
  start, and a toast in the Sidebar confirms successful syncs. Other userscript
  managers keep their existing transport.
- **X is searched only after you sign in from Backchannel.** X is disabled by
  default. Without an account, Backchannel looks at up to four X posts the
  article itself links to. It asks `publish.x.com` for each post and `t.co`
  where its links lead, and shows a post only if it links back to the page. The
  page address is not sent to X. X's rules do not allow automated searches and X
  may suspend an account for them, so Backchannel says so before you sign in.
  Being signed in on x.com is not enough to start searches. Once you have signed
  in from Backchannel, looking up a page opens a background `x.com` search tab
  with the page address, using that session; a manager that cannot open tabs
  gets a popup window. Fragments and tracking parameters are removed first, and
  an address with a parameter that looks like a login, key or code is not
  searched. If X restricts the account or asks you to verify it, searches
  pause until your X account settings or an X search page opens normally again.
  Backchannel checks matching shortened links and requests
  public post data before returning post text to the calling page. These checks
  request anonymous transport, though cookie handling and redirect behavior
  depend on the userscript manager. The helper uses the same background cleanup
  and navigation checks as Reddit, and closes when the search finishes. Failed
  cleanup stops further searches until a retry resolves it. Temporary completed
  markers are eligible for cleanup after ten minutes. Turning X off stops an outstanding search from
  returning posts. Searches and the public post service can omit results.
- **Linked device sign-out.** If sign-out requires a passkey from a publisher
  Sidebar, the script opens Account settings on backchnnl.app without an opener
  or referrer. Only a random lookup key travels in the fragment. The manager
  holds the account and target for up to one minute of validity. The window
  checks the active account and linked devices and requires a fresh click and
  passkey confirmation before signing out a device.
- **A popup acts only on a request the script stored for it.** Before it
  opens a popup to vote or reply, the script stores what you asked
  for under a one-time code and puts the code in the popup's address. The
  popup acts only when it finds a stored request of the same kind under that
  code, and casts or posts what was stored, not what the address
  says. A link to Hacker News or Reddit carrying a code of its own finds
  nothing and does nothing. A request is used once, and one not used within
  ten minutes is ignored. Since 1.6.17.3 for votes, and since 1.6.17.4 for
  replies. The address also names the site you came from, after the `#`, which
  browsers do not send to the server.
- **Comment HTML is sanitized** before being inserted, through an allowlist of
  tags and attributes -- applied to every source. Reddit's rendered markdown
  arrives HTML-escaped and is unescaped only to be handed to the same sanitizer.
  Lemmy, and since 1.6.17.1 Reddit's archive mirror, hand over Markdown rather
  than HTML, which is escaped first and only then turned into links and
  quotes, so the only markup in those comments is markup this script wrote. An image is not loaded: inside a link it becomes
  the link's text, and anywhere else it is dropped. With *Show images in
  comments* on, an image with an https address is kept instead, stripped to
  its address and description and loaded lazily without a referrer; any
  other is dropped.
- **The Sidebar is closed to the page it is on.** Since 2.0.0 the Sidebar and
  its notices sit in closed shadow roots on every site except `backchnnl.app`. A
  page can no longer just read which sources you turned on, whether you are
  signed in to them, which interests you follow or whether you saved a page or a
  comment. It still sees that the Sidebar is there, the button that opens it and
  the highlights in its own text. In Safari that is all it can read. Chrome and
  Firefox leave a way in for a page that sets out to find one: they tell it which
  element your pointer is on, even inside a closed root, and that element leads
  to whatever the Sidebar holds at that moment. They also tell it whether a
  phrase it already knows is visible, and which letters are drawn with a font it
  brought along. That is why the Sidebar only holds the state of your accounts
  while *Settings > Content* is open. The rest of the time it shows a button to
  reply when you are signed in to a source that has a discussion of the page, a
  mark on *More* when an account needs attention and, in the Sources menu, a
  reminder when you could sign in to X. If your userscript manager runs scripts
  in the page's own context instead of a separate one, a page can also tamper
  with them, in any browser. Your account, Queue, filters, disabled sites, the
  composer and the rest of your Collection use sandboxed documents the page
  cannot read.
- **Publisher frames receive public annotation data.** The script answers
  messages from `https://backchnnl.app` in Reader's `backchannel-article`
  frame. The frame can provide its address, layout data, preview metadata, and
  the public quotes it found or you pressed. Your notes are never sent to it.
  Publisher links use browser navigation. Reader actions and shortcuts are
  handled within Reader.
- **Reader View can read the page you have open.** Since 2.0.0, when you turn on
  Reader View and the copy fetched without cookies has too little text, Reader
  asks the open page in its frame for a readable copy. That copy can include
  text the site shows only to you. It goes to Reader in your browser and nowhere
  else, and passes the same allowlist as any other reading view.
- **The reader frames pages under a sandbox**, with no referrer and without
  permission to navigate the reader itself, so a page that tries to break out of
  its frame stays in it. A page read out instead is reduced by an allowlist to
  reading markup (text, links, https images, lists, tables and code) before it
  is shown. A post that is a picture is loaded as an image, also without a
  referrer.
- **A scrape answers one address, once.** *Scrape link content* stores the
  address you asked for and opens it in a tab. The script in that tab answers
  only within 25 seconds, only on the host that address names, and only for
  that address or a page there that names it as its canonical address; a page
  on another site that claims the address is ignored. What comes back is
  reduced by the same allowlist as any other reading view before it is shown.
  A matching random code is required in the helper address; an ordinary open
  article tab does not answer or close. A delayed helper may use its completed
  authorization only to close, and failed cleanup is retried by Sync.
  An excluded page is never read this way: a tab on one does not answer, and
  the reader does not offer to scrape one. A site you have hidden, and any site
  while the Sidebar is switched off, is still read if it is the address you
  asked for.
- **The Sidebar can be switched off.** With the switch in the reader's
  settings off, a page you visit gets no lookup, no button and no Sidebar.

## Exact table of what each source requests

Read from the code rather than described. The topics service, topic reports,
Wikimedia, the Reddit notice image and the frames the script loads are described
above instead.
`<page>` is the address of the page you are on; `<domain>` is only its host. A
source you have not switched on issues none of these. A page in your Collection
that the watching rows find new discussion for is looked up by the same rows,
with its address as `<page>`.

| Source | Request | What it carries | Arrives as you? |
| --- | --- | --- | --- |
| Optional Backchannel account | Same-origin requests under `backchnnl.app/account` from Reader or isolated Sidebar Account settings | Passkey public credential or signed proof when authenticating, a session token when syncing, encrypted settings, Collection, notes, and reading queue snapshots with revision numbers, your recovery email and its codes, and a random device ID with a browser and platform name | Yes, as your Backchannel account |
| Optional diagnostics | `POST backchnnl.app/account/diagnostics` from Reader | Operation, outcome, duration bucket, Backchannel version, and source name where relevant. Cloudflare handles the connection and its operational logs. | The report carries no account or device identifier. |
| Hacker News | `GET hn.algolia.com/api/v1/search?tags=story&restrictSearchableAttributes=url&hitsPerPage=20&query=<page>` | `<page>` | No, and no identifier of any kind |
| Hacker News | `GET hacker-news.firebaseio.com/v0/item/<id>` | story and comment ids it already has | No |
| Hacker News | `GET news.ycombinator.com/item?id=<id>` | a thread id, to read its score, ages, your votes and whether you are signed in | Yes, if you are signed in there |
| Hacker News (vote, reply) | popup window on `news.ycombinator.com` | the one story or comment you acted on and, for a reply, its text, only when you press | Yes, in a window you can see, using the session already in your browser |
| Reddit | `GET www.reddit.com/api/info.json?url=<page>`, then `GET www.reddit.com/search.json?type=link&limit=25&q=url:<page>` | `<page>` | May carry Reddit session or device cookies when your browser and userscript manager permit them. A signed-in Reddit tab does not guarantee that these requests share its session |
| Reddit (when it refuses those) | `GET www.reddit.com/search/?type=posts&q=url:<page>`, then `GET www.reddit.com/duplicates/<post>.json?limit=100` for up to four posts found there | `<page>`, then post identifiers. A refused lookup is not tried again for an hour | As in the row above |
| Reddit (threads) | `GET www.reddit.com/comments/<post>.json` and `GET www.reddit.com/api/morechildren.json` | post and comment identifiers | As in the row above |
| Reddit (fallback) | `GET arctic-shift.photon-reddit.com<path>` | the same lookup, against an archive mirror | No identifier, no session |
| Reddit (archived comments) | `GET arctic-shift.photon-reddit.com/api/comments/tree?link_id=<post>&...`, optionally with `parent_id=<comment>`, `/api/comments/search?link_id=<post>` and `/api/comments/ids?ids=<comments>` | post and comment identifiers | No identifier, no session |
| Reddit (Safari Userscripts reads) | a background tab on `www.reddit.com`, opened and closed by the extension, using `GET /api/me.json` internally, then supported listing, lookup, search page, duplicates, thread and more-replies endpoints | the topics, article address or thread requested by loading an article list, its Sync schedule, opening an article or Sidebar, Sync, a pull on a phone or loading more replies, after you confirm or close the introduction; no tab for background page discovery | Yes, using the existing Reddit session. Account details stay in the Reddit tab; only allowed public fields and rate-limit metadata return |
| Reddit (vote, reply) | popup window on `old.reddit.com` | the one post or comment you acted on and, for a reply, its text, only when you press | Yes, in a window you can see, using the session already in your browser |
| Hacker News, Reddit and X (sign-in) | a tab on that site, when you turn on Hacker News or Reddit in Settings, choose to sign in to X or press an account icon | nothing about the page you are on; a one-time code after the `#`, which browsers do not send to the server | Yes, in a tab you can see |
| Video title | `GET www.youtube.com/oembed` | YouTube watch URL with the video ID | Anonymous transport requested |
| Video thumbnail | `GET i.ytimg.com/vi/<id>/hqdefault.jpg` | video ID | Image host may receive browser cookies |
| App download availability | `GET backchnnl.app/app-downloads.json?platform=<platform>` | macOS or iOS | Credentials omitted |
| X (search) | a temporary background tab on `x.com/search` | the page address; only while X is on and you signed in to it from Backchannel | Yes, using the existing X session |
| X (posts) | `GET cdn.syndication.twimg.com/tweet-result?id=<post>` for posts a search found, `GET publish.x.com/oembed` for those it refuses and for posts the page links to, and `GET t.co/<link>` | a public post URL, identifier or shortened link. Redirects may contact other destinations | Anonymous transport is requested; actual cookie handling depends on the manager |
| Bluesky | `GET constellation.microcosm.blue/links/all?target=<page>` | `<page>`, plus a `User-Agent` naming Backchannel and its version | No |
| Bluesky | `GET constellation.microcosm.blue/xrpc/blue.microcosm.links.getBacklinks?subject=<page>&source=...&limit=100` | `<page>`, plus the same `User-Agent` | No |
| Bluesky | `GET public.api.bsky.app/xrpc/app.bsky.feed.getPosts` and `...getPostThread` | post ids only, never `<page>` | No. Signed in, the cookie jar for `bsky.app` is empty -- it authenticates from local storage, which the browser never attaches |
| Bluesky (Topic Articles) | `GET public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=<handle>` | the author's handle, for a post whose link names one; only while Bluesky is on | No, as in the row above |
| Lobsters | `GET lobste.rs/domains/<domain>.json` | `<domain>` only, never the full address | No |
| Wikipedia | `GET en.wikipedia.org/w/api.php?action=query&list=exturlusage&eunamespace=1\|3\|4\|5&euquery=<page>&eulimit=100` | `<page>`, to find the Talk and project pages citing it | Yes when signed in. `enwikiSession` is `SameSite=None`, so the browser attaches it cross-site. Signed in or out it carries `WMF-Uniq`, a device id Wikipedia sets on every visit, which lasts a year |
| Wikipedia | `GET en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=<titles>` | the names of those pages | The same, as in the row above |
| Wikipedia | `GET en.wikipedia.org/w/api.php?action=discussiontoolspageinfo&page=<title>&prop=threaditemshtml`, for up to ten of those pages | the name of the page, to load its comments | The same, as in the row above |
| Lemmy | `GET lemmy.world/api/v3/search?q=<page>&type_=Url&listing_type=All&limit=20` | `<page>` | No |
| Lemmy | `GET lemmy.world/api/v3/comment/list?post_id=<id>&type_=All&sort=Top&max_depth=8&limit=300` | a post id it already found | No |
| Mastodon | `GET www.tootfinder.ch/rest/api/search/<domain>` | `<domain>` only, never the full address | No |
| Mastodon (front page) | `GET mastodon.social/api/v1/trends/links?limit=40` | nothing about you, only what that instance is linking to | No |
| Front Pages | `GET www.reddit.com/r/popular.json?limit=100` | nothing about you or `<page>`. Only while Reddit is on | Depends on the browser and userscript manager, as in the Reddit row |
| Front Pages | `GET lemmy.world/api/v3/post/list?sort=Active&type_=All&limit=50` | nothing. Only while Lemmy is on | No |
| Front Pages, by topic | `GET www.reddit.com/r/<subreddits>.json?limit=100` | the subreddits for a topic you picked, never `<page>`. Only while Reddit is on | Depends on the browser and userscript manager, as in the Reddit row |
| Front Pages | `GET news.ycombinator.com/news` | nothing about you. Only while Hacker News is on. Settings › Content reads it too, to see whether you are signed in | Yes, if you are signed in there |
| Front Pages, by topic | `GET lemmy.world/api/v3/post/list?community_name=<community>&sort=Active&type_=All&limit=50` | a community for a topic you picked, never `<page>`. Only while Lemmy is on | No |
| Front Pages | `GET lobste.rs/hottest.json` | nothing. Only while Lobsters is on | No |
| Front Pages, by topic | `GET public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=<feed>&limit=100` | a feed for a topic you picked, never `<page>`. Only while Bluesky is on | No |
| Hypothes.is | `GET api.hypothes.is/api/search?url=<page>&limit=200` | `<page>` | No |
| Hacker News (Collection) | `GET hn.algolia.com/api/v1/items/<id>` | the id of a comment you saved without its thread, to find that thread; at most five tries, only while Hacker News is on | No |
| Lobsters (Collection) | `GET lobste.rs/c/<id>.json`, then `GET lobste.rs/s/<id>.json` | the id of a comment you saved without its thread, then its story's id, to find the article; at most five tries, only while Lobsters is on | No. Its session cookie, `lobster_trap`, is `SameSite=Lax`, which the browser withholds cross-site |
| Lemmy (Collection) | `GET lemmy.world/api/v3/comment?id=<id>` | the id of a comment you saved without its thread, to find its post; at most five tries, only while Lemmy is on | No. Its session cookie, `jwt`, is `SameSite=Lax`, which the browser withholds cross-site |
| Hacker News (Collection checks) | `GET hn.algolia.com/api/v1/search?tags=story&restrictSearchableAttributes=url&hitsPerPage=0&query=<saved page>` | the address of an eligible saved page in two spellings, without fragments, tracking parameters or save dates. Counts matching stories while Hacker News is on | No, and no identifier of any kind |
| Bluesky (watching) | `GET constellation.microcosm.blue/links/count?target=<saved page>&collection=app.bsky.feed.post&path=.embed.external.uri` | the address of a page in your Collection, plus a `User-Agent` naming Backchannel and its version; only while Bluesky is on | No |
| Reddit (watching) | `GET arctic-shift.photon-reddit.com/api/posts/search?limit=25&fields=id&url=<saved page>` | the address of a page in your Collection; only while Reddit is on and answering through the archive mirror | No identifier, no session |
| Reddit (reader) | `GET www.reddit.com/api/info.json?id=t3_<id>`, or the archive mirror's `/api/posts/ids?ids=<id>` | the id of a post Front Pages listed, when you open its link in the reader or visit it; only while Reddit is on | Direct requests depend on the browser and userscript manager, as in the Reddit row. Archive requests carry no Reddit session |
| Bluesky (reader) | `GET public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=<post>` | a post Front Pages listed, when you open its link in the reader or visit it; only while Bluesky is on | No, as in the Bluesky row |
| Lobsters (reader) | `GET lobste.rs/s/<id>.json` | the id of a story whose comments load, or one Front Pages listed when you open its link in the reader or visit it; only while Lobsters is on | No. Its session cookie, `lobster_trap`, is `SameSite=Lax`, which the browser withholds cross-site |
| Mastodon (reader) | `GET mastodon.social/api/v1/timelines/link?url=<link>&limit=40` | a link mastodon.social's trends listed, when you open it in the reader or visit it; only while Mastodon is on | No. Its session cookie, `_mastodon_session`, is `SameSite=Lax`, which the browser withholds cross-site |
| Lemmy (reader) | `GET lemmy.world/api/v3/post?id=<id>` | the id of a post Front Pages listed, when you open its link in the reader or visit it; only while Lemmy is on | No. Its session cookie, `jwt`, is `SameSite=Lax`, which the browser withholds cross-site |
| backchnnl.app reader, not a source | `GET <the page you opened>`, when it gives no usable answer from its frame, when its address is `http`, and for Reader View | nothing but the request itself | No, it is sent without cookies |
| Reader's article previews, not a source | `GET <an article Front Pages or a Topic Article lists>`, when it has no picture or description yet, at most four at a time for the list and four more for a Topic Article | nothing but the request itself | No, it is sent without cookies |
| Pictures in an article shown as text, not a source | `GET <the picture>`, for each https picture in the article | nothing but the request itself, with no referrer | Only as far as your browser sends that site's cookies with an image on another site's page; browsers differ |
| Reader's article lists, not a source | `GET <article's site>/favicon.ico`, as an image, for an article without a picture, or `GET <the picture its source or page names>` | nothing but the request itself, with no referrer | The same |
| backchnnl.app reader's list, not a source | `GET <the preview image an opened page names>`, as an image, once that page has loaded in the reader | nothing but the request itself, with no referrer | The same: whatever cookies your browser sends with an image on another site's page |
| Collection, not a source | `GET <a page in your Collection>`, when its card has no picture or colors kept, at most six at a time | nothing but the request itself | No, it is sent without cookies |
| Collection, not a source | `GET <a saved page's picture>` and `GET <its icon>`, as images, when the Collection shows its card | nothing but the request itself, with no referrer | The same: whatever cookies your browser sends with an image on another site's page |
| Images in comments, not a source | `GET <the image>`, for each https image in the comments shown, only with *Show images in comments* on | nothing but the request itself, with no referrer | The same: whatever cookies your browser sends with an image on another site's page |
| Scrape link content, not a source | a tab on `<the page you asked for>`, only when you press the button | what any visit to that page carries | Yes. It is your browser opening the page, with the session you have there |
| Update check, not a source | `GET api.github.com/repos/Triglavis/Backchannel/releases?per_page=30`, once a day while *Check for new versions automatically* is on, and when you press *Check for updates* | nothing but the request itself | No, it is sent without cookies |
| pdf.js, not a source | `GET cdn.jsdelivr.net/npm/pdfjs-dist@<version>/legacy/build/pdf.min.mjs` and `pdf.worker.min.mjs` and, for a PDF that needs them, files from `cmaps/`, `standard_fonts/` and `wasm/` of the same version | fixed files at a pinned version and, when the page itself asks, the site the PDF is on | No |
| no source enabled | none | nothing, no lookup is performed at all | -- |

Four rows are worth reading twice. Reddit learns who you are and which pages
you look up. The archive mirror only stands in for it, so to keep Backchannel
off reddit.com, turn Reddit off. X, once you sign in to it from Backchannel, is
sent the address of every page looked up, under your account. Wikipedia is sent
a device id that lasts a year, signed in or out, and your session when you are
signed in to it. Bluesky never learns which page you are on -- Constellation
does. Bluesky is asked for posts by id, topic feeds and, in some
Topic Articles, an author's handle.

## Out of scope

- Vulnerabilities in your userscript manager, browser, or sources themselves --
  please report those to their maintainers.
- The script's ability to read pages you visit. That is inherent to what a
  userscript is, and is disclosed above rather than treated as a flaw. If you
  would rather it not run somewhere, disable it there from Hide Sidebar in the
  Sidebar's More menu, or narrow the `@include` rules in your manager.
