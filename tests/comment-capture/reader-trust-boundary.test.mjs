import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { openSettings, articleFor, fillComposer, launchApp, sidebarComposer, STORIES, waitFor, openComposer, showAllFrontPages } from "./harness.mjs";

const article = STORIES[0];
const privateNote = "Private fixture note for the Reader";
const privateTopic = "Private fixture topic";
const articleKey = new URL(article.url).host + new URL(article.url).pathname;

for (const surface of ["Sidebar", "Reader"]) {
	test(`${surface} opens all nine Settings panes and returns to the article`, { timeout: 25000 }, async (t) => {
		const sidebar = surface === "Sidebar";
		const shell = "https://backchnnl.app/sidebar-settings";
		const app = await launchApp({
			topHosts: [new URL(article.url).hostname], sharedStore: true, contentPages: [shell],
			settings: { autoOpenSidebar: true, updateCheck: false },
		});
		t.after(() => app.browser.close());
		const { context, page } = app;
		context.setDefaultTimeout(5000);
		await context.route(shell, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Sidebar Settings</title>" }));
		await context.route("https://backchnnl.app/account/status", (route) => route.fulfill({ json: { available: true } }));
		const issues = "https://github.com/Triglavis/Backchannel/issues";
		await context.route(issues, (route) => route.fulfill({ contentType: "text/html", body: "<title>Fixture issue tracker</title>" }));
		await page.goto(sidebar ? article.url : "https://backchnnl.app/");
		if (!sidebar) await page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
		const articleContent = sidebar ? page.locator(".comment[data-comment-id]").first() : page.locator(`.app-article-frame[src="${article.url}"]`);
		await articleContent.waitFor();
		const url = page.url();
		await openSettings(page);
		const modal = page.getByRole("dialog", { name: "Settings" });
		assert.equal(await modal.locator("[data-settings-section]").count(), 9);
		assert.equal(await modal.locator(".app-settings-nav a, .app-settings-top a").count(), 0);
		assert.equal(await modal.locator("#app-settings-heading").count(), 0);
		for (const [section, selector, privatePanel] of [
			["General", "#settings-cache-clear"],
			["Account", "#settings-account-sync", true],
			["Collection", "#settings-notes-export", true],
			["Appearance", "#button-size-input"],
			["Content", "#setting-source-refresh"],
			["Content", "#settings-hidden-list", true],
			["Notifications", "#setting-watch-updates"],
			["Disclosures", "#settings-privacy"],
			["Sidebar", "#settings-blocked-list", true],
			["Shortcuts", "#setting-shortcuts-enabled"],
		]) {
			const tab = modal.getByRole("button", { name: section, exact: true });
			await tab.click();
			assert.equal(await tab.getAttribute("aria-current"), "page", section);
			assert.equal(await modal.locator("#app-settings-content").getAttribute("aria-label"), section);
			const frame = () => page.frame("backchannel-sidebar-settings");
			if (sidebar && privatePanel) assert(await waitFor(frame), section);
			const panel = sidebar && privatePanel ? frame() : modal;
			await panel.locator(selector).waitFor();
		}
		assert.deepEqual(context.pages(), [page]);
		await modal.getByRole("button", { name: "Disclosures" }).click();
		const support = modal.locator("#app-settings-content").getByRole("link", { name: "Report an issue", exact: true });
		const [tracker] = await Promise.all([context.waitForEvent("page"), support.click()]);
		await tracker.waitForURL(issues);
		await tracker.close();
		await modal.getByRole("button", { name: "Close settings" }).click();
		await modal.waitFor({ state: "hidden" });
		assert.equal(page.url(), url);
		assert(await articleContent.isVisible());
		assert.deepEqual(app.errors, []);
	});
}

test("Reader can change the global publisher Sidebar preference across reloads", async (t) => {
	const app = await launchApp({ sharedStore: true, settings: { sidebarEnabled: true, autoOpenSidebar: true, updateCheck: false },
		values: { "HNewhere:blocked_sites": ["private.example.org"] } });
	t.after(() => app.browser.close());
	const { page, store } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	const openSidebarSettings = async () => {
		await openSettings(page);
		await page.getByRole("button", { name: "Sidebar", exact: true }).click();
		return page.getByRole("checkbox", { name: "Enable the Sidebar", exact: true });
	};
	const toggle = await openSidebarSettings();
	assert(await toggle.isChecked());
	await toggle.uncheck();
	assert(await waitFor(() => store.get("HNewhere:settings")?.sidebarEnabled === false));
	await page.locator("#setting-auto-open-sidebar").waitFor({ state: "hidden" });
	await page.locator("#settings-blocked-section").waitFor({ state: "hidden" });
	await page.locator("#settings-sidebar-hint").waitFor({ state: "visible" });
	await page.reload();
	assert.equal(await (await openSidebarSettings()).isChecked(), false);
	await toggle.check();
	assert(await waitFor(() => store.get("HNewhere:settings")?.sidebarEnabled === true));
	assert(await page.locator("#setting-auto-open-sidebar").isChecked());
	await page.getByRole("option", { name: /private.example.org/ }).waitFor();
});

test("A publisher Sidebar can change the global Sidebar preference in its own Settings", async (t) => {
	const app = await launchApp({ sharedStore: true, topHosts: [new URL(article.url).hostname],
		settings: { sidebarEnabled: true, autoOpenSidebar: true, updateCheck: false } });
	t.after(() => app.browser.close());
	const { page, store } = app;
	await page.goto(article.url);
	await openSettings(page);
	const modal = page.getByRole("dialog", { name: "Settings" });
	await modal.getByRole("button", { name: "Sidebar", exact: true }).click();
	await modal.getByRole("checkbox", { name: "Enable the Sidebar", exact: true }).uncheck();
	assert(await waitFor(() => store.get("HNewhere:settings")?.sidebarEnabled === false));
	await modal.locator("#settings-blocked-section").waitFor({ state: "hidden" });
	await modal.getByRole("button", { name: "Close settings" }).click();
	await page.locator("#panel").waitFor({ state: "detached" });
	assert.deepEqual(app.context.pages(), [page]);
});

test("A disabled publisher Sidebar still allows the same article and discussion in Reader", async (t) => {
	const host = new URL(article.url).hostname;
	const app = await launchApp({ sharedStore: true, topHosts: [host], settings: { autoOpenSidebar: true, updateCheck: false },
		values: { "HNewhere:blocked_sites": [host] } });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(article.url);
	await page.waitForLoadState("load");
	assert.equal(await page.locator("#settings-toggle, #sidebar-more").count(), 0);
	await page.goto("https://backchnnl.app/");
	await page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
	await page.locator(`.app-article-frame[src="${article.url}"]`).waitFor();
	await page.locator(".comment[data-comment-id]").first().waitFor();
	assert.deepEqual(app.errors, []);
});

test("Reader keeps its notes and private settings on the Reader origin", async () => {
	const app = await launchApp({ sharedStore: true, settings: { annotations: true, hiddenTopics: [privateTopic], updateCheck: false } });
	try {
		await app.context.addInitScript(() => {
			if (window.top === window) return;
			window.annotationMessages = [];
			window.addEventListener("message", ({ data }) => {
				if (data?.type === "annotate") window.annotationMessages.push(data);
			});
		});
		await app.page.goto("https://backchnnl.app/");
		await app.page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
		await app.page.locator('#app-article-body[data-mode="frame-agent"]').waitFor();
		const composer = app.page.locator("#app-discussion-compose");
		const editor = composer.getByRole("textbox");
		await fillComposer(editor, privateNote);
		await composer.getByRole("button", { name: "Formatting", exact: true }).click();
		for (const name of ["Underline", "Strikethrough"]) {
			await editor.press("ControlOrMeta+a");
			await composer.getByRole("button", { name, exact: true }).click();
		}
		await composer.getByRole("button", { name: "Keep a note" }).click();
		await app.page.locator("[data-notes-section]").getByText(privateNote).waitFor();
		for (const tag of ["u", "s"]) {
			assert.equal(await app.page.locator(`[data-notes-section] ${tag}`).innerText(), privateNote);
		}
		const frame = app.page.frames().find((entry) => entry.url() === article.url);
		assert(await waitFor(() => frame.evaluate(() => window.annotationMessages.some(({ comments }) => comments.length))));
		const delivered = await frame.evaluate(() => JSON.stringify(window.annotationMessages));
		assert.equal(delivered.includes(privateNote), false, "the Note's text stays in Reader");
		assert.equal(delivered.includes(privateTopic), false, "topic filters stay in Reader");
	} finally {
		await app.browser.close();
	}
});

test("The publisher cannot read private Sidebar settings, drafts or notes", async () => {
	const app = await launchApp({
		appHost: new URL(article.url).hostname, sharedStore: true,
		settings: { autoOpenSidebar: true, updateCheck: false },
		values: {
			[`HNewhere:comment_draft:${article.id}`]: "Private fixture draft for the Reader",
			[`HNewhere:notes:url:${articleKey}`]: { notes: [{ id: "fixture", text: privateNote, created: 1 }] },
		},
	});
	try {
		await app.page.goto(article.url);
		await app.page.locator(".comment[data-comment-id]").first().waitFor();
		assert.equal(await app.page.locator(".composer-text").count(), 0);
		assert.equal(await app.page.getByText(privateNote).count(), 0);
		await openSettings(app.page);
		await app.page.getByRole("button", { name: "Collection", exact: true }).click();
		assert.equal(await app.page.getByRole("button", { name: "Download JSON" }).count(), 0);
		assert(await waitFor(() => app.page.frame("backchannel-sidebar-settings")));
		await app.page.frame("backchannel-sidebar-settings").getByRole("button", { name: "Download JSON" }).waitFor();
		await app.page.getByRole("button", { name: "Sidebar", exact: true }).click();
		assert(await waitFor(() => app.page.frame("backchannel-sidebar-settings")));
		const sites = app.page.frame("backchannel-sidebar-settings");
		const close = app.page.getByRole("button", { name: "Close settings" });
		await sites.getByText("No sites disabled yet.").waitFor();
		await close.focus();
		await app.page.keyboard.press("Shift+Tab");
		assert(await waitFor(() => sites.evaluate(() => document.hasFocus())));
		const addFocused = () => sites.evaluate(() => document.activeElement.classList.contains("manage-table-add"));
		for (let tab = 0; tab < 2 && !await addFocused(); tab++) await app.page.keyboard.press("Tab");
		assert(await addFocused());
		await app.page.keyboard.press("Tab");
		assert(await waitFor(() => close.evaluate((button) => button.getRootNode().activeElement === button)));
		await app.page.evaluate(() => {
			window.settingsKeys = [];
			document.addEventListener("keydown", ({ key }) => window.settingsKeys.push(key), true);
		});
		await sites.getByRole("button", { name: "Disable the Sidebar on a site or page" }).click();
		const address = sites.getByRole("textbox", { name: "A site, like example.com, or a page's address" });
		const site = "private.example.org";
		await address.pressSequentially(site);
		await address.press("Enter");
		const row = sites.getByRole("option").filter({ hasText: site });
		await row.click();
		assert.deepEqual(app.store.get("HNewhere:blocked_sites"), [site]);
		assert.equal(await app.page.getByText(site, { exact: true }).count(), 0);
		assert.deepEqual(await app.page.evaluate(() => window.settingsKeys), []);
		assert.equal(await sites.evaluate(() => self.origin), "null");
		assert.equal(await app.page.evaluate(() => {
			try {
				return Boolean(window.frames["backchannel-sidebar-settings"]?.document);
			} catch {
				return false;
			}
		}), false);
		await sites.getByRole("button", { name: "Turn the Sidebar back on for the chosen site" }).click();
		await sites.getByText("No sites disabled yet.").waitFor();
		assert.deepEqual(app.store.get("HNewhere:blocked_sites"), []);
		assert.deepEqual(app.context.pages(), [app.page]);
	} finally {
		await app.browser.close();
	}
});

const insideSidebar = (page, selector) => page.evaluateHandle((wanted) => {
	const root = window.__bcShadow(document.querySelector("[data-hnewhere-sidebar]"));
	return root?.querySelector(wanted) ?? null;
}, selector);

const readAsWebsite = () => {
	const found = [];
	const walk = (parent, path) => {
		for (const [index, node] of [...parent.children].entries()) {
			const at = `${path}/${node.localName}:${index}`;
			const style = getComputedStyle(node);
			const box = node.getAnimations().length ? { x: 0, y: 0, width: 0, height: 0 } : node.getBoundingClientRect();
			const live = ["hidden", "checked", "indeterminate", "disabled", "value", "title"].filter((name) => name in node).map((name) => `${name}=${node[name]}`);
			const text = [...node.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE).map((child) => child.data.trim()).join("|");
			found.push([at, ...[...node.attributes].map(({ name, value }) => `${name}=${value}`), ...live, text,
				...[box.x, box.y, box.width, box.height].map(Math.round), style.display, style.opacity, style.color, getComputedStyle(node, "::after").content].join(" "));
			walk(node, at);
			if (node.shadowRoot) walk(node.shadowRoot, `${at}//`);
		}
	};
	walk(document.documentElement, "");
	found.push(`focus ${document.activeElement?.localName}`, `storage ${JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])}`);
	for (const words of ["Sign in to search X", "Couldn\u2019t Check"]) {
		found.push(`find ${words} ${Boolean(window.find?.(words, false, false, true))}`);
		getSelection().removeAllRanges();
	}
	return found;
};

const visitWithAccounts = async (t, accounts, { html = articleFor(article.url).html } = {}) => {
	const { origin, hostname } = new URL(article.url);
	const app = await launchApp({ topHosts: [hostname], sharedStore: true, sealed: true, pages: { [article.url]: { ...articleFor(article.url), html } },
		settings: { sources: { hn: true, reddit: true, x: true }, autoOpenSidebar: true, sourceRefreshMinutes: 0, updateCheck: false } });
	t.after(() => app.browser.close());
	for (const [source, state] of Object.entries(accounts)) app.store.set(`HNewhere:source_account:${source}`, state);
	const { page } = app;
	const inside = (selector) => insideSidebar(page, selector);
	const press = async (selector) => (await inside(selector)).evaluate((node) => node.click());
	const requested = new Set();
	const seen = {};
	await app.context.route(`${origin}/style/*`, (route) => {
		requested.add(new URL(route.request().url()).pathname);
		return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
	});
	const look = async (name) => {
		await page.mouse.move(2, 2);
		await page.waitForTimeout(400);
		seen[name] = { website: await page.evaluate(readAsWebsite), requested: [...requested].sort(), reader: await (await inside("#panel")).evaluate((panel) => {
			const root = panel.getRootNode();
			return { accounts: [...root.querySelectorAll("[data-source-account]")].map((button) => [button.dataset.accountState, button.title, button.ariaLabel,
				button.closest(".source-line").querySelector("input").indeterminate].join(" ")), reply: !root.querySelector("#sidebar-compose-toggle").hidden,
				search: !root.querySelector(".source-sign-in").hidden, warning: root.querySelector("#sidebar-more").hasAttribute("data-source-warning") };
		}) };
	};
	await page.goto(article.url);
	assert(await waitFor(async () => (await inside(".comment[data-comment-id]")).asElement(), 15000), "the discussion is shown");
	assert(await waitFor(() => page.evaluate(() => {
		const root = window.__bcShadow(document.querySelector("[data-hnewhere-sidebar]"));
		return !root.querySelector('.page-header-disclosure[aria-busy="true"]') && root.querySelectorAll("[data-account-state]").length > 2;
	}), 25000), "every source has answered");
	await look("reading");
	await press(".page-header-disclosure");
	assert(await (await inside("#source-menu")).evaluate((menu) => menu.getClientRects().length > 0), "the Sources menu opens");
	await look("the Sources menu");
	await page.keyboard.press("Escape");
	await press("#sidebar-more");
	await press("#settings-toggle");
	await press('[data-settings-section="content"]');
	assert(await waitFor(async () => (await inside("[data-source-account]")).evaluate((button) => button.getClientRects().length > 0), 4000), "Settings shows the accounts");
	await look("Settings");
	await press('[data-settings-section="appearance"]');
	await look("another section");
	await press('[data-settings-section="content"]');
	await press("#app-settings-close, [aria-label='Close settings']");
	await press("#minimize");
	await page.locator("#hn-restore-button").waitFor();
	await look("the hidden Sidebar");
	assert.deepEqual(app.errors, []);
	return seen;
};
const signedIn = { hn: "signed-in", reddit: "signed-in", x: "restricted" };
const signedOut = { hn: "signed-out", reddit: "signed-out", x: "signed-out" };

test("A website cannot tell which sources you are signed in to", { timeout: 60000 }, async (t) => {
	const [member, guest] = await Promise.all([visitWithAccounts(t, signedIn), visitWithAccounts(t, signedOut)]);
	for (const name of Object.keys(member)) {
		assert.notDeepEqual(member[name].reader, guest[name].reader, `${name}: the two readers do see something different`);
		assert(member[name].website.some((line) => line.includes("data-hnewhere-sidebar")), `${name}: the website sees that there is a Sidebar`);
		const known = new Set(guest[name].website);
		assert.deepEqual(member[name].website.filter((line) => !known.has(line)), [], `${name}: the website sees the same page`);
		assert.equal(member[name].website.length, guest[name].website.length, name);
		const { accounts } = guest[name].reader;
		if (name === "Settings") assert(accounts.every((account, k) => account !== member[name].reader.accounts[k]), "Settings names every account's state");
		else assert.deepEqual(member[name].reader.accounts, accounts, `${name}: the list of accounts is only filled in while Settings shows it`);
	}
});

test("A website that restyles the Sidebar learns nothing about your accounts", { timeout: 60000 }, async (t) => {
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const names = new Set([...source.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name));
	const html = articleFor(article.url).html.replace("<head>", `<head><style>[data-hnewhere-sidebar] { ${[...names].map((name) => `${name}: url("/style/${name}") !important;`).join(" ")} }</style>`);
	const [member, guest] = await Promise.all([visitWithAccounts(t, signedIn, { html }), visitWithAccounts(t, signedOut, { html })]);
	assert(member.Settings.requested.length > 0, "the website's own values do reach the Sidebar");
	for (const name of Object.keys(member)) assert.deepEqual(member[name].requested, guest[name].requested, `${name}: the same styles are drawn`);
});

test("Typing in the Sidebar stays out of a website's shortcuts, and its own shortcuts work from inside", async (t) => {
	const app = await launchApp({ topHosts: [new URL(article.url).hostname], sharedStore: true, sealed: true, settings: { autoOpenSidebar: true, updateCheck: false } });
	t.after(() => app.browser.close());
	const { page } = app;
	const shown = (selector) => waitFor(async () => (await insideSidebar(page, selector)).evaluate((node) => Boolean(node?.getClientRects().length)), 6000);
	await page.goto(article.url);
	assert(await shown(".comment[data-comment-id]"));
	await page.evaluate(() => {
		window.siteKeys = [];
		document.addEventListener("keydown", ({ key }) => window.siteKeys.push(key));
	});
	await (await insideSidebar(page, "#sidebar-more")).asElement().click();
	await (await insideSidebar(page, "#sidebar-library")).asElement().click();
	assert(await shown("#browse-tab-collection"));
	await (await insideSidebar(page, "#minimize")).evaluate((button) => button.focus());
	await page.keyboard.press("ControlOrMeta+k");
	assert(await shown("#browse-home-search"), "the search shortcut works from inside the Sidebar");
	await page.evaluate(() => { window.siteKeys = []; });
	await page.keyboard.type("sj");
	assert.equal(await (await insideSidebar(page, "#browse-home-search")).evaluate((field) => field.value), "sj");
	assert.deepEqual(await page.evaluate(() => window.siteKeys), [], "the website hears nothing typed into a field");
	await (await insideSidebar(page, "#minimize")).evaluate((button) => button.focus());
	await page.keyboard.press("ControlOrMeta+.");
	await page.locator("#hn-restore-button").waitFor();
	await page.keyboard.press("ControlOrMeta+.");
	assert(await shown("#panel"), "the shortcut hides the Sidebar and brings it back");
	assert.deepEqual(app.errors, []);
});

test("The script reaches its own closed roots through one helper", async () => {
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	assert.deepEqual(source.split("\n").filter((line) => /\.shadowRoot\b/.test(line)).map((line) => line.trim()),
		["return closedRoots.get(host) || host?.shadowRoot || null;"], "a closed root answers null to everyone else, the script included");
});

test("Phone Sidebar Settings follows the Keep the Sidebar size preference", async (t) => {
	const fixture = articleFor(article.url);
	const longAddress = "https://manage.example.org/" + "long-path-segment".repeat(10);
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true, hasTouch: true, isMobile: true,
		viewport: { width: 393, height: 852 }, settings: { autoOpenSidebar: true, keepSidebarSize: true, updateCheck: false },
		values: {
			"HNewhere:blocked_sites": ["page:" + longAddress],
			"HNewhere:hidden_stories": [{ key: longAddress, url: longAddress }],
		},
		pages: { [article.url]: { ...fixture, html: fixture.html.replace("<head>", '<head><meta name="viewport" content="width=device-width, initial-scale=1">') } },
	});
	t.after(() => app.browser.close());
	await app.context.addInitScript((url) => {
		if (location.href !== url) return;
		Object.defineProperty(window, "outerWidth", { get: () => 393 });
	}, article.url);
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto(article.url);
	await openSettings(page);
	const modal = page.getByRole("dialog", { name: "Settings" });
	const close = modal.getByRole("button", { name: "Close settings" });
	const start = (await close.boundingBox()).height;
	await page.setViewportSize({ width: 262, height: 568 });
	assert(await waitFor(() => page.locator("#panel").evaluate((panel) => panel.style.zoom === "0.67")));
	assert(Math.abs((await close.boundingBox()).height / start - 0.67) < 0.05, "the Settings controls receive the Sidebar's compensation");
	const bounds = await page.locator("#app-settings-modal").boundingBox();
	assert(bounds.width >= 261 && bounds.height >= 567, "the Settings backdrop still covers the viewport");

	for (const [section, selector, list] of [
		["Collection", ".settings-subheading, .settings-action-row button"],
		["Sidebar", ".manage-table, .manage-row", "Disabled sites"],
		["Content", "#settings-topic-search, #settings-hidden-section .sources-subhead, .manage-table, .manage-row", "Hidden topics and links"],
	]) {
		await modal.getByRole("button", { name: section, exact: true }).click();
		const getFrame = () => page.frame("backchannel-sidebar-settings");
		assert(await waitFor(getFrame));
		const frame = getFrame();
		const controls = frame.locator(selector);
		await controls.first().waitFor();
		if (list) await frame.getByRole("listbox", { name: list }).getByRole("option").waitFor();
		const layout = () => controls.evaluateAll((elements) => ({
			width: window.innerWidth,
			bodyWidth: document.body.getBoundingClientRect().width,
			right: Math.max(document.body.scrollWidth, ...elements.map(element => element.getBoundingClientRect().right)),
		}));
		assert(await waitFor(async () => {
			const inner = await layout();
			return inner.width > 0 && Math.abs(inner.bodyWidth - inner.width) <= 1;
		}), `${section} uses the frame’s logical viewport ${JSON.stringify(await layout())}`);
		const inner = await layout();
		const frameBox = await (await frame.frameElement()).boundingBox();
		assert(Math.abs(frameBox.width / inner.width - 0.67) < 0.025, `${section} scales at the same rate as the dialog`);
		assert(inner.right <= inner.width + 1, `${section} controls fit horizontally`);

		if (section === "Collection") {
			await frame.locator("#bookmark-import-file").setInputFiles({
				name: "bookmarks.html", mimeType: "text/html",
				buffer: Buffer.from('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://saved.example.org/">An imported link</A></DL>'),
			});
			const preview = frame.getByRole("dialog", { name: "Import bookmarks" });
			await preview.waitFor();
			const height = () => frame.evaluate(() => window.innerHeight);
			assert(await waitFor(async () => await height() >= 360), `The import preview uses the logical dialog height. Got ${await height()}px.`);
		}
	}
	const filterFrame = () => page.frame("backchannel-sidebar-settings");
	assert(await waitFor(filterFrame));
	// Activate by keyboard inside the zoom-compensated frame.
	await filterFrame().getByRole("button", {name:"Add filter"}).press("Enter");
	const search = filterFrame().getByRole("searchbox", { name: "Topic or URL" });
	const size = await search.evaluate((field) => ({
		placeholder: getComputedStyle(field, "::placeholder").fontSize,
		input: getComputedStyle(field).fontSize,
		touch: matchMedia("(pointer: coarse)").matches,
	}));
	assert.equal(size.placeholder, "12px");
	if (size.touch) assert.equal(size.input, "16px");

	await page.setViewportSize({ width: 786, height: 1704 });
	assert(await waitFor(() => page.locator("#panel").evaluate((panel) => panel.style.zoom === "2")));
	assert.equal(await modal.locator(".app-settings-body").evaluate((body) => getComputedStyle(body).flexDirection), "column",
		"Settings stays compact at the same logical width even when the page viewport is wide");
	await modal.getByRole("button", { name: "Sidebar", exact: true }).click();
	await modal.locator("#setting-keep-sidebar-size").uncheck();
	assert(await waitFor(async () => {
		const drawn = (await close.boundingBox()).height;
		return Math.abs(drawn / parseFloat(await close.evaluate((button) => getComputedStyle(button).height)) - 1) < 0.05;
	}), "turning the preference off draws Settings at its normal size");
});

test("Phone Sidebar Settings loads private sections when the publisher blocks inline scripts", async (t) => {
	const shell = "https://backchnnl.app/sidebar-settings";
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const hash = createHash("sha256").update(source).digest("base64");
	const app = await launchApp({
		source, topHosts: [new URL(article.url).hostname], sharedStore: true, hasTouch: true, isMobile: true, contentPages: [shell],
		viewport: { width: 393, height: 852 }, settings: { autoOpenSidebar: true, updateCheck: false, hiddenTopics: [privateTopic] },
		values: { "HNewhere:blocked_sites": ["private.example.org"] },
		pages: { [article.url]: {
			html: '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Article with strict CSP</title><article><p>The publisher applies a script policy.</p></article>',
			headers: { "content-security-policy": `script-src 'sha256-${hash}'` },
		} },
	});
	t.after(() => app.browser.close());
	await app.context.route(shell, (route) => route.fulfill({
		contentType: "text/html", headers: { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'" },
		body: '<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body></body></html>',
	}));
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto(article.url);
	await openSettings(page);
	const sidebar = page.getByRole("dialog", { name: "Settings" });
	for (const [section, control] of [
		["Sidebar", (frame) => frame.getByRole("option", { name: /private.example.org/ })],
		["Content", (frame) => frame.getByRole("button", { name: `Show again, ${privateTopic}` })],
		["Collection", (frame) => frame.getByRole("button", { name: "Download JSON" })],
	]) {
		await sidebar.getByRole("button", { name: section, exact: true }).click();
		const getFrame = () => page.frames().find((entry) => entry.url().startsWith(shell));
		assert(await waitFor(getFrame, 3500), `${section} loads inside Settings`);
		const frame = getFrame();
		await control(frame).waitFor();
		assert.equal(await sidebar.getByRole("link", { name: /Open .*settings|Manage disabled sites/ }).count(), 0);
	}
	assert.equal(await page.getByText("private.example.org").count(), 0);
	assert.equal(await page.getByText(privateTopic).count(), 0);
	assert.deepEqual(app.context.pages(), [page]);
});

test("A publisher that blocks both Settings frames leaves an empty Filters table and opens the requested settings", async () => {
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const hash = createHash("sha256").update(source).digest("base64");
	const app = await launchApp({
		source, topHosts: [new URL(article.url).hostname], sharedStore: true,
		settings: { autoOpenSidebar: true, updateCheck: false },
		pages: { [article.url]: {
			html: "<title>Article with strict CSP</title><article><p>The publisher applies a script policy.</p></article>",
			headers: { "content-security-policy": `frame-src 'none'; script-src 'sha256-${hash}'` },
		} },
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(6000);
		await page.goto(article.url);
		await openSettings(page);
		await page.getByRole("button", { name: "Content", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Settings" });
		const list = modal.getByRole("listbox", { name: "Hidden topics and links" });
		await list.waitFor();
		assert.equal(await list.getByRole("option").count(), 0);
		assert(await modal.getByRole("button", { name: "Add filter", exact: true }).isDisabled());
		const [settings] = await Promise.all([
			app.context.waitForEvent("page"),
			page.getByRole("link", { name: "Open Filters settings", exact: true }).click(),
		]);
		await settings.getByRole("button", { name: "Add filter" }).waitFor({ timeout: 5000 });
		assert.equal(settings.url(), "https://backchnnl.app/#settings/filters");
		assert.equal(await settings.locator("#app-rail").count(), 0);
		assert.equal(page.url(), article.url);
		assert(await page.getByRole("dialog", { name: "Settings" }).isVisible());
	} finally {
		await app.browser.close();
	}
});

test("A publisher that blocks the saved-list frame opens Collection directly in Backchannel", async () => {
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const hash = createHash("sha256").update(source).digest("base64");
	const title = "A private saved link on a publisher with strict CSP";
	const app = await launchApp({
		source, topHosts: [new URL(article.url).hostname], sharedStore: true,
		settings: { autoOpenSidebar: true, updateCheck: false },
		values: {
			"HNewhere:collected": [{ url: "https://saved.example.net/private", key: "saved.example.net/private", title, addedAt: Date.now() }],
			"HNewhere:collected_migrated": true,
			"HNewhere:collection_filed": true,
		},
		pages: { [article.url]: {
			html: "<title>Publisher with strict CSP</title><article><p>Publisher content</p></article>",
			headers: { "content-security-policy": `script-src 'sha256-${hash}'` },
		} },
	});
	try {
		const { page, context } = app;
		page.setDefaultTimeout(5000);
		await page.goto(article.url);
		await page.locator("#sidebar-more").click();
		await page.locator("#sidebar-library").click();
		await page.getByRole("tab", { name: "Collection", exact: true }).click();
		const [library] = await Promise.all([
			context.waitForEvent("page", { timeout: 5500 }),
			page.getByRole("link", { name: "Open Collection", exact: true }).click(),
		]);
		await library.waitForURL("https://backchnnl.app/#library/collection");
		assert(await waitFor(() => library.frame("backchannel-saved-list"), 3500));
		await library.frame("backchannel-saved-list").getByRole("link", { name: title, exact: true }).waitFor({ timeout: 5000 });
		assert.equal(await library.locator("#app-rail").count(), 0);
		assert.equal(page.url(), article.url);
		assert(await page.locator("#panel.browsing").isVisible());
	} finally {
		await app.browser.close();
	}
});

async function saveSidebarNote(page, editor, text) {
	await page.locator("#discussion-notes").click();
	const pad = editor.getByRole("region", {name: "Article notes"});
	await pad.getByRole("combobox", {name:"Note format"}).selectOption("markdown");
	await pad.getByRole("textbox", {name:"Markdown article notes"}).fill(text);
	await pad.getByRole("status").getByText("Saved", {exact:true}).waitFor({timeout:6000});
}

test("The docked Sidebar saves a note without sending the draft to the publisher or opening Reader", async () => {
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true, resubmissions: 2,
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
		values: { "HNewhere:source_account:hn": "signed-in", "HNewhere:width": 280 },
	});
	try {
		await app.page.addInitScript(() => {
			window.sidebarMessages = [];
			window.addEventListener("message", (event) => window.sidebarMessages.push(JSON.stringify(event.data)));
		});
		await app.page.goto(article.url);
		const bar = app.page.locator("#sidebar-discussion-compose");
		const editor = await sidebarComposer(app.page);
		const draft = "Private draft typed in the docked Sidebar";
		const send = editor.locator(".compose-send-row");
		const comment = editor.getByRole("button", { name: "Add a comment" });
		const input = editor.getByRole("textbox");
		await input.waitFor();
		const fieldStyle = (field) => field.evaluate((node) => {
			const style = getComputedStyle(node);
			const frame = getComputedStyle(node.closest(".compose-field"));
			return { font: style.fontSize, line: style.lineHeight, padding: style.padding,
				background: frame.backgroundColor, border: frame.borderColor, radius: frame.borderRadius };
		});
		const sidebarField = await fieldStyle(input);
		const controlsLayout = (field) => field.evaluate((node) => {
			const box = node.closest(".compose-box");
			const fieldBounds = node.getBoundingClientRect();
			const format = box.querySelector(".composer-format-toggle");
			const note = box.querySelector(".compose-send-note");
			const comment = box.querySelector(".compose-send-comment");
			const toolbar = box.querySelector(".composer-formatting")?.getBoundingClientRect();
			const controls = [format, note, comment].filter(button=>button && !button.hidden).map((button) => button.getBoundingClientRect());
			const region = box.querySelector(".compose-field").getBoundingClientRect();
			return {
				labels: [note, comment].filter(button=>button && !button.hidden).map(button=>button.innerText.trim()),
				arrow: Boolean(comment.querySelector("svg")),
				aligned: controls.every(({ top, height }) => top >= fieldBounds.bottom - 1 &&
					Math.abs(top - controls[0].top) <= 1 && Math.abs(height - controls[0].height) <= 1),
				fits: controls.every(({ left, right, width }) => width > 0 && left >= region.left && right <= region.right && right <= innerWidth),
				toolbarAbove: Boolean(toolbar?.height && toolbar.bottom <= fieldBounds.top),
			};
		});
		const expectedControls = { labels: ["Comment"], arrow: false, aligned: true, fits: true, toolbarAbove: false };
		const verifyTextSpacing = async (field) => {
			const spacing = await field.evaluate((node) => {
				const region = node.closest(".compose-field");
				const toolbar = region.querySelector(".composer-formatting");
				const actions = region.querySelector(".composer-actions");
				const bounds = node.getBoundingClientRect();
				const { paddingTop, paddingBottom } = getComputedStyle(node);
				const preceding = toolbar.hidden
					? region.getBoundingClientRect().top + parseFloat(getComputedStyle(region).borderTopWidth)
					: toolbar.getBoundingClientRect().bottom - parseFloat(getComputedStyle(toolbar).paddingBottom);
				const following = actions.getBoundingClientRect().top + parseFloat(getComputedStyle(actions).paddingTop);
				return { above: bounds.top + parseFloat(paddingTop) - preceding, below: following - bounds.bottom + parseFloat(paddingBottom) };
			});
			assert(spacing.above >= 8 && Math.abs(spacing.above - spacing.below) <= 1, JSON.stringify(spacing));
		};
		const verifyFormatting = async (field, composer, notes = false) => {
			const formatting = composer.getByRole("button", { name: "Formatting", exact: true });
			const toolbar = composer.getByRole("group", { name: "Text formatting" });
			await formatting.waitFor({ timeout: 5000 });
			assert(await toolbar.isHidden());
			assert.deepEqual(await controlsLayout(field), expectedControls);
			await formatting.click();
			await toolbar.waitFor();
			assert.deepEqual(await controlsLayout(field), { ...expectedControls, toolbarAbove: true });
			const buttons = toolbar.getByRole("button");
			assert.deepEqual(await buttons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label"))),
				notes ? ["Bold", "Italic", "Underline", "Strikethrough", "Quote", "Code block"] : ["Italic", "Quote", "Code block"]);
			assert(await buttons.evaluateAll((nodes) => nodes.every((node) => {
				const bounds = node.getBoundingClientRect();
				const row = node.parentElement.getBoundingClientRect();
				return node.querySelector("svg[aria-hidden='true']") &&
					bounds.top >= row.top && bounds.bottom <= row.bottom &&
					bounds.left >= row.left && bounds.right <= row.right && bounds.right <= innerWidth;
			})));
			await fillComposer(field, "Emphasis");
			await verifyTextSpacing(field);
			for (const [name, tags] of notes ? [["Bold", "b, strong"], ["Underline", "u"], ["Strikethrough", "s, strike, del"]] : []) {
				await field.press("Shift+ArrowLeft");
				const style = toolbar.getByRole("button", { name, exact: true });
				await style.click();
				assert.equal(await field.locator(tags).innerText({ timeout: 3000 }), "s");
				await style.click();
				assert.equal(await field.locator(tags).count(), 0);
				await field.press("ArrowRight");
			}
			await field.press("Shift+ArrowLeft");
			await toolbar.getByRole("button", { name: "Italic" }).click();
			assert.equal(await field.locator("em, i").innerText(), "s");
			await toolbar.getByRole("button", { name: "Quote" }).click();
			assert.equal(await field.locator("blockquote").innerText(), "Emphasis");
			const code = toolbar.getByRole("button", { name: "Code block" });
			await code.click();
			assert.equal(await field.locator("pre").innerText(), "Emphasis");
			await code.click();
			assert.equal(await field.locator("pre").count(), 0);
			await fillComposer(field, Array.from({ length: 9 }, (_, index) => "Line " + (index + 1)).join("\n"));
			const size = await field.evaluate((node) => {
				const style = getComputedStyle(node);
				const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
				return { lines: Math.round((node.clientHeight - padding) / parseFloat(style.lineHeight)), scrolls: node.scrollHeight > node.clientHeight };
			});
			assert.deepEqual(size, { lines: 6, scrolls: true });
			await formatting.click();
			assert(await toolbar.isHidden());
			await fillComposer(field, "Emphasis");
			await verifyTextSpacing(field);
			await fillComposer(field, "");
		};
		assert(await bar.evaluate((node) => {
			const panel = node.closest("#panel").getBoundingClientRect();
			const box = node.getBoundingClientRect();
			return Math.abs(panel.bottom - box.bottom) <= 1 && box.height <= 80;
		}));
		assert.equal(await editor.evaluate(() => self.origin), "null");
		assert.equal(await app.page.evaluate(() => {
			try { return Boolean(window.frames["backchannel-sidebar-composer"].document); } catch { return false; }
		}), false);
		await input.click();
		assert.deepEqual(app.context.pages(), [app.page]);
		await verifyFormatting(input, editor);
		assert(await send.isVisible(), "the action row is visible before typing");
		assert(await comment.isDisabled());
		await fillComposer(input, draft);
		await comment.press("Enter");
		const targets = editor.getByRole("group", { name: "Choose a discussion" });
		await targets.waitFor({ timeout: 6000 });
		assert.equal(await targets.getByRole("button").count(), 3);
		assert(await waitFor(() => targets.evaluate((node) => {
			const { left, right, top, bottom } = node.getBoundingClientRect();
			return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
		})), "the chooser fits in the private frame");
		const firstTarget = targets.getByRole("button").first();
		assert(await firstTarget.evaluate((node) => node === document.activeElement));
		await firstTarget.press("Escape");
		await targets.waitFor({ state: "hidden" });
		assert(await comment.evaluate((node) => node === document.activeElement));
		assert.equal(await input.innerText(), draft);
		await fillComposer(input, "");
		assert(await comment.isDisabled());
		await fillComposer(input, draft);
		await editor.getByRole("button", { name: "Formatting", exact: true }).click();
		await input.press("ControlOrMeta+a");
		await editor.getByRole("button", { name: "Italic" }).click();
		assert.equal(await app.page.locator(".composer-text").count(), 0);
		assert(await editor.getByRole("button", { name: "Keep a note" }).isHidden());
		await saveSidebarNote(app.page, editor, draft);
		assert(await waitFor(() => app.store.get(`HNewhere:notes:url:${articleKey}`)?.notes?.some(({ text }) => text === draft)));
		assert(!await app.page.evaluate((value) => window.sidebarMessages.some((message) => message?.includes(value)), draft));
		assert.equal(await app.page.getByText(draft).count(), 0);
		assert.deepEqual(app.context.pages(), [app.page]);

		await app.page.goto("https://backchnnl.app/");
		await app.page.locator("#app-list-body .browse-title-link").first().click({ timeout: 6000 });
		const readerComposer = app.page.locator("#app-discussion-compose");
		const readerField = readerComposer.locator(".composer-text");
		await app.page.locator("#panel > header #app-bar-compose").waitFor({ timeout: 6000 });
		await openComposer(app.page);
		await readerField.waitFor({ timeout: 6000 });
		await readerField.evaluate((node) => node.blur());
		assert.deepEqual(sidebarField, await fieldStyle(readerField));
		expectedControls.labels = ["Note", "Comment"];
		await verifyFormatting(readerField, readerComposer, true);
	} finally {
		await app.browser.close();
	}
});

test("a click opens the Sidebar composer even when the browser leaves focus where it was", async (t) => {
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true, hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 },
		values: { "HNewhere:source_account:hn": "signed-in" },
		settings: { autoOpenSidebar: true, sources: { hn: true }, notepad: true, updateCheck: false },
	});
	t.after(() => app.browser.close());
	app.page.setDefaultTimeout(5000);
	await app.page.goto(article.url);
	const editor = await sidebarComposer(app.page);
	const field = editor.locator('.composer-text[contenteditable="true"][data-placeholder*="comment"]');
	await field.waitFor();
	await editor.evaluate(() => document.addEventListener("mousedown", (event) => event.preventDefault(), true));
	await field.click();
	assert(await waitFor(() => field.evaluate((node) => document.activeElement === node), 3000), "the clicked field has focus");
	assert(await waitFor(() => editor.locator(".composer-actions").isVisible(), 3000), "the compact composer opens");
});

for (const responsive of [true, false]) test(`the phone Sidebar composer starts compact on a ${responsive ? "responsive" : "desktop-width"} page`, async (t) => {
	const fixture = articleFor(article.url);
	const html = responsive
		? fixture.html.replace("<head>", '<head><meta name="viewport" content="width=device-width, initial-scale=1">')
		: fixture.html;
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true, hasTouch: true, isMobile: true,
		viewport: { width: 393, height: 852 }, pages: { [article.url]: { ...fixture, html } },
		values: { "HNewhere:source_account:hn": "signed-in" },
		settings: { autoOpenSidebar: true, sources: { hn: true }, notepad: true, updateCheck: false },
	});
	t.after(() => app.browser.close());
	app.page.setDefaultTimeout(5000);
	await app.page.goto(article.url);
	const editor = await sidebarComposer(app.page);
	const field = editor.locator('.composer-text[contenteditable="true"][data-placeholder*="comment"]');
	await field.waitFor();
	const actions = editor.locator(".composer-actions");
	const scale = () => app.page.evaluate(() => visualViewport.scale);
	const originalScale = await scale();
	const tap = async (control) => {
		// Firefox gets a mouse click, so a failure's recorded events include mousedown and click.
		if (app.browser.browserType().name() === "firefox") return control.click();
		if (originalScale === 1 || app.browser.browserType().name() !== "webkit") return control.tap();
		// The WebKit test driver takes viewport pixels for taps on zoomed pages.
		const { x, y, width, height } = await control.boundingBox();
		await app.page.touchscreen.tap((x + width / 2) * originalScale, (y + height / 2) * originalScale);
	};
	assert((await field.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))) * originalScale >= 15.9,
		"the editable font meets Safari's 16px focus threshold at the current viewport scale");
	assert(await actions.isHidden());
	const bar = app.page.locator("#sidebar-discussion-compose");
	const compact = await bar.boundingBox();
	await editor.evaluate(() => {
		const events = window.__composerEvents = [];
		const start = performance.now();
		const note = (kind, target) => events.length < 40 && events.push(kind + ":" + (target?.className || target?.nodeName || "window") + "@" + Math.round(performance.now() - start));
		for (const kind of ["pointerdown", "mousedown", "focusin", "focusout", "click"]) document.addEventListener(kind, (event) => note(kind, event.target), true);
		window.addEventListener("blur", () => note("window-blur"));
		window.addEventListener("message", () => note("message"), true);
		document.querySelector(".composer-text").dataset.tapProbe = "before";
	});
	await tap(field);
	if (!await waitFor(() => actions.isVisible(), 5000)) {
		assert.fail("a tap opens the compact composer: " + JSON.stringify(await editor.evaluate(() => {
			const box = document.querySelector(".compose-field");
			return { active: document.activeElement?.className, documentFocus: document.hasFocus(), focusWithin: box?.matches(":focus-within"),
				phone: document.body.classList.contains("is-phone"), sameField: document.querySelector(".composer-text")?.dataset.tapProbe === "before",
				events: window.__composerEvents };
		})));
	}
	assert.equal(await scale(), originalScale);
	assert.equal(await actions.locator(".compose-send-note").count(), 0, "the Notes tab is where the Sidebar keeps private notes");
	assert.equal(await actions.locator(".compose-send-comment").innerText(), "Comment");
	assert(await waitFor(async () => (await bar.boundingBox()).height > compact.height + 20));
	const format = actions.getByRole("button", { name: "Formatting", exact: true });
	const toolbar = editor.getByRole("group", { name: "Text formatting" });
	await tap(format);
	await toolbar.waitFor();
	await format.click();
	await toolbar.waitFor({ state: "hidden" });
	await fillComposer(field, "Keep the draft when focus leaves.");
	await field.evaluate((node) => node.blur());
	assert(await actions.isVisible());
	await fillComposer(field, "");
	await field.evaluate((node) => node.blur());
	await actions.waitFor({ state: "hidden" });
	assert.deepEqual(app.errors, []);
});

for (const blocksFrames of [false, true]) test(blocksFrames ?
	"The Sidebar opens a dedicated private composer when the publisher blocks both editor frames" :
	"The Sidebar shows an inline private composer under a strict script policy", async (t) => {
	const source = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const hash = createHash("sha256").update(source).digest("base64");
	const editorURL = "https://topics.backchnnl.app/sidebar-composer";
	const sourceHost = "news.ycombinator.com";
	const discussionURL = `https://${sourceHost}/item?id=${article.id}`;
	const response = JSON.parse(await readFile(new URL("../../contracts/v1/composer.json", import.meta.url), "utf8"));
	const app = await launchApp({
		source, topHosts: [new URL(article.url).hostname, new URL(editorURL).hostname, sourceHost], sharedStore: true, contentPages: [editorURL],
		values: { "HNewhere:source_account:hn": "signed-in" },
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
		pages: { [article.url]: {
			html: "<title>Article with strict CSP</title><article><p>The publisher applies a script policy.</p></article>",
			headers: { "content-security-policy": `script-src 'sha256-${hash}'${blocksFrames ? "; frame-src 'none'" : ""}` },
		} },
	});
	t.after(() => app.browser.close());
	await app.context.route(editorURL, async (route) => {
		assert.equal(route.request().headers().referer, undefined);
		assert.equal(route.request().postData(), null);
		await route.fulfill({ status: response.status, headers: response.headers, body: response.body });
	});
	const { page } = app;
	await page.addInitScript(() => {
		if (window.top !== window) return;
		window.composerKeys = [];
		document.addEventListener("keydown", (event) => window.composerKeys.push(event.key), true);
	});
	await page.goto(article.url);
	if (blocksFrames) {
		const posted = "A fixture comment from the separate Backchannel composer";
		const submissions = [];
		await app.context.route(discussionURL, (route) => route.fulfill({
			contentType: "text/html",
			body: '<form action="/comment" method="post"><textarea name="text"></textarea></form>',
		}));
		await app.context.route(`https://${sourceHost}/comment`, (route) => {
			submissions.push(new URLSearchParams(route.request().postData()).get("text"));
			return route.fulfill({ contentType: "text/html", body: '<div class="commtext">' + posted + "</div>" });
		});
		const bar = page.locator("#sidebar-discussion-compose");
		await page.locator("#sidebar-compose-toggle").waitFor({ timeout: 8000 });
		await openComposer(page);
		const open = bar.getByRole("button", { name: "Open composer in Backchannel" });
		await open.waitFor({ timeout: 8000 });
		assert.deepEqual(app.context.pages(), [page], "the separate composer requires a click");
		const [editor] = await Promise.all([app.context.waitForEvent("page"), open.click()]);
		await editor.waitForURL((url) => url.origin + url.pathname === editorURL);
		const input = editor.getByRole("textbox");
		await input.waitFor();
		assert.equal(await editor.evaluate(() => window.opener), null);
		await fillComposer(input, privateNote);
		const comment = editor.getByRole("button", { name: "Add a comment" });
		await comment.waitFor();
		assert(await editor.getByRole("button", { name: "Keep a note" }).isHidden());
		await fillComposer(input, posted);
		await comment.click();
		await editor.getByRole("status").getByText("Comment posted.").waitFor();
		assert.deepEqual(submissions, [posted]);
		assert.equal(await page.getByText(privateNote).count(), 0);
		assert.deepEqual(await page.evaluate(() => window.composerKeys), []);
		assert.equal(page.url(), article.url);
		await editor.close();
		await page.getByRole("button", {name:"Notes", exact:true}).click();
		const [notesWindow] = await Promise.all([app.context.waitForEvent("page"), bar.getByRole("button", {name:"Open notes in Backchannel"}).click()]);
		await notesWindow.waitForURL(url => url.origin + url.pathname === editorURL);
		const pad = notesWindow.getByRole("region", {name:"Article notes"});
		await pad.getByRole("textbox", {name:"Formatted article notes"}).waitFor();
		assert.equal(await notesWindow.evaluate(() => window.opener), null);
		await pad.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
		await pad.getByRole("textbox", {name:"Markdown article notes"}).fill(privateNote + " updated");
		await pad.getByRole("status").getByText("Saved", {exact:true}).waitFor();
		assert.equal(app.store.get(`HNewhere:notes:url:${articleKey}`).notes[0].text, privateNote + " updated");
		assert(await page.locator("#panel").isVisible());
		return;
	}
	const editor = () => page.frames().find((frame) => frame.url().startsWith(editorURL));
	assert(await waitFor(editor, 6000), "the composer loads in the Sidebar");
	await page.locator("#sidebar-compose-toggle").waitFor({ timeout: 6000 });
	await openComposer(page);
	const input = editor().getByRole("textbox");
	await input.waitFor({ timeout: 6000 });
	await input.click();
	await input.pressSequentially(privateNote);
	assert(await editor().getByRole("button", { name: "Keep a note" }).isHidden());
	await saveSidebarNote(page, editor(), privateNote);
	assert(await waitFor(() => app.store.get(`HNewhere:notes:url:${articleKey}`)?.notes?.some(({ text }) => text === privateNote)));
	assert.equal(await page.getByText(privateNote).count(), 0);
	assert.deepEqual(await page.evaluate(() => window.composerKeys), []);
	assert.equal(await page.evaluate(() => {
		try { return Boolean(window.frames["backchannel-sidebar-composer"].document); } catch { return false; }
	}), false);
	assert.equal(page.url(), article.url);
	assert.deepEqual(app.context.pages(), [page]);
});

test("A Sidebar note can be kept when the discussion source goes offline", async (t) => {
	const outage = { match: () => false, status: 503 };
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true,
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
		responses: [outage],
	});
	t.after(() => app.browser.close());
	await app.page.goto(article.url);
	await app.page.locator(".comment[data-comment-id]").first().waitFor();
	assert(await app.page.locator("#sidebar-compose-toggle").isHidden());
	outage.match = (url) => ["hn.algolia.com", "hacker-news.firebaseio.com"].includes(new URL(url).hostname) ||
		url.startsWith("https://news.ycombinator.com/news");
	await saveSidebarNote(app.page, app.page.frame("backchannel-sidebar-composer"), privateNote);
	assert(await waitFor(() => app.store.get(`HNewhere:notes:url:${articleKey}`)?.notes?.some(({ text }) => text === privateNote)));
	assert.deepEqual(app.context.pages(), [app.page]);
	assert.deepEqual(app.errors, []);
});

test("The Sidebar composer posts to the discussion and keeps a draft after a failed attempt", { timeout: 25000 }, async (t) => {
	const discussion = "https://news.ycombinator.com/item?id=" + article.id;
	const posted = "A fixture comment from the Sidebar";
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname, "news.ycombinator.com"], sharedStore: true,
		values: { "HNewhere:source_account:hn": "signed-in" },
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
		launchOptions: process.env.ENGINE === "chromium" || !process.env.ENGINE ? { ignoreDefaultArgs: ["--disable-popup-blocking"] } : {},
	});
	t.after(() => app.browser.close());
	let hasForm = false;
	const submissions = [];
	await app.context.route(discussion, (route) => route.fulfill({
		contentType: "text/html",
		body: hasForm ? '<form action="/comment" method="post"><textarea name="text"></textarea></form>' : "<p>Discussion is unavailable.</p>",
	}));
	await app.context.route("https://news.ycombinator.com/comment", (route) => {
		submissions.push(new URLSearchParams(route.request().postData()).get("text"));
		return route.fulfill({ contentType: "text/html", body: '<div class="commtext">' + posted + "</div>" });
	});
	const visits = [];
	app.context.on("page", (popup) => popup.on("framenavigated", (frame) => {
		if (frame === popup.mainFrame()) visits.push(frame.url());
	}));
	await app.page.goto(article.url);
	await app.page.locator(".comment[data-comment-id]").first().waitFor();
	const editor = await sidebarComposer(app.page);
	const field = editor.getByRole("textbox");
	await fillComposer(field, posted);
	await editor.getByRole("button", { name: "Formatting", exact: true }).click();
	await field.press("ControlOrMeta+a");
	await editor.getByRole("button", { name: "Italic", exact: true }).click();
	const submit = editor.getByRole("button", { name: "Add a comment" });
	await submit.click();
	await editor.getByRole("status").getByText(/Could not find the comment box/).waitFor({ timeout: 6000 });
	assert.equal(await field.innerText(), posted);
	assert.deepEqual(submissions, []);
	hasForm = true;
	await submit.click();
	await editor.getByRole("status").getByText("Comment posted.").waitFor({ timeout: 6000 });
	assert.equal(await field.innerText(), "");
	assert.deepEqual(submissions, ["*" + posted + "*"]);
	assert(await waitFor(() => app.context.pages().length === 1), app.context.pages().map((page) => page.url()).join(", "));
	assert.equal(app.page.url(), article.url);
	assert(visits.some((url) => url.startsWith(discussion)));
	assert(visits.every((url) => url === "about:blank" || new URL(url).hostname === "news.ycombinator.com"));
	assert.deepEqual(app.errors, []);
});

test("Sidebar saves keep the identity of the rendered discussion", async () => {
	const app = await launchApp({
		appHost: new URL(article.url).hostname, sharedStore: true,
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
	});
	try {
		await app.page.goto(article.url);
		await app.page.locator("#sidebar-more").click();
		const save = app.page.locator("#sidebar-save-page");
		await save.waitFor();
		const key = await save.getAttribute("data-save-key");
		assert(key);
		await save.evaluate((button) => {
			button.dataset.saveKey = "fixture:other";
			button.dataset.saveKind = "comment";
		});
		await save.click();
		assert(await waitFor(() => app.store.get("HNewhere:favorites")?.some((entry) => entry.key === key)));
		assert.equal(app.store.get("HNewhere:favorites").some((entry) => entry.key === "fixture:other"), false);
		await app.page.locator("#sidebar-more").click();
		await save.click();
		assert(await waitFor(() => app.store.get("HNewhere:favorites")?.length === 0));
	} finally {
		await app.browser.close();
	}
});

test("Reader shortcuts require keyboard focus outside the publisher frame", async () => {
	const app = await launchApp({ sharedStore: true, settings: { updateCheck: false } });
	try {
		await app.page.goto("https://backchnnl.app/");
		await app.page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
		await app.page.locator('#app-article-body[data-mode="frame-agent"]').waitFor();
		const frame = app.page.locator(".app-article-frame");
		const publisherLink = frame.contentFrame().locator("#onward-link");
		await publisherLink.focus();
		assert(await publisherLink.evaluate((link) => document.activeElement === link), "keyboard focus enters the publisher");
		assert(await frame.evaluate((node) => node.getRootNode().activeElement === node));
		await app.page.keyboard.press("s");
		assert.equal(app.store.get("HNewhere:favorites")?.length ?? 0, 0, "the publisher keystroke does not save the article");

		const save = app.page.locator('#app-article-actions [data-item-action="save"]');
		await save.focus();
		assert(await save.evaluate((button) => button.getRootNode().activeElement === button), "keyboard focus returns to Reader");
		await app.page.keyboard.press("s");
		assert(await waitFor(() => app.store.get("HNewhere:favorites")?.some((item) => item.url === article.url)),
			"Reader keyboard focus enables the Save shortcut for the open article");
	} finally {
		await app.browser.close();
	}
});

const selectParagraph = (target) => target.first().evaluate((paragraph) => {
	const range = document.createRange();
	range.selectNodeContents(paragraph);
	window.getSelection().removeAllRanges();
	window.getSelection().addRange(range);
	paragraph.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true }));
	return range.toString().trim();
});

test("Selecting text offers no note popup on a page, in the reading view or in a live article", async () => {
	const original = STORIES[1];
	const app = await launchApp({ topHosts: [new URL(article.url).hostname], sharedStore: true, settings: { autoOpenSidebar: true, updateCheck: false } });
	try {
		const { page } = app;
		const offered = async (where, target, scope = page) => {
			assert((await selectParagraph(target)).length > 20, where);
			await page.keyboard.press("Shift");
			await page.waitForTimeout(400);
			assert.equal(await scope.locator("body").evaluate(() => document.documentElement.outerHTML.includes("Add note")), false, where);
			assert.equal(await page.getByRole("button", { name: "Add note" }).count(), 0, where);
		};
		await page.goto("https://backchnnl.app/");
		await page.locator(`#app-list-body .browse-title-link[href="${original.url}"]`).first().click();
		await page.locator(".bc-reader p").first().waitFor();
		await offered("reading view", page.locator(".bc-reader p"));
		await page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
		await page.locator('#app-article-body[data-mode="frame-agent"]').waitFor();
		const frame = page.locator(".app-article-frame").contentFrame();
		await offered("live article", frame.locator("p"), frame);
		await page.goto(article.url);
		await page.locator(".comment[data-comment-id]").first().waitFor();
		await offered("publisher page", page.locator("article p"));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("A note saved on a passage keeps its quote and its highlight", async () => {
	const original = STORIES[1];
	const key = `HNewhere:notes:url:${new URL(original.url).host + new URL(original.url).pathname}`;
	let quote = "";
	for (const seeded of [false, true]) {
		const app = await launchApp({ sharedStore: true, settings: { annotations: true, updateCheck: false },
			values: seeded ? { [key]: { version: 1, notes: [{ id: "kept", text: privateNote, exact: quote, created: 1, url: original.url }] } } : {} });
		try {
			const { page } = app;
			await page.goto("https://backchnnl.app/");
			await page.locator(`#app-list-body .browse-title-link[href="${original.url}"]`).first().click();
			const paragraph = page.locator(".bc-reader p").first();
			await paragraph.waitFor();
			if (!seeded) {
				quote = (await paragraph.textContent()).replace(/\s+/g, " ").trim();
				continue;
			}
			const highlight = page.locator(".annotation-highlight, [data-hnewhere-annotation-overlay] *");
			assert(await waitFor(async () => (await highlight.count()) > 0, 5000), "the saved passage is still highlighted");
			await page.locator("#discussion-notes").click();
			const notepad = page.locator(".article-notepad");
			await notepad.getByText(privateNote).waitFor();
			assert((await notepad.innerText()).replace(/\s+/g, " ").includes(quote.slice(0, 60)), "the quoted passage is still in the notepad");
			assert.equal(app.store.get(key).notes[0].exact, quote);
			assert.deepEqual(app.errors, []);
		} finally {
			await app.browser.close();
		}
	}
});

test("Only the exact HTTPS origin starts Reader", async () => {
	const app = await launchApp({ sharedStore: true, settings: { updateCheck: false } });
	try {
		await app.context.route(/^(?:http:\/\/backchnnl\.app|https:\/\/backchnnl\.app:8443)\//, (route) => route.fulfill({
			contentType: "text/html", body: "<!doctype html><title>Reader origin fixture</title><p>Page content</p>",
		}));
		for (const origin of ["http://backchnnl.app", "https://backchnnl.app:8443"]) {
			await app.page.goto(origin + "/");
			await app.page.locator('[data-backchannel-installed], [data-hnewhere-sidebar], #hn-restore-button, #hn-collapse-button, #hn-submit-button').first().waitFor({ state: "attached" });
			assert.equal(await app.page.locator("#app").count(), 0, origin);
		}
		await app.page.goto("https://backchnnl.app/");
		await app.page.locator("#app").waitFor();
	} finally {
		await app.browser.close();
	}
});

test("Notes saved on a PDF open once in Reader and stay apart from another edition", async () => {
	const url = "https://edition.example.org/research.pdf";
	const title = "Fixture paper";
	const key = "HNewhere:notes:pdf:edition-archive-test";
	const other = "HNewhere:notes:pdf:edition-other-test";
	const previousNote = "Page six from an earlier reading";
	const original = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const beforeNotes = "await paintCollectionTag(ui, stories, seenTimes, { counted: false });";
	assert(original.includes(beforeNotes));
	const source = original.replace(beforeNotes, "if (appState) await window.__holdInitialDiscussion();\n\t\t" + beforeNotes);
	const discussion = Promise.withResolvers();
	let initialRenderWaiting = false;
	const app = await launchApp({
		source,
		topHosts: ["edition.example.org"], sharedStore: true, extraStories: [{ url, title }],
		settings: { autoOpenSidebar: true, updateCheck: false },
		pages: { [url]: { html: `<title>${title}</title><article><div class="pdfViewer"><div class="page" data-page-number="7"><div class="textLayer"><p>A long passage in the seventh page of the paper.</p></div></div></div></article>` } },
		values: {
			[key]: { version: 1, notes: [{ id: "old", text: previousNote, page: 6, created: 1 },
				{ id: "passage", text: privateNote, exact: "A long passage in the seventh page of the paper.", page: 7, created: 2 }] },
			[other]: { version: 1, notes: [{ id: "other", text: "Notes for a different edition", page: 2, created: 1 }] },
			"HNewhere:notes_index": [
				{ kind: "pdf", id: "edition-archive-test", key, url: `${url}#page=6`, title, count: 2, updated: 1 },
				{ kind: "pdf", id: "edition-other-test", key: other, url: `${url}?edition=other`, title, count: 1, updated: 1 },
			],
		},
	});
	try {
		await app.context.exposeFunction("__holdInitialDiscussion", () => {
			initialRenderWaiting = true;
			return discussion.promise;
		});
		const reader = await app.context.newPage();
		await reader.goto("https://backchnnl.app/");
		await reader.locator('#app-rail [data-app-view="collection"]').click();
		await reader.locator("#app-list-body").getByRole("link", { name: title, exact:true }).first().click({timeout: 6000});
		assert(await waitFor(() => initialRenderWaiting, 6000));
		const notepad = reader.locator("[data-notes-section]");
		discussion.resolve();
		await reader.locator('#comments-content .comment[data-comment-id^="hn:"]').first().waitFor();
		await notepad.getByText(privateNote, { exact: true }).waitFor();
		assert.equal(await notepad.count(), 1);
		assert.equal(await notepad.getByText(privateNote, { exact: true }).count(), 1);
		const notes = app.store.get(key).notes;
		assert.deepEqual(notes.map(({ text, page }) => [text, page]), [[previousNote, 6], [privateNote, 7]]);
		assert.equal(app.store.get(other).notes.length, 1);
		assert.equal(app.store.has("HNewhere:notes:pdf:edition-viewer-test"), false);
		assert.equal(app.store.has("HNewhere:notes:url:edition.example.org/research.pdf"), false);
	} finally {
		discussion.resolve();
		await app.browser.close();
	}
});

test("The Sidebar composer opens from the title bar and minimizes from its corner", async () => {
	const app = await launchApp({
		topHosts: [new URL(article.url).hostname], sharedStore: true,
		values: { "HNewhere:source_account:hn": "signed-in" },
		settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
	});
	try {
		const { page } = app;
		await page.goto(article.url);
		const toggle = page.locator("#sidebar-compose-toggle");
		await toggle.waitFor();
		const bar = page.locator("#sidebar-discussion-compose");
		assert.equal(await bar.isVisible(), false);
		await page.locator("#panel").evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
		const sort = await page.locator("#comment-sort").boundingBox();
		const button = await toggle.boundingBox();
		assert.equal(button.y, sort.y);
		assert.equal(button.width, sort.width);
		assert.equal(button.height, sort.height);
		await toggle.click();
		await bar.waitFor();
		assert.equal(await toggle.getAttribute("aria-expanded"), "true");
		const minimize = page.locator("#sidebar-compose-minimize");
		const corner = await bar.boundingBox();
		const minus = await minimize.boundingBox();
		assert(Math.abs(minus.x + minus.width / 2 - corner.x) <= 20 && Math.abs(minus.y + minus.height / 2 - corner.y) <= 14, JSON.stringify({ corner, minus }));
		await minimize.click();
		await bar.waitFor({ state: "hidden" });
		await toggle.waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});
for (const engine of ["webkit", "chromium"]) {
	test(`The Sidebar composer frame lays out while closed and follows the Sidebar's zoom in ${engine}`, { skip: (process.env.ENGINE || engine) !== engine }, async () => {
		const app = await launchApp({
			engine, topHosts: [new URL(article.url).hostname], sharedStore: true,
			values: { "HNewhere:source_account:hn": "signed-in" },
			settings: { autoOpenSidebar: true, updateCheck: false, sources: { hn: true } },
		});
		try {
			const { page } = app;
			await page.goto(article.url);
			await page.locator("#sidebar-compose-toggle").waitFor();
			const frame = () => page.frame("backchannel-sidebar-composer");
			assert(await waitFor(frame), "the composer frame loads while the composer is closed");
			assert(await waitFor(async () => (await frame().evaluate(() => innerWidth).catch(() => 0)) > 0, 3000), "the closed composer's frame is laid out at its width");
			await page.locator("#panel").evaluate((panel) => panel.style.setProperty("zoom", "1.25"));
			await page.locator("#sidebar-compose-toggle").evaluate((button) => button.click());
			await page.locator("#sidebar-compose-area[data-open]").waitFor();
			let inside;
			const fits = await waitFor(async () => {
				inside = await frame().evaluate(() => {
					const root = document.documentElement;
					return { innerWidth, clientWidth: root.clientWidth, innerHeight, scrollHeight: root.scrollHeight,
						scale: Math.round(devicePixelRatio * (Number(getComputedStyle(root).zoom) || 1) * 100) / 100 };
				});
				return inside.clientWidth === inside.innerWidth && inside.scrollHeight <= inside.innerHeight + 1 && inside.scale === 1.25;
			}, 3000);
			assert(fits, "the composer fits its frame at the Sidebar's zoom: " + JSON.stringify(inside));
			assert.deepEqual(app.errors, []);
		} finally {
			await app.browser.close();
		}
	});
}


for (const surface of ["Sidebar", "Reader"]) {
	test(`${surface} article Notes switches Markdown and formatted editing, autosaves and retries privately`, async t => {
		const sidebar = surface === "Sidebar";
		const key = "HNewhere:notes:url:" + articleKey;
		const anchor = { id: "quoted", text: "Earlier thought", exact: "A selected passage", prefix: "before ", suffix: " after", page: 4, created: 2, custom: 19 };
		const app = await launchApp({
			topHosts: [new URL(article.url).hostname], sharedStore: true,
			settings: { autoOpenSidebar: true, notepad: true, updateCheck: false },
			values: { [key]: { version: 1, extensionField: 3, notes: [
				{ id: "legacy", text: "Old text", rich: "<strong>Old text</strong>", created: 1 }, anchor,
			] } },
		});
		t.after(() => app.browser.close());
		app.context.setDefaultTimeout(7000);
		const { page, store } = app;
		const open = async () => {
			await page.goto(sidebar ? article.url : "https://backchnnl.app/");
			if (!sidebar) {
				await showAllFrontPages(page);
				await page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
			}
			await page.getByRole("button", { name: "Notes", exact: true }).click();
			if (sidebar) assert(await waitFor(() => page.frame("backchannel-sidebar-composer")));
			return (sidebar ? page.frame("backchannel-sidebar-composer") : page).getByRole("region", { name: "Article notes" });
		};
		let pad = await open();
		const editor = pad.getByRole("textbox", { name: "Formatted article notes" });
		await editor.locator("strong").getByText("Old text").waitFor();
		await pad.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
		const field = pad.getByRole("textbox", { name: "Markdown article notes" });
		const before = "**Old text**\n\n> A selected passage\n\nEarlier thought";
		assert.equal(await field.inputValue(), before);
		const changed = before.replace("**Old text**", "# Heading\n\n**Bold** and [link](https://example.org/)\n\n- item");
		await field.fill(changed);
		await pad.getByRole("combobox", { name: "Note format" }).selectOption("formatted");
		await editor.getByRole("heading", {name: "Heading"}).waitFor();
		assert.equal(await editor.getByRole("link", { name: "link" }).getAttribute("href"), "https://example.org/");
		assert.equal(await editor.locator("li").textContent(), "item");
		assert(await waitFor(() => store.get(key).notes[0]?.text.startsWith("# Heading")));
		assert.deepEqual(store.get(key).notes[1], { ...anchor });
		assert.equal(store.get(key).extensionField, 3);
		await pad.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
		assert.equal(await field.inputValue(), changed);
		await page.evaluate(key => {
			const write = GM.setValue.bind(GM);
			let fail = true;
			GM.setValue = async (id, value) => {
				if (fail && id === key) { fail = false; throw new Error("Fixture write failure"); }
				return write(id, value);
			};
		}, sidebar ? key : "HNewhere:notes_index");
		await field.fill(changed.replace("Earlier thought", "Private revised thought"));
		await pad.getByRole("status").getByText("Couldn’t save your notes.", {exact: false}).waitFor();
		assert.match(await field.inputValue(), /Private revised thought/);
		await pad.getByRole("button", {name: "Retry"}).click();
		await pad.getByRole("status").getByText("Saved", {exact:true}).waitFor();
		assert.equal(store.get(key).notes[1].exact, anchor.exact);
		assert.equal(store.get(key).notes[1].custom, 19);
		assert.equal(store.get(key).notes[1].page, 4);
		assert.match(store.get(key).notes[1].rich, /^<div data-backchannel-markdown>/);
		if (sidebar) {
			assert.equal(await page.getByText("Private revised thought").count(), 0);
			assert.equal(await page.evaluate(() => {
				try { return !!window.frames["backchannel-sidebar-composer"].document; } catch { return false; }
			}), false);
		}
		pad = await open();
		await pad.getByRole("textbox", {name: "Formatted article notes"}).getByText("Private revised thought").waitFor();
		await pad.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
		await pad.getByRole("textbox", {name:"Markdown article notes"}).fill("> A selected passage\n\nPrivate revised thought");
		await pad.getByRole("status").getByText("Saved", {exact:true}).waitFor();
		assert.deepEqual(store.get(key).notes.map(note => note.id), ["quoted"]);
		assert.deepEqual(app.errors, []);
	});
}

test("Two Reader notepads merge formatted edits and preserve a concurrent quotation", async t => {
	const key = "HNewhere:notes:url:" + articleKey;
	const alias = "archive.example.org/gc";
	const aliasKey = "HNewhere:notes:url:" + alias;
	const app = await launchApp({ sharedStore:true, settings:{updateCheck:false},
		values:{
			[key]: {version:1, notes:[{id:"backchannel-notepad",text:"one two three",created:1}]},
			"HNewhere:notes_index": [{kind:"url", id:alias, key:aliasKey, page:articleKey, url:"https://" + alias}],
		} });
	t.after(() => app.browser.close());
	app.context.setDefaultTimeout(6000);
	const open = async page => {
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		await page.locator(`#app-list-body .browse-title-link[href="${article.url}"]`).first().click();
		await page.getByRole("button",{name:"Notes",exact:true}).click();
		const pad = page.getByRole("region",{name:"Article notes"});
		await pad.getByRole("textbox",{name:"Formatted article notes"}).getByText("one two three").waitFor();
		return pad;
	};
	const first = await open(app.page);
	const second = await open(await app.context.newPage());
	const quote = {id:"newquote", exact:"A separate quotation", text:"From a third device", page:3, created:2};
	app.store.set(aliasKey, {version:1, notes:[quote]});
	const formatted = first.getByRole("textbox",{name:"Formatted article notes"});
	await formatted.focus();
	// Select through the editor. WebKit scopes document selections at the shadow host.
	await formatted.press("ControlOrMeta+a");
	await formatted.press("ArrowLeft");
	for (let i = 0; i < 3; i++) await formatted.press("Shift+ArrowRight");
	await first.getByRole("button",{name:"Bold", exact:true}).click();
	await first.getByRole("status").getByText("Saved",{exact:true}).waitFor();
	assert.equal(app.store.get(key).notes[0].text, "**one** two three");
	await second.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
	await second.getByRole("textbox",{name:"Markdown article notes"}).fill("one two four");
	await second.getByRole("status").getByText("Saved",{exact:true}).waitFor();
	assert.equal(app.store.get(key).notes[0].text, "**one** two four");
	assert.deepEqual(app.store.get(aliasKey).notes[0], quote);
	assert.equal(app.store.get(key).notes.length, 1);
	assert.equal(await second.getByRole("textbox",{name:"Markdown article notes"}).inputValue(),
		"**one** two four\n\n> A separate quotation\n\nFrom a third device");
	await second.getByRole("textbox",{name:"Markdown article notes"}).fill("**one** two four\n\n> A separate quotation\n\nChanged from Reader");
	assert(await waitFor(() => app.store.get(aliasKey).notes[0]?.text.includes("Changed from Reader")));
	assert.equal(app.store.get(aliasKey).notes[0].page, 3);
});
