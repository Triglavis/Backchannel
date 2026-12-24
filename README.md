<a name="install"></a>
<p align="center"><a href="https://raw.githubusercontent.com/Triglavis/Backchannel/refs/heads/main/HNewhere.user.js"><picture><source media="(prefers-color-scheme: dark) and (max-width: 900px)" srcset="site/src/readme-header-mobile-dark.svg" /><source media="(prefers-color-scheme: dark)" srcset="site/src/readme-header-dark.svg" /><source media="(max-width: 900px)" srcset="site/src/readme-header-mobile.svg" /><img src="site/src/readme-header.svg" width="720" alt="Backchannel. The internet's commentary track. Find the conversations happening around the pages you read, right alongside them. Install. Requires a userscript manager." /></picture></a></p>

---

<a href="https://github.com/user-attachments/assets/17f947d5-c66c-4dfb-84a7-ade01ecd3a74"><img width="1280" height="800" alt="Backchannel's Reader showing an article and its discussion, with a second browser window showing the Sidebar on another article." src="https://github.com/user-attachments/assets/17f947d5-c66c-4dfb-84a7-ade01ecd3a74" /></a>

<p align="center">
  <a href="https://news.ycombinator.com/item?id=49090607"><img src="https://hackergit.org/badge/twalichiewicz/HNewhere.svg?style=rank&amp;rank=day&amp;scope=show" alt="Hacker News: #1 Show HN of the Day" width="250" height="55" /></a>
  <a href="https://news.ycombinator.com/item?id=49090607"><img src="https://hackergit.org/badge/twalichiewicz/HNewhere.svg?style=rank&amp;rank=month&amp;scope=show" alt="Hacker News: #3 Show HN of the Month" width="250" height="55" /></a>
  <a href="https://trendshift.io/repositories/95983?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-95983"><img src="https://trendshift.io/api/badge/trendshift/repositories/95983/daily?language=JavaScript" alt="Backchannel on Trendshift: JavaScript repository of the day" width="250" height="55" /></a>
</p>

## Features

### Bring the discussion to you

Skip the two-tab tango. Backchannel checks the pages you visit against your chosen sources and puts the conversations it finds in a sidebar beside the page. Discussions from enabled sources come together in one thread, with each comment showing where it came from. Vote, reply, or submit on supported sources using your existing session in a popup on the source's own site; the script never sees your password.

<img src="site/src/shot-sidebar.webp" width="750" alt="A GitHub repository with the Backchannel sidebar open beside it, showing a discussion." />

### Follow the conversation through the article

On phones, drag the handle at the top of the discussion sheet to expand it or swipe down to dismiss it. Tap the handle to switch heights. On wider screens, drag the left edge of the floating panel to resize it. Switch between **Discussion** and **Notes** without leaving the page.

Quoted passages can be highlighted in the article. Click a highlight to focus the discussion on comments about that passage. Choose **Settings → General → Annotations in Reader** for articles in Reader. The userscript has a separate **Settings → Sidebar → Annotations on websites** checkbox. The bundled Safari extension calls this **Annotations in Safari**. Enable **Enhanced PDF support** for highlights directly on PDFs (unavailable in Firefox).

<img src="site/src/shot-annotations.webp" width="750" alt="An article with a quoted passage highlighted and the sidebar focused on comments about it." />

### Make your own front page

Open the **More (…)** menu above the discussion and choose **More from** the current site. Recognized sites such as Reddit open their enabled source Timeline. Otherwise, Front Pages puts stories from the same publisher first when available. From Queue or Collection, the same link opens regular Front Pages. The Safari extension opens the installed app and the userscript uses the web link. Your original page and discussion stay open.

Blend the sources you choose into a custom front page at [backchnnl.app](https://backchnnl.app), and open articles in the Reader alongside their discussions.

Front Pages keeps links on this device for 30 days after they last appear in a feed. Its Sidebar badge counts unread articles in both **By topic** and **By link**. Opening a topic leaves its individual articles unread. Turn off **Unread only** to see links you’ve already read. Save a link to Collection to keep it longer.

Hacker News is available without an account. To comment or vote, select the account icon beside Hacker News in **Settings → Content → Sources** and sign in on Hacker News. The tab closes once Backchannel confirms the session. Signing out leaves public stories and discussions available.

To enable Reddit or X in the userscript, sign in on the provider’s site. The sign-in tab closes when Backchannel confirms the session. Closing it early leaves the source off. If a saved source needs attention, follow the badges to **Settings → Content**. A dash in the checkbox means the browser has no confirmed sign-in. Select the account icon to reconnect.

In **Settings → Content**, choose the article language and sync schedule for Front Pages. The language filter follows your browser by default and keeps articles whose language is unknown. Front Pages
refresh while you use that view. Opening an article checks its discussions,
with saved comments available during the check. **Manual** pauses automatic
feed and Collection checks; you can still press Sync or open an article.

<img src="site/src/shot-reader.webp" width="750" alt="The Backchannel Reader showing a list of stories with one open beside it." />

### Make it yours

- **Follow saved discussions.** In **Settings → Notifications**, pause or resume checks for new activity on saved stories. Supported browsers can show alerts while Reader is open and an unread count on the installed web app.
- **Take notes.** Open **Notes** in the discussion panel to edit an article’s private notepad in formatted text or Markdown. Edits save automatically.
- **Read comfortably:** Indent guides, OP marking, and new comment highlighting help you follow a thread.
- **Customize the view:** Adjust the button shape and size, sidebar width, theme, and annotation layers, or switch Backchannel off on individual sites. It's one file with no build step, so the source is there if you want to go further.

## FAQ

### Can I run Backchannel as a native app?

Native macOS and iOS apps are coming soon. You’ll find the download for your
device on [backchnnl.app](https://backchnnl.app) when it’s available.

### How do I install Backchannel?

Install a userscript manager for your browser, then select **Install** above:

- **Chrome or Edge:** [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/)
- **Firefox:** [Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/), or [Greasemonkey](https://www.greasespot.net)
- **Safari:** [Tampermonkey](https://www.tampermonkey.net/) or [Userscripts](https://apps.apple.com/us/app/userscripts/id1463298887)

On iPhone or iPad, enable Userscripts in Safari and allow access to the sites you want to use. Reload an article and tap the Backchannel toggle. The first time, choose your sources and how to build Front Pages. The discussion opens over the article. If you also have the native Backchannel extension, use just one extension at a time.

### What exactly is the script doing with my information?

The sources you enable determine where Backchannel looks for discussions.
Optional Account sync uses Cloudflare to store an encrypted snapshot and
related account metadata.

In Reader, **By link** shows the publisher above each headline. **By topic**
groups links about the same development under one headline and shows the
total comment count and the age of the latest article. Opening a topic
keeps your place in the list. Its article brings together the reported
development, attributed photos, and a timeline when the reporting gives dates.
The article and its discussions scroll independently on desktop. On phones,
tap **Discussion** to open the comments over the article. Use **Sort** to
change the order or prioritize unread comments, and **Sources** to choose or
refresh discussions. Each comment links back to its source. Open its **…**
menu to focus a thread, save a comment, or reply and vote where supported.
Switch to **Notes** to write in the topic or article notepad.
The compose button in the discussion header opens the message bar.
Click a comment’s header or the line under its source icon to fold or expand it.
Choose a discussion to post a comment or a source article to keep a note with.
Open an individual link’s original page from **Aa**.
Source links are collected at the end. Select a number beside a passage to
inspect the supporting text or open the publisher’s page in a new tab.
Opening a topic marks the topic as read. Each link keeps its own read status.

For a published topic, Reader requests the brief by public topic ID. The Topics Worker uses discussion activity to choose which originals to read, draws on
distinct publishers for details, and caches the cited brief across readers.
If the brief is empty, Reader checks the linked publishers for short excerpts
and can show available shared link previews. Public Timeline rows can also
request images from linked publishers. For YouTube links, Reader can request
a thumbnail and a missing title from YouTube using the video ID.
Imported bookmarks marked for
preview on open use saved metadata until you open the individual link.
You can share a published
topic by copying the Reader address. Reader also groups
links using titles, URL paths, and saved page metadata on your device. Articles
for device-only groups use the sources available there.

The Topics Worker finds credited Wikipedia and Wikimedia Commons images for
public subjects. Reader can look up a short subject name directly on Wikipedia
when it needs a thumbnail, and caches the result on your device. The Commons
file page gives the image credit and license.

- Hacker News uses the HN API, Algolia search and news.ycombinator.com.
  Backchannel checks the account status on Hacker News when you open Content
  settings and when it loads the front page or a discussion for voting. These
  requests use your browser session. Backchannel stores the sign-in status locally.
- For Reddit and X, Backchannel can also query its public discussion index at
  `discussions.backchnnl.app`. The request includes the source and eligible
  article URL, including its path. Backchannel removes fragments and known
  tracking parameters and skips URLs with a remaining query. Loading replies
  sends the thread ID and pagination cursor. The manager is asked to omit cookies.
- For YouTube previews, Reader uses the video ID for thumbnails and missing titles.
  To check for an app download, Reader sends the platform name to backchnnl.app.
- Reddit sends the pages you visit to reddit.com, and if you're
signed in to Reddit, those requests arrive as your account. Signed out, they carry a long-lived device identifier
instead. In Safari's Userscripts extension, live reads happen in a temporary
Reddit tab when your article list loads, you open an article in Reader,
you open the Sidebar on a page, you press Sync, or you load more replies,
using your Reddit login after you confirm the introduction.
Read helpers open in the background, explain their task in a top banner, and close automatically when finished.
Voting and replying go through that same session, and only when you press something.
- Bluesky sends the pages you visit to Constellation, an independent index of
Bluesky links, not to Bluesky. Bluesky is asked only about the posts
Constellation names. No account is needed and neither host sets a cookie.
- X is off by default. When enabled, Backchannel searches for the page address
in a temporary X tab using your signed-in session, verifies matching public
posts through X's public post and embed services, and checks shortened links. Search results
are incomplete and replies that don't link the page are not included. Backchannel
flags persistent search errors on Settings and Content and keeps X enabled. If X reports an account
restriction or requires verification, searches pause until access is restored.
Previously verified discussions and posts cited by the publisher may still appear.
- Lobsters sends only the domain of each page you visit to lobste.rs, to find that domain's submissions. Signed in or out, the request
carries no account.
- Wikipedia sends the pages you visit to Wikipedia's API, to find the Talk and
project pages that link them, and then reads what was said on them. No account,
signed in or out.
- Mastodon sends only the domain of each page you visit to Tootfinder, an opt-in
index of Mastodon posts, not to Mastodon. It holds only people who chose to be
searchable, so it finds a slice of the fediverse rather than all of it. The front
page asks mastodon.social what it's currently linking to, which tells it nothing
about you. No account, signed in or out.
- Lemmy sends the pages you visit to lemmy.world, a large instance whose
federation reaches across the wider network. No account, signed in or out.
- Hypothes.is sends the pages you visit to its API, to find the public
annotations people have left on them. No account, signed in or out.

Webmail, banking, auth flows, and cloud consoles are excluded outright.

Full detail, including a host-by-host table, in [SECURITY.md](SECURITY.md).

### Where are my notes and settings stored?

Your settings, notes, Collection and reading queue are saved locally in your userscript manager. Removing the script or clearing the manager's data can delete the local copy.

When Account sync is available, enter your email in **Settings → Account** in
Reader and verify the code in your inbox. For a new account, create and
confirm a passkey that supports encrypted sync, customize your birb, choose
whether to share diagnostics, and save your recovery key. Sync starts
automatically when you select **Finish sign up**. Use
**Sign in with passkey** on your other devices to sign in and unlock sync.
Settings, your birb, your Collection, and your reading queue sync as an
encrypted snapshot through Cloudflare.

Reader syncs automatically when you make changes on a connected device.
To pull changes from another device right away, choose **Sync now**.
Account shows the last successful sync, linked devices and a **Sync now**
button. If you lose access to your passkey, enter your email on the signed-out
screen. After verifying the code, choose **Can’t use your passkey?** and
enter your saved recovery key to replace it and restore sync.

Diagnostic sharing starts off and runs only while signed in. Your choice syncs
with your account. Change it in **Settings → Account → Manage account → Privacy**.
Reports include reliability outcomes and approximate timings for sync and
discussion requests. The [privacy policy](https://backchnnl.app/#privacy)
lists the report fields and how long Cloudflare keeps them.

### Where did HNewhere go?

Nothing went anywhere. **HNewhere is now Backchannel**. Same project, same
history, same install URL, same settings. It was renamed in v1.6.0 when it
stopped being about one site: it now offers many sources and each
source is a checkbox you control.

If you already have it installed it updates itself and renames in place. Your hidden sites, your reading queue, your collapsed threads and your
preferences all carry over untouched.

### How can I contribute?

Bug reports and pull requests are welcome. Please report anything security-sensitive privately via [SECURITY.md](SECURITY.md). The userscript is a single file with no
build step or dependencies. Edit `HNewhere.user.js` and load it in your userscript
manager.
Release history is in
[CHANGELOG.md](CHANGELOG.md).

The regression tests use Node.js 24 and Playwright. From the repository
root, run:

```sh
cd tests
npm ci
npx playwright install chromium firefox webkit
npm test
```

GitHub Actions runs the Reader regression tests, including Account settings,
in Chromium, Firefox, and WebKit on pull requests and pushes to `main`.
The core job runs the [portable HTML suites](tests/suites.json). Use `npm run test:capture`
for the discussion and Reader fixtures. Local suites that need saved pages or
provider captures are opt-in with `npm run test:slow`.

The browser sign-in page shares its account functions with the userscript.
Run `python3 scripts/browser-account.py` from the repository root after
changing them. CI checks the generated client against the script.

The Account contract check tests how the Reader handles account capabilities
and encrypted snapshot sync using [versioned API examples](contracts/README.md).
Run it with `npm run test:account` in `tests/`. The hosted services, database
migrations and deployment checks are maintained separately.

To preview the public site locally, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory site`
from the repository root. This serves static files only.

### What's the license on this bad boy?

GPL-3.0-or-later
