import test from "node:test";
import assert from "node:assert/strict";
import { launchApp, showAllFrontPages, waitFor } from "./harness.mjs";

const FIREFOX = process.env.ENGINE === "firefox";
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const WORDS = "This is a PDF. It opens in its own tab.";
const PDF = { headers: { "content-type": "application/pdf" }, body: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"), html: "" };

const PAPER = { title: "A paper about attention", url: "https://papers.example.org/attention.pdf" };
const HOSTED = { title: "A paper behind a plain address", url: "https://papers.example.org/pdf/1706.03762" };
const GUARDED = { title: "A paper that turns scripts away", url: "https://archive.example.org/2026/3020.pdf" };
const NAMED = { title: "A file page named like a paper", url: "https://code.example.org/blob/main/paper.pdf" };
const REFUSED = { title: "The cost nobody measures, refused", url: "https://refused.example.org/gc" };
const PICTURE = { title: "A picture of the harbor", url: "https://pictures.example.org/harbor.svg" };

const FILE_PAGE = "<!doctype html><html lang=\"en\"><head><title>paper.pdf</title></head><body><main><h1>paper.pdf</h1>" +
	"<p>This page is about a file. It is an ordinary web page with enough words on it to be shown.</p>".repeat(12) + "</main></body></html>";
const PAGES = {
	[PAPER.url]: PDF,
	[HOSTED.url]: PDF,
	[GUARDED.url]: { ...PDF, fetch: { status: 403, headers: { "content-type": "text/html" }, html: "<h1>Are you a person?</h1>" } },
	[NAMED.url]: { html: FILE_PAGE },
	[PICTURE.url]: { headers: { "content-type": "image/svg+xml" }, html: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="teal"/></svg>' },
};

async function start(t, surface = DESKTOP) {
	const app = await launchApp({ ...surface, sharedStore: true, extraStories: [PAPER, HOSTED, GUARDED, NAMED, PICTURE], pages: PAGES,
		settings: { sources: { hn: true }, frontPageMode: "sources", updateCheck: false } });
	const { page } = app;
	const loads = [];

	t.after(() => app.browser.close());
	page.setDefaultTimeout(6000);
	app.context.on("request", (request) => loads.push(request.url()));
	await page.goto("https://backchnnl.app/");
	await showAllFrontPages(page);

	return {
		...app,
		loads: (url) => loads.filter((each) => each === url).length,
		asked: (url) => app.requests.filter((each) => each.url === url).map((each) => each.headers?.Range || "everything"),
		note: page.locator(".app-card-note"),
		async open(story) {
			const link = page.locator("#app-list-body .browse-title-link").filter({ hasText: new RegExp("^" + story.title + "$") }).first();

			await (surface.hasTouch ? link.tap() : link.click());
			if (surface.hasTouch) await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
		},
		async mode(name, timeout = 8000) {
			assert(await waitFor(() => page.locator(`#app-article-body[data-mode="${name}"]`).count(), timeout),
				`expected ${name}, got ${await page.locator("#app-article-body").getAttribute("data-mode")}`);
		},
	};
}

for (const story of [PAPER, HOSTED]) test(`a PDF story says so at once and opens in its own tab: ${story.url}`, { timeout: 30000, skip: FIREFOX }, async (t) => {
	const app = await start(t);

	await app.open(story);
	await app.mode("card", 2500);
	assert.equal(await app.note.textContent(), WORDS);
	assert.deepEqual(await app.page.locator(".app-card-actions button").allTextContents(), ["Open in a new tab with Sidebar"]);
	assert.equal(app.loads(story.url), 0, "the pane never loads a file it cannot show");
	assert.deepEqual([...new Set(app.asked(story.url))], ["bytes=0-1023"], "its beginning is enough to know");
	assert.deepEqual(app.errors, []);
});

test("a PDF whose site turns scripts away gets the same card", { timeout: 30000, skip: FIREFOX }, async (t) => {
	const app = await start(t);

	await app.open(GUARDED);
	await app.mode("card", 2500);
	assert.equal(await app.note.textContent(), WORDS);
	assert.deepEqual(app.errors, []);
});

test("Firefox still shows a PDF story in place", { timeout: 30000, skip: !FIREFOX }, async (t) => {
	const app = await start(t);

	await app.open(PAPER);
	await app.mode("frame", 12000);
	assert.equal(app.loads(PAPER.url), 1);
	assert.equal(await app.note.count(), 0);
});

test("a web page whose address ends in .pdf opens as that page", { timeout: 30000 }, async (t) => {
	const app = await start(t);

	await app.open(NAMED);
	await app.mode("frame-agent");
	assert.equal(app.loads(NAMED.url), 1);
	assert.equal(await app.note.count(), 0);
	assert.deepEqual(app.errors, []);
});

test("the list never fetches a whole PDF to look for a picture", { timeout: 30000 }, async (t) => {
	const app = await start(t);

	for (const story of [PAPER, NAMED]) {
		const link = app.page.locator("#app-list-body .browse-title-link", { hasText: story.title }).first();

		assert(await waitFor(async () => {
			await link.evaluate((node) => node.scrollIntoView({ block: "center" }));
			return app.asked(story.url).length > 0;
		}), "the row looks for its picture: " + story.url);
	}
	assert(await waitFor(() => app.asked(NAMED.url).includes("everything")), "a web page is read in full");
	assert.deepEqual(app.asked(PAPER.url), ["bytes=0-1023"]);
	assert.deepEqual(app.errors, []);
});

for (const [name, story, selector] of [
	["PDF", PAPER, ".app-article-note"],
	["picture", PICTURE, ".app-article-image img"],
]) test(`on a phone a ${name} story stands above the open discussion`, { timeout: 30000, skip: FIREFOX && story === PAPER }, async (t) => {
	const app = await start(t, PHONE);
	const { page } = app;

	await app.open(story);
	await app.mode(story === PAPER ? "card" : "image");
	await page.locator("#app-bar-discussion").tap();
	await page.locator('#app[data-stage="discussion"]:not([data-moving])').waitFor();

	const read = () => page.evaluate((shown) => {
		const root = document.querySelector("[data-hnewhere-app]").shadowRoot;
		const parts = shown === ".app-article-note" ? [...root.querySelectorAll(shown + " > *")] : [root.querySelector(shown)];
		const boxes = parts.map((node) => node.getBoundingClientRect());

		return { top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)), sheet: root.querySelector("#panel").getBoundingClientRect().top };
	}, selector);

	assert(await waitFor(async () => { const at = await read(); return at.sheet < 600 && at.top >= 0 && at.bottom <= at.sheet; }), JSON.stringify(await read()));
	const { top, bottom, sheet } = await read();
	assert(Math.abs(top - (sheet - bottom)) < 60, `centered in the room above the sheet: ${JSON.stringify({ top, bottom, sheet })}`);
	assert.deepEqual(app.errors, []);
});

test("Style offers no font size where there is no text to size", { timeout: 40000, skip: FIREFOX }, async (t) => {
	const app = await start(t);
	const size = app.page.locator("#app-zoom-level");

	await app.open(REFUSED);
	await app.mode("reader");
	await app.page.locator("#app-view-toggle").click();
	await size.waitFor();
	await app.page.keyboard.press("Escape");
	await app.open(PAPER);
	await app.mode("card");
	await app.page.locator("#app-view-toggle").click();
	await app.page.locator("#app-view-menu").waitFor();
	assert.equal(await size.isVisible(), false);
	assert.equal(await app.page.locator("#app-view-reader").isVisible(), false);
	assert.deepEqual(app.errors, []);
});

test("Enhanced PDF support sits with the websites setting it needs", { timeout: 30000, skip: FIREFOX }, async (t) => {
	const app = await start(t);
	const { page } = app;
	const pdf = page.getByRole("checkbox", { name: "Enhanced PDF support", exact: true });
	const stored = () => app.store.get("HNewhere:settings");

	await page.locator("#settings-toggle").click();
	await page.locator('[data-settings-section="general"]').click();
	await page.getByRole("checkbox", { name: /^Annotations in Reader/ }).waitFor();
	assert.equal(await pdf.isVisible(), false, "it does nothing for the Reader");
	await page.locator('[data-settings-section="sidebar"]').click();
	await page.getByRole("checkbox", { name: "Annotations on websites", exact: true }).check();
	await pdf.check();
	assert(await waitFor(() => stored()?.pdfReader === true && stored()?.safariAnnotations === true), JSON.stringify(stored()));
	assert.deepEqual(app.errors, []);
});
