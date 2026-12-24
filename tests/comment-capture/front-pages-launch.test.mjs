import test from "node:test";
import assert from "node:assert/strict";
import { launchApp, openFrontPages, STORIES, waitFor } from "./harness.mjs";

const settings = { autoOpenSidebar: true, updateCheck: false, sourceRefreshMinutes: 0 };
const mac = "https://github.com/Triglavis/Backchannel/releases/download/macos-v1.0.0/Backchannel-1.0.0-macOS-0000000000000000.zip";
const ios = "https://apps.apple.com/app/id123456789";

for (const bundled of [false, true]) test(bundled ? "Safari Sidebar links to the installed app" : "Sidebar opens Front Pages in Reader without replacing the article", async t => {
	const app = await launchApp({ settings, sharedStore: true, topHosts: [new URL(STORIES[0].url).hostname],
		handler: bundled ? "Backchannel Safari" : "Userscripts" });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(6000);
	await page.goto(STORIES[0].url);
	const first = page.locator("#comments-content .comment[data-comment-id]").first();
	await first.waitFor();
	const id = await first.getAttribute("data-comment-id");
	assert.equal(await page.locator("#browse-tab-all, #browse-tab-interests, #browse-view #app-list-view").count(), 0);
	const site = new URL(STORIES[0].url).hostname;
	const link = page.getByRole("menuitem", { name: "More from " + site });
	const base = bundled ? "backchannel://front-pages" : "https://backchnnl.app/?view=front-pages";
	await page.locator("#sidebar-more").click();
	assert.equal(await link.getAttribute("href"), base + "#site=" + site);
	if (bundled) {
		await page.locator("#sidebar-library").click();
		await page.locator("#sidebar-more").click();
		assert.equal(await page.getByRole("menuitem", { name: "Open Front Pages" }).getAttribute("href"), "backchannel://front-pages");
		await page.locator("#sidebar-library").click();
		await page.locator("#sidebar-more").click();
		await link.waitFor();
		const clicked = await link.evaluate(node => {
			history.replaceState(null, "", "?id=42&term=a%2Bb#section");
			node.addEventListener("click", event => event.preventDefault(), { once: true });
			node.click();
			return node.href;
		});
		assert.equal(clicked, base + "#site=" + site);
	} else {
		const reader = await openFrontPages(page);
		assert.equal(await reader.evaluate(() => document.referrer), "");
		assert.equal(await reader.evaluate(() => window.opener === null), true);
		assert.equal(page.url(), STORIES[0].url);
	}
	assert.equal(await first.getAttribute("data-comment-id"), id);
	assert.deepEqual(app.errors, []);
});

test("Front Pages opens the enabled Reddit Timeline without needing the page to be indexed", async t => {
	const app = await launchApp({ settings: { ...settings, sources: { hn: true, reddit: true } } });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto("https://backchnnl.app/?view=front-pages#site=old.reddit.com");
	assert(await waitFor(async () => await page.locator("#app-list-heading-text").textContent() === "Reddit"));
	assert.equal(page.url(), "https://backchnnl.app/?view=front-pages");
	assert.deepEqual(app.errors, []);
});

test("Front Pages prioritizes the publisher and retains the other links and normal feed order", async t => {
	const stories = ["another.org", "www.publisher.org", "other.org"].map((site, i) => ({
		source: "hn", id: 3400 + i, title: "Article number " + i, url: "https://" + site + "/story",
		site, time: Math.floor(Date.now() / 1000) - i, descendants: 5 - i,
	}));
	const app = await launchApp({
		settings: { ...settings, sources: { hn: true, reddit: false }, frontPageMode: "sources" },
		values: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: Date.now(), stories } },
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(6000);
	const titles = () => page.locator("#app-list-body .browse-title-link").allTextContents();
	await page.goto("https://backchnnl.app/?view=front-pages#site=publisher.org");
	assert(await waitFor(async () => (await titles()).length === 3));
	assert.deepEqual(await titles(), [1, 0, 2].map(i => stories[i].title));
	await page.locator('#app-rail [data-app-view="all"]').click();
	assert(await waitFor(async () => (await titles())[0] === stories[0].title));
	await page.goto("https://backchnnl.app/");
	await page.goto("https://backchnnl.app/?view=front-pages#site=reddit.com");
	assert(await waitFor(async () => (await titles()).length === 3));
	assert.deepEqual(await titles(), stories.map(story => story.title));
	assert.deepEqual(app.errors, []);
});

for (const [platform, touch, download, label, bundled = false] of [
	["MacIntel", 0, mac, "Download"], ["iPhone", 5, ios, "App Store"], ["MacIntel", 5, ios, "App Store"],
	["MacIntel", 0, mac, null, true], ["MacIntel", 0, null, null], ["Linux x86_64", 0, mac, null], ["MacIntel", 0, "https://example.org/fake", null],
]) test("Reader download offer " + [platform, touch, bundled ? "bundled" : !download ? "unpublished" : label || "invalid"].join(" "), async t => {
	const app = await launchApp({ settings, handler: bundled ? "Backchannel Safari" : "Userscripts" });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(6500);
	await page.addInitScript(({ platform, touch }) => {
		Object.defineProperties(navigator, { platform: { value: platform }, maxTouchPoints: { value: touch } });
	}, { platform, touch });
	let lookups = 0;
	await page.route("**/app-downloads.json?*", route => {
		lookups++;
		assert.equal(new URL(route.request().url()).searchParams.get("platform"), touch ? "iOS" : "macOS");
		return route.fulfill({ json: { download } });
	});
	await page.goto("https://backchnnl.app/");
	await page.locator("#app-list-body").waitFor();
	const offer = page.locator("#toast.is-showing .toast-dismiss");
	if (label) {
		await offer.waitFor();
		assert.equal(await page.locator("#toast .toast-trailer button").textContent(), label);
		if (platform === "iPhone") {
			await page.evaluate(() => { window.open = url => { window.downloadURL = url; }; });
			await page.locator("#toast .toast-trailer button").click();
			assert.equal(await page.evaluate(() => window.downloadURL), download);
		} else await offer.click();
		await offer.waitFor({ state: "hidden" });
		await page.reload();
	}
	await page.waitForTimeout(3500);
	assert.equal(await offer.count(), 0);
	assert.equal(lookups, bundled || platform.startsWith("Linux") ? 0 : 1);
	assert.deepEqual(app.errors, []);
});
