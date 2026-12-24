// The enhanced PDF viewer, with the real pdf.js on PDFs made in memory. The page is a stand-in: no test
// browser shows PDFs to scripts, so it says it is a PDF and has the shape Safari ("embed") or Chrome ("body", or "embed" in older ones) gives it.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMMENT_TEXT, launchApp, sidebarComposer, waitFor } from "./harness.mjs";
import { FAX_IMAGE, FORMULA_FONT, HEBREW_FONT, JAPANESE_FONT, LOCKED, makePDF } from "./pdf-files.mjs";

const ENGINE = process.env.ENGINE || "chromium";
const LIBRARY = fileURLToPath(new URL("../node_modules/pdfjs-dist/", import.meta.url));
const CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/";
const ADDRESS = "https://papers.example.org/paper.pdf";
const DESKTOP = { viewport: { width: 1280, height: 860 } };
const PHONE = { viewport: { width: 402, height: 714 }, hasTouch: true };
const OPTIONS = { timeout: 45000, skip: ENGINE === "firefox" && "Firefox keeps scripts out of its PDF viewer" };
const IN_SAFARI = { ...OPTIONS, skip: ENGINE !== "webkit" && "only Safari shows PDFs this way" };
const IN_CHROME = { ...OPTIONS, skip: ENGINE !== "chromium" && "only Chrome shows PDFs this way" };
const COMMAND = process.platform === "darwin" ? "Meta" : "Control";
const SCRIPT = readFileSync(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
// Slow machines get their time, except in the tests about a viewer that comes too late.
const PATIENT = SCRIPT.replace("const PDF_LATE_MS = 2500;", "const PDF_LATE_MS = 30000;");
const HOST = "[data-hnewhere-pdf-reader]";
const NOTICE = "[data-hnewhere-pdf-failed]";

const paper = (count, words = (page) => [`Page ${page} of the paper`, `marker${page} stands on this page`]) =>
	Array.from({ length: count }, (_, at) => ({ lines: words(at + 1) }));

async function open(t, file, { surface = DESKTOP, shape = ENGINE === "webkit" ? "embed" : "body", type = "application/pdf", hash = "", height = 0, missing = [], hold = 0, refuseCached = false, rules = "", settings = {}, story = false, before = null, referer, punctual = false, headers = {}, managerDownloads = true, managerAdds = {}, added = {}, slow = {}, ...more } = {}) {
	assert.notEqual(PATIENT, SCRIPT, "the limit for a late viewer has another name");
	const asked = [], downloads = [];
	const library = (url) => {
		const name = url.slice(CDN.length);

		asked.push(name);
		return missing.includes(name) || !existsSync(LIBRARY + name) ? null : readFileSync(LIBRARY + name);
	};
	const app = await launchApp({
		...surface,
		source: punctual ? SCRIPT : PATIENT,
		topHosts: ["papers.example.org"],
		contentPages: rules ? [ADDRESS] : [],
		sharedStore: true,
		extraStories: story ? [{ title: "A paper worth reading", url: ADDRESS }] : [],
		pages: new Proxy({}, {
			get: (_, url) => {
				const file = managerDownloads && String(url).startsWith(CDN) ? library(String(url)) : null;
				const body = file && Buffer.concat([file, Buffer.from(managerAdds[String(url).slice(CDN.length)] || "")]);

				return body ? { headers: { "content-type": "application/octet-stream" }, body, html: /\.mjs$/.test(url) ? body.toString() : "" } : undefined;
			},
		}),
		settings: { sources: { hn: true }, annotations: true, safariAnnotations: true, pdfReader: true, updateCheck: false, sidebarMode: "closed", ...settings },
		...more,
	});
	const { page, context } = app;

	t.after(() => app.browser.close());
	page.setDefaultTimeout(8000);
	await context.route(CDN + "**", async (route) => {
		const file = library(route.request().url()), name = route.request().url().slice(CDN.length);
		const body = file && Buffer.concat([Buffer.from(added[name] || ""), file]);

		downloads.push({ name, referer: route.request().headers().referer || "" });
		await new Promise((resolve) => setTimeout(resolve, slow[name] || 0));
		await route.fulfill({ status: body ? 200 : 404, headers: { "access-control-allow-origin": "*", "content-type": /\.mjs$/.test(route.request().url()) ? "text/javascript" : "application/octet-stream" }, body: body || "" }).catch(() => {});
	});
	// The harness turns away every address it does not know, and WebKit asks it about blob: ones too.
	await context.route(/^blob:/, (route) => route.continue());
	await context.route("https://papers.example.org/**", async (route) => {
		if (route.request().isNavigationRequest()) {
			await route.fulfill({ status: 200, headers: { "content-type": "text/html", ...headers, ...(rules && { "content-security-policy": rules }) }, body: shape === "embed"
				? `<html><head></head><body style="margin:0"><embed type="application/pdf" style="display:block;width:100%;height:${height ? height + "px" : "100vh"}"></body></html>`
				: shape === "body" ? '<html><head></head><body style="margin:0;height:100vh;overflow:hidden;background:rgb(40,40,40)"></body></html>' : shape });
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, hold));
		await route.fulfill({ status: 200, headers: { "content-type": "application/pdf" }, body: file });
	});
	await context.addInitScript(({ type, refuseCached, touch, safari }) => {
		if (location.hostname !== "papers.example.org") return;
		// Safari has these events, WebKit on Linux does not.
		if (safari) window.GestureEvent ??= class extends UIEvent {};
		if (touch) Object.defineProperty(Navigator.prototype, "maxTouchPoints", { configurable: true, get: () => 5 });
		const fetch = window.fetch;

		Object.defineProperty(Document.prototype, "contentType", { configurable: true, get: () => type });
		window.prints = 0;
		window.print = () => { window.prints += 1; };
		window.fileReads = [];
		window.fetch = function (address, options = {}) {
			if (String(address).split("#")[0] !== location.href.split("#")[0]) return fetch.apply(this, arguments);
			window.fileReads.push(options.cache || "default");
			return refuseCached && options.cache === "only-if-cached" ? Promise.reject(new TypeError("Failed to fetch")) : fetch.apply(this, arguments);
		};
		window.firstLook = null;
		const watch = () => {
			const host = document.querySelector("[data-hnewhere-pdf-reader]");

			if (host && getComputedStyle(host).visibility === "visible") {
				const canvas = host.querySelector(".page canvas");
				const dots = canvas?.width ? canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data : [];
				let ink = 0;

				for (let at = 0; at < dots.length; at += 4) if (dots[at + 3] > 200 && dots[at] < 100) ink += 1;
				window.firstLook = { ink };
				return;
			}
			requestAnimationFrame(watch);
		};
		requestAnimationFrame(watch);
	}, { type, refuseCached, touch: surface.hasTouch, safari: ENGINE === "webkit" });
	if (before) await before(page);
	await page.goto(ADDRESS + hash, { referer });

	const kit = {
		...app, asked, downloads,
		opened: async (timeout = 15000) => assert(await waitFor(() => page.evaluate((host) => {
			const reader = document.querySelector(host);

			return Boolean(window.firstLook && reader && getComputedStyle(reader).visibility === "visible" && reader.querySelector(".page canvas") && reader.querySelector(".textLayer span"));
		}, HOST), timeout), "the enhanced viewer did not open: " + JSON.stringify({ asked, errors: app.errors, notice: await page.locator(NOTICE).allTextContents() })),
		native: () => page.evaluate(() => {
			const viewer = document.querySelector("body > embed, body > iframe") || document.body, style = getComputedStyle(viewer);

			return style.display !== "none" && style.visibility === "visible";
		}),
		async left(refused = null) {
			assert(await waitFor(() => asked.some((name) => /worker/.test(name))), "pdf.js was never asked for");
			await page.waitForTimeout(1500);
			assert.deepEqual({ viewers: await page.locator(HOST).count(), notices: await page.locator(NOTICE).count(), native: await kit.native() }, { viewers: 0, notices: 0, native: true });
			assert.deepEqual(await page.evaluate(() => [...document.documentElement.children, ...document.body.children].filter((node) => node !== document.body && !node.matches("embed, button, [data-hnewhere-sidebar]") && node.getClientRects().length).map((node) => node.outerHTML.slice(0, 200))), [], "a message over the PDF");
			assert.deepEqual(app.errors.filter((error) => !(refused && String(error).includes(refused))), []);
		},
		// Where a page is, and where its ink and its text are, in window pixels.
		look: (number) => page.evaluate((number) => {
			const sheet = document.querySelector(`.page[data-page-number="${number}"]`), box = sheet.getBoundingClientRect(), canvas = sheet.querySelector("canvas");
			const found = { left: box.left, top: box.top, width: box.width, height: box.height, density: canvas ? canvas.width / canvas.getBoundingClientRect().width : 0, ink: null, text: null };

			if (canvas?.width) {
				const { width, height } = canvas, dots = canvas.getContext("2d").getImageData(0, 0, width, height).data, at = canvas.getBoundingClientRect();
				let left = width, top = height, right = -1, bottom = -1;

				for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (dots[(y * width + x) * 4] < 120 && dots[(y * width + x) * 4 + 3] > 200) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
				if (right >= 0) found.ink = { left: at.left + left * at.width / width, right: at.left + right * at.width / width, top: at.top + top * at.height / height, bottom: at.top + bottom * at.height / height };
			}
			const boxes = [...sheet.querySelectorAll(".textLayer span")].filter((span) => span.textContent.trim()).map((span) => span.getBoundingClientRect());

			if (boxes.length) found.text = { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
			return found;
		}, number),
		word: async (text) => {
			let box = null;

			await waitFor(async () => box = await page.evaluate((text) => {
				const walker = document.createTreeWalker(document.querySelector("[data-hnewhere-pdf-reader] .pdfViewer"), NodeFilter.SHOW_TEXT);

				while (walker.nextNode()) {
					const at = walker.currentNode.nodeValue.indexOf(text);

					if (at < 0) continue;
					const range = document.createRange();

					range.setStart(walker.currentNode, at);
					range.setEnd(walker.currentNode, at + text.length);
					walker.currentNode.parentElement.getBoundingClientRect();
					const { left, top, width, height } = range.getBoundingClientRect();

					return { left, top, width, height };
				}
				return null;
			}, text));
			return box;
		},
		place: () => page.evaluate(() => {
			const host = document.querySelector("[data-hnewhere-pdf-reader]");

			return { top: Math.round(host.scrollTop || scrollY), left: Math.round(host.scrollLeft || scrollX) };
		}),
		scrollTo: (top) => page.evaluate((top) => {
			const host = document.querySelector("[data-hnewhere-pdf-reader]");

			if (host.scrollHeight > host.clientHeight + 2 && getComputedStyle(host).overflowY !== "visible") host.scrollTop = top;
			else scrollTo(0, top);
			return new Promise((told) => requestAnimationFrame(() => requestAnimationFrame(told)));
		}, top),
		restAt: async (top) => {
			const isStill = async () => {
				await kit.scrollTo(top);
				await page.waitForTimeout(250);
				return (await kit.place()).top === top;
			};

			assert(await waitFor(isStill, 8000), "the PDF does not come to rest");
			return top;
		},
		pictures: () => page.evaluate(() => [...document.querySelectorAll(".page")].filter((sheet) => [...sheet.querySelectorAll("canvas")].some((canvas) => canvas.width)).map((sheet) => Number(sheet.dataset.pageNumber))),
	};

	return kit;
}

const near = (actual, expected, within, what) => assert(Math.abs(actual - expected) <= within, `${what}: ${actual} instead of ${expected}`);

// -------------------------
// Opening
// -------------------------

for (const [name, shape, options] of [["Safari", "embed", IN_SAFARI], ["Chrome", "body", IN_CHROME], ["older Chrome", "embed", IN_CHROME]]) test(`a PDF opens in the enhanced viewer with its first page already drawn: ${name}`, options, async (t) => {
	const app = await open(t, makePDF([{ lines: ["Signed below"], fields: [{ type: "Sig", name: "sign", rect: [72, 200, 300, 260] }] }, ...paper(2)]), { shape });

	await app.opened();
	assert((await app.page.evaluate(() => window.firstLook.ink)) > 50, "the viewer appeared before it had anything to show");
	assert.equal(await app.native(), false, "the browser's own viewer is still in play");
	assert(await waitFor(() => app.page.evaluate(() => [...document.body.querySelectorAll("button")].some((button) => getComputedStyle(button).visibility === "visible" && button.getBoundingClientRect().width > 20))), "the Backchannel button went away with the browser's viewer");
	assert.deepEqual(await app.page.evaluate(() => window.fileReads), ["only-if-cached"], "the browser already has the file");
	assert.equal(await app.page.locator(NOTICE).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a file the browser did not keep is asked for once more", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(1)), { refuseCached: true });

	await app.opened();
	assert.equal(await app.page.evaluate(() => window.fileReads.length), 2);
});

test("a file the browser did not keep, opened from its own site, may be the answer to a form and is not asked for again", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(1)), { refuseCached: true, referer: "https://www.example.org/reports" });

	await app.left();
	assert.deepEqual(await app.page.evaluate(() => window.fileReads), ["only-if-cached"]);
});

test("a very large file is not loaded a second time", OPTIONS, async (t) => {
	const app = await open(t, Buffer.concat([makePDF(paper(1)), Buffer.alloc(33 * 1024 * 1024, 32)]), { refuseCached: true });

	await app.left();
});

test("the page does not wait for a slow PDF", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { hold: 3000 });
	const button = () => app.page.evaluate(() => [...document.body.querySelectorAll("button")].some((each) => each.getBoundingClientRect().width > 20));

	assert(await waitFor(button, 2000), "no Backchannel button while the PDF loads");
	assert.equal(await app.native(), true, "the browser's viewer has to stay until ours is ready");
	await app.opened();
});

for (const [where, options, surface, search] of [["on a phone", IN_SAFARI, PHONE, false], ["during a search", OPTIONS, DESKTOP, true]]) test(`the Sidebar is as light or dark over the enhanced viewer as over the browser's own: ${where}`, options, async (t) => {
	const app = await open(t, makePDF(paper(2)), { surface, hold: 2500 });
	const button = app.page.locator("body > button[id^=hn]").first();
	const isDark = () => app.page.evaluate(() => Boolean(document.querySelector(".hnewhere-dark")));

	await button.click();
	assert(await waitFor(() => app.page.locator("[data-hnewhere-sidebar]").count()));
	const before = await isDark();

	assert.equal(await app.page.locator(HOST).count(), 0, "this has to be seen over the browser's viewer first");
	await app.opened();
	if (search) await app.page.keyboard.press(`${COMMAND}+f`);
	for (const colorScheme of ["dark", "light"]) {
		await app.page.emulateMedia({ colorScheme });
		await app.page.waitForTimeout(200);
	}
	assert.equal(await isDark(), before);
});

const MANY_WORDS = Array.from({ length: 1000 }, (_, at) => `BT /F1 6 Tf ${20 + (at % 20) * 29} ${20 + Math.floor(at / 20) * 15} Td (x${at}) Tj ET`).join("\n");
const TOO_MUCH_TEXT = makePDF(Array.from({ length: 110 }, () => ({ draw: MANY_WORDS })));
const ASIAN = makePDF([{ fonts: { J1: JAPANESE_FONT }, draw: "BT /J1 40 Tf 72 600 Td <93fa967b8cea> Tj ET" }]);
const GRADUAL = { first: "9 0 obj\n<< /Linearized 1 /L 5000 >>\nendobj\n" };

test("a PDF one has been reading for a while stays where it is", OPTIONS, async (t) => {
	for (const refuseCached of [false, true]) {
		const app = await open(t, makePDF(paper(3), GRADUAL), { hold: 3500, refuseCached, punctual: true });

		assert(await waitFor(() => app.asked.some((name) => /worker/.test(name))));
		await app.page.waitForTimeout(5200);
		assert.deepEqual([await app.page.locator(HOST).count(), await app.native()], [0, true]);
	}
});

test("on a phone the enhanced viewer may come late", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF(paper(3), GRADUAL), { hold: 3500, surface: PHONE, punctual: true });

	await app.opened();
});

for (const [where, options, more] of [
	["a desktop", OPTIONS, { punctual: true }],
	["a phone", IN_SAFARI, { surface: PHONE, source: SCRIPT.replace("const PDF_LONGEST_OPENING_MS = 20000;", "const PDF_LONGEST_OPENING_MS = 2500;") }],
]) test(`a PDF that is not ready in time is let go right then, not once it is: ${where}`, options, async (t) => {
	const app = await open(t, ASIAN, { managerDownloads: false, slow: { "cmaps/90ms-RKSJ-H.bcmap": 9000 }, ...more });
	const worked = () => app.page.evaluate(() => Boolean(document.querySelector("html > iframe[hidden]")));

	assert(await waitFor(worked), "pdf.js never began");
	assert(await waitFor(async () => !(await worked()), 5500), "it is still at work");
	assert(app.asked.includes("cmaps/90ms-RKSJ-H.bcmap"));
	await app.left();
});

test("a PDF opened in a tab behind is shown as soon as one comes to it, however late", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3), GRADUAL), { punctual: true, before: (page) => page.addInitScript(() => {
		let behind = true;

		Object.defineProperty(document, "hidden", { configurable: true, get: () => behind });
		window.comeToFront = () => { behind = false; document.dispatchEvent(new Event("visibilitychange")); };
	}) });

	await app.page.waitForTimeout(3500);
	assert.deepEqual([await app.pictures(), await app.native()], [[], true], "it worked behind one's back");
	await app.page.evaluate(() => window.comeToFront());
	await app.opened();
});

test("after an Undo the enhanced viewer comes back where one was reading, however long the PDF has been open", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(9), GRADUAL), { story: true, punctual: true, hash: "#page=2" });
	const { page } = app;

	await app.opened();
	await app.scrollTo(4321);
	await page.waitForTimeout(2600);
	await page.locator("body > button").first().click();
	await page.locator("#sidebar-more").click();
	await page.getByRole("menuitem", { name: /^Disable/ }).first().click();
	await page.locator('[data-hide-scope="page"]').click();
	assert(await waitFor(async () => !(await page.locator(HOST).count())), "the enhanced viewer stayed");
	await page.getByRole("button", { name: "undo", exact: true }).click();
	assert(await waitFor(() => page.locator(HOST + " .page canvas").count(), 6000), "the enhanced viewer did not come back");
	assert.equal(await app.native(), false);
	near((await app.place()).top, 4321, 1, "where one was reading");
	await page.evaluate(() => { location.hash = "#page=3"; });
	assert(await waitFor(async () => Math.abs((await app.look(3)).top - 12) < 3), "a new page in the address leads nowhere: " + JSON.stringify(await app.look(3)));
});

test("a site that forbids scripts keeps the browser's viewer, without a word", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { rules: "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'" });

	assert(await waitFor(() => app.page.locator("body > button").count()));
	await app.page.waitForTimeout(3000);
	assert.deepEqual([await app.page.locator(HOST).count(), await app.page.locator(NOTICE).count(), await app.native()], [0, 0, true]);
});

test("a site whose rules stop only page scripts and styles gets the enhanced viewer", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { rules: "script-src 'unsafe-eval'; style-src 'none'; connect-src 'self'" });

	await app.opened();
	near((await app.look(1)).width, 816, 1, "a letter page");
	assert.equal((await app.page.locator(".page .textLayer").first().evaluate((layer) => getComputedStyle(layer.firstChild).color)), "rgba(0, 0, 0, 0)");
});

test("without the manager's help the page downloads pdf.js itself, and does not say for which PDF", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { managerDownloads: false, headers: { "referrer-policy": "unsafe-url" } });

	await app.opened();
	assert.deepEqual(app.downloads.map(({ name, referer }) => [name, referer]).sort(), [["legacy/build/pdf.min.mjs", ""], ["legacy/build/pdf.worker.min.mjs", ""]]);
});

// Safari before 27 and Chrome before 124 cannot loop over a stream, Safari before 17.4 and Chrome before 114 cannot draw text with this pdf.js.
const withoutLoops = (page) => page.addInitScript(() => { for (const name of [Symbol.asyncIterator, "values"]) delete ReadableStream.prototype[name]; });
const withoutTransfer = (page) => page.addInitScript(() => { delete ArrayBuffer.prototype.transferToFixedLength; });

test("the text is there in browsers that cannot loop over a stream", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(60)), { story: true, before: withoutLoops });

	await app.opened();
	assert.match(await app.page.locator(".page .textLayer").first().textContent(), /marker1 stands on this page/);
	assert(await waitFor(async () => (await app.page.locator(".page .textLayer").count()) === 60), "Find would miss pages");
	assert.deepEqual(app.errors, []);
});

test("a PDF with more text than a page can hold stays with such a browser too", OPTIONS, async (t) => {
	const app = await open(t, TOO_MUCH_TEXT, { before: withoutLoops });

	await app.left();
});

test("a browser too old for pdf.js keeps its own viewer", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { before: withoutTransfer });

	assert(await waitFor(() => app.page.locator("body > button").count()));
	await app.page.waitForTimeout(1500);
	assert.deepEqual([await app.page.locator(HOST).count(), await app.page.locator(NOTICE).count(), await app.native(), app.asked], [0, 0, true, []]);
});

for (const name of ["pdf.min.mjs", "pdf.worker.min.mjs"]) test(`a ${name} that is not the published one is never run`, OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { managerDownloads: false, added: { [`legacy/build/${name}`]: "globalThis.changed = true;\n" } });

	await app.left(`/legacy/build/${name}`);
	assert.equal(await app.page.evaluate(() => window.changed), undefined);
});

test("a picture decoder the page downloads itself is only run if it is the published one", OPTIONS, async (t) => {
	const scan = makePDF([{ lines: ["A scanned page"], images: [FAX_IMAGE], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" }]);
	const other = Buffer.concat([readFileSync(LIBRARY + "wasm/jbig2.wasm"), Buffer.from([0, 8, 7, ...Buffer.from("changed")])]);
	const published = await open(t, scan, { managerDownloads: false });

	await published.opened();
	assert(await waitFor(async () => { const { ink, width } = await published.look(1); return ink && ink.right - ink.left > width * 0.6; }), "the published decoder drew nothing");

	const changed = await open(t, scan, { managerDownloads: false, before: (page) => page.context().route(CDN + "wasm/jbig2.wasm", (route) => {
		changed.asked.push("the other decoder");
		return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/wasm" }, body: other });
	}) });

	await changed.left("/wasm/jbig2.wasm");
	assert(changed.asked.includes("the other decoder"), JSON.stringify(changed.asked));
});

// A plain http page has no crypto.subtle.
const onHTTP = (page) => page.addInitScript(() => { delete Crypto.prototype.subtle; });
const CODE = { pdfjsCore: "legacy/build/pdf.min.mjs", pdfjsWorker: "legacy/build/pdf.worker.min.mjs" };
const CHANGE = "\n;globalThis.changed = true;\n";
const CHANGED_DECODER = Buffer.from([0, 8, 7, ...Buffer.from("changed")]);
const ranChanged = async (app) => {
	const inPage = await app.page.evaluate(() => window.changed);
	const inWorkers = await Promise.all(app.page.workers().map((worker) => worker.evaluate(() => globalThis.changed).catch(() => undefined)));

	return [inPage, ...inWorkers].some(Boolean);
};

for (const [place, before] of [["https", null], ["http", onHTTP]]) {
	for (const [resource, name] of Object.entries(CODE)) {
		test(`on ${place}, a changed ${name} from the manager is never run, and the published one opens the PDF`, OPTIONS, async (t) => {
			const app = await open(t, makePDF(paper(2)), { managerAdds: { [name]: CHANGE }, before });

			await app.opened();
			assert.equal(await ranChanged(app), false);
			assert.deepEqual(app.downloads.map((each) => each.name), [name], "the page asks for the published one itself, and only for that");
		});

		test(`on ${place}, a changed ${name} the manager has kept is never run, and the published one opens the PDF`, OPTIONS, async (t) => {
			const app = await open(t, makePDF(paper(2)), { resources: { [resource]: readFileSync(LIBRARY + name, "utf8") + CHANGE }, before });

			await app.opened();
			assert.equal(await ranChanged(app), false);
			assert.deepEqual([[...new Set(app.asked)].sort(), app.downloads], [Object.values(CODE).sort(), []], "the manager is asked for both, the page downloads neither");
		});
	}

	test(`on ${place}, the copies the manager has kept open the PDF without a download`, OPTIONS, async (t) => {
		const resources = Object.fromEntries(Object.entries(CODE).map(([resource, name]) => [resource, readFileSync(LIBRARY + name, "utf8")]));
		const app = await open(t, makePDF(paper(2)), { resources, before });

		await app.opened();
		assert.deepEqual([app.asked, app.downloads], [[], []]);
	});

	test(`on ${place}, a changed picture decoder from the manager is never run`, OPTIONS, async (t) => {
		const scan = makePDF([{ lines: ["A scanned page"], images: [FAX_IMAGE], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" }]);
		const app = await open(t, scan, { managerAdds: { "wasm/jbig2.wasm": CHANGED_DECODER }, before });

		await app.opened();
		assert(await waitFor(async () => { const { ink, width } = await app.look(1); return ink && ink.right - ink.left > width * 0.6; }), "the scan was not drawn");
		assert.deepEqual(app.downloads.map((each) => each.name), ["wasm/jbig2.wasm"], "the page asks for the published one itself");
	});
}

test("every program file this pdf.js can ask for has its published checksum", () => {
	const worker = readFileSync(LIBRARY + "legacy/build/pdf.worker.mjs", "utf8");
	const files = [...Object.values(CODE), ...[...worker.matchAll(/_filename = "([^"]+\.wasm)"/g)].map((found) => "wasm/" + found[1])];
	const sums = Object.fromEntries([...SCRIPT.matchAll(/"((?:legacy|wasm)\/[^"]+)": "(sha384-[^"]+)"/g)].map((found) => [found[1], found[2]]));

	assert(files.length > 2, "pdf.js names its decoders in another way");
	assert.deepEqual(sums, Object.fromEntries(files.map((name) => [name, "sha384-" + createHash("sha384").update(readFileSync(LIBRARY + name)).digest("base64")])));
});

test("changed code from everywhere leaves the PDF to the browser", OPTIONS, async (t) => {
	const name = CODE.pdfjsCore;
	const app = await open(t, makePDF(paper(2)), { managerAdds: { [name]: CHANGE }, added: { [name]: CHANGE } });

	await app.left(`/${name}`);
	assert.equal(await ranChanged(app), false);
});

test("a PDF with more text than a page can hold stays with the browser, so Find sees all of it", OPTIONS, async (t) => {
	const app = await open(t, TOO_MUCH_TEXT);

	await app.left();
});

for (const [name, settings] of [["Enhanced PDF support", { pdfReader: false }], ["Annotations on websites", { safariAnnotations: false }]]) test(`with ${name} off a PDF is left alone`, OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)), { settings });

	assert(await waitFor(() => app.page.locator("body > button").count()));
	await app.page.waitForTimeout(1500);
	assert.deepEqual([await app.page.locator(HOST).count(), await app.native(), await app.page.evaluate(() => window.fileReads), app.asked], [0, true, [], []]);
});

test("a web page whose address ends in .pdf is left alone", OPTIONS, async (t) => {
	const app = await open(t, "", { type: "text/html", shape: "<!doctype html><html><head><title>paper.pdf</title></head><body><main><h1>paper.pdf</h1><p>About a file.</p></main></body></html>" });

	assert(await waitFor(() => app.page.locator("body > button, body button").count()));
	await app.page.waitForTimeout(800);
	assert.deepEqual([await app.page.locator(HOST).count(), await app.page.locator(NOTICE).count(), app.asked], [0, 0, []]);
});

for (const [name, file, more] of [
	["a password", makePDF(paper(1), LOCKED)],
	["a form made with XFA", makePDF(paper(1), { form: "/XFA [(template) (<template/>)]" })],
	["fields to fill in", makePDF([{ lines: ["Your name"], fields: [{ type: "Tx", name: "who", rect: [72, 600, 300, 620] }] }])],
	["damage", Buffer.from("%PDF-1.7\nnothing that could be read\n")],
	["another kind of answer behind the same address", Buffer.from("<!doctype html><title>Sign in</title>")],
	["a picture that needs a missing decoder", makePDF([{ images: [FAX_IMAGE], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" }]), { missing: ["wasm/jbig2.wasm"] }],
]) test(`a PDF with ${name} stays in the browser's viewer, without a word`, OPTIONS, async (t) => {
	const app = await open(t, file, more);

	await app.left(more?.missing[0]);
});

// -------------------------
// What a page looks like
// -------------------------

test("a fax scan is drawn", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ lines: ["A scanned page"], images: [FAX_IMAGE], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" }]));

	await app.opened();
	assert(await waitFor(async () => { const { ink, width } = await app.look(1); return ink && ink.right - ink.left > width * 0.6 && ink.bottom - ink.top > width * 0.6; }), JSON.stringify(await app.look(1)));
	assert(app.asked.includes("wasm/jbig2.wasm"), JSON.stringify(app.asked));
});

test("a PDF that opens with a picture nobody can decode stays with the browser", OPTIONS, async (t) => {
	const broken = { dictionary: "/Width 64 /Height 64 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode", data: Buffer.from("not a picture at all") };
	const app = await open(t, makePDF([{ images: [broken], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" }, ...paper(2)]));

	await app.left();
});

test("a picture on a later page that nobody can decode does not end the reading", OPTIONS, async (t) => {
	const broken = { dictionary: "/Width 64 /Height 64 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode", data: Buffer.from("not a picture at all") };
	const app = await open(t, makePDF(paper(12).map((page, at) => at === 8 ? { ...page, images: [broken], draw: "q 400 0 0 400 100 200 cm /Im0 Do Q" } : page)));

	await app.opened();
	await app.scrollTo(8600);
	assert(await waitFor(async () => (await app.pictures()).includes(9), 5000), "page 9 was not drawn: " + JSON.stringify(await app.pictures()));
	assert.equal(await app.page.locator(HOST).count(), 1, "the viewer closed while one was reading");
	assert((await app.look(9)).ink, "the words of page 9 are missing");
});

test("text in an Asian font the file only names is there", OPTIONS, async (t) => {
	const app = await open(t, ASIAN);

	await app.opened();
	assert.equal(await app.page.locator(".page .textLayer").first().textContent(), "\u65e5\u672c\u8a9e");
	const { ink, width } = await app.look(1);

	assert(ink && ink.right - ink.left > width * 0.12, "the words were not drawn: " + JSON.stringify(ink));
});

test("pages are drawn with every dot the screen has", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { surface: { ...DESKTOP, scale: 2 } });

	await app.opened();
	near((await app.look(1)).density, 2, 0.02, "dots per pixel");
});

test("each page keeps its size, turn and unit, with its text on the words", OPTIONS, async (t) => {
	const lines = ["First words of this page", "and a second line"];
	const app = await open(t, makePDF([{ lines }, { size: [842, 595], lines }, { rotate: 90, lines }, { rotate: 180, lines }, { rotate: 270, lines }, { size: [300, 300], unit: 2, lines: ["Twice the size"], top: 200 }]));

	await app.opened();
	const first = await app.look(1);
	const shapes = [[612, 792], [842, 595], [792, 612], [612, 792], [792, 612], [600, 600]];

	for (const [at, [width, height]] of shapes.entries()) {
		await app.scrollTo((await app.place()).top + (await app.look(at + 1)).top - 40);
		assert(await waitFor(async () => { const { ink, text } = await app.look(at + 1); return ink && text; }), `page ${at + 1} was not drawn`);
		const { width: wide, height: high, ink, text } = await app.look(at + 1);

		near(wide / first.width, width / 612, 0.01, `width of page ${at + 1}`);
		near(high / first.width, height / 612, 0.01, `height of page ${at + 1}`);
		near((ink.left + ink.right) / 2, (text.left + text.right) / 2, 7, `text across page ${at + 1}`);
		near((ink.top + ink.bottom) / 2, (text.top + text.bottom) / 2, 7, `text down page ${at + 1}`);
	}
});

test("a PDF opens at its real size on a desktop and never wider than the window", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2)));

	await app.opened();
	const wide = await app.look(1);

	near(wide.width, 816, 1, "a letter page");
	near(wide.left + wide.width / 2, 640, 8, "its middle");
	await app.page.setViewportSize({ width: 620, height: 700 });
	assert(await waitFor(async () => { const { left, width } = await app.look(1); return left >= 8 && left + width <= 620; }), JSON.stringify(await app.look(1)));
	near((await app.look(1)).width, 620 * 612 / 644, 16, "a letter page in a narrow window");
});

test("on a phone the page itself scrolls, as long as in Safari, without losing one's place", IN_SAFARI, async (t) => {
	const k = 402 / 644;
	const height = Math.round((18 * 2 + 792 * 9 + 16 * 8) * k);
	const app = await open(t, makePDF(paper(9)), { surface: { ...PHONE, scale: 3 }, height, hold: 600,
		before: (page) => page.addInitScript(() => addEventListener("load", () => scrollTo(0, 1900))) });

	await app.opened();
	const found = await app.page.evaluate(() => ({ top: Math.round(scrollY), height: document.scrollingElement.scrollHeight, own: document.querySelector("[data-hnewhere-pdf-reader]").scrollHeight > document.querySelector("[data-hnewhere-pdf-reader]").clientHeight + 2, wide: document.scrollingElement.scrollWidth }));

	assert.deepEqual([found.top, found.own, found.wide], [1900, false, 402]);
	near(found.height, height, 3, "the length of the document");
	near((await app.look(1)).width, 612 * k, 1, "a letter page");
	assert((await app.pictures()).includes(4), JSON.stringify(await app.pictures()));
});

// -------------------------
// Reading
// -------------------------

test("a selection stays where it is when the pointer leaves the text", OPTIONS, async (t) => {
	const numbers = "one two three four five six seven eight nine ten eleven twelve".split(" ");

	COMMENT_TEXT.set(920000, "A comment nobody wants to select.");
	const app = await open(t, makePDF(paper(3, (page) => numbers.map((number) => `begin ${page} ${number} and some more words end`))), { story: true, settings: { sidebarMode: "auto", autoOpenSidebar: true } });
	const { page } = app, { mouse } = page;
	const selected = () => page.evaluate(() => String(getSelection()));
	// What is selected on the last line, and what is left of it once the pointer has gone on to the spot beside it.
	const drag = async (from, to, spot) => {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(...from);
		await mouse.down();
		await mouse.move(...to, { steps: 12 });
		const before = await selected();

		await mouse.move(...spot, { steps: 12 });
		await mouse.up();
		return [before, await selected()];
	};

	await app.opened();
	await page.locator(".comment[data-comment-id]").first().waitFor();
	const at = async (text) => { const { left, top, height } = await app.word(text); return [left + 90, top + height / 2]; };
	const sidebar = (await page.locator(".comment[data-comment-id]").first().boundingBox()).x + 60;
	const three = await at("begin 1 three"), six = await at("begin 1 six");

	for (const [place, x] of [["on the gray", 100], ["over the Sidebar", sidebar]]) for (const [way, from, to] of [["down", three, six], ["up", six, three]]) {
		const [before, after] = await drag(from, to, [x, to[1]]), kept = way === "down" ? [before.slice(0, 40), after.slice(0, 40)] : [before.slice(-40), after.slice(-40)];

		assert(before.length > 80, `nothing was selected: ${before}`);
		assert.equal(kept[1], kept[0], `${way}, then ${place}: "${after}" instead of "${before}"`);
		assert(Math.abs(after.split("\n").length - before.split("\n").length) <= 1, `${way}, then ${place}: "${after}" instead of "${before}"`);
	}
	await app.scrollTo(400);
	const [, across] = await drag(await at("begin 1 eleven"), await at("begin 2 two"), [100, (await at("begin 2 two"))[1]]);

	assert.match(across, /^\S* ?[^\n]*end\s+begin 1 twelve[^\n]*end\s+begin 2 one[^\n]*end/, "over to the next page");
	assert.equal(await page.evaluate(() => [...document.body.children].some((node) => node.inert)), false, "the Sidebar is dead");
	assert.deepEqual(app.errors, []);
});

test("a selection may begin and end beside the text, as on any page", OPTIONS, async (t) => {
	const left = ["alpha one two three four five", "bravo one two three four five", "charlie one two", "", "delta one two three four five", "echo one two three four five"];
	const right = ["foxtrot one two three", "golf one two three", "hotel one two three"];
	const upright = "upright stamp in the margin";
	const app = await open(t, makePDF([{ size: [612, 420], lines: left, draw: [...right.map((line, at) => `BT /F1 14 Tf 330 ${348 - at * 24} Td (${line}) Tj ET`), `BT /F1 14 Tf 0 1 -1 0 36 160 Tm (${upright}) Tj ET`].join("\n") }, { lines: ["india one two three"] }]));
	const { mouse, keyboard } = app.page;
	const selected = () => app.page.evaluate(() => String(getSelection()).trim().split(/\s*\n\s*/).join(" / "));
	const clear = () => app.page.evaluate(() => getSelection().removeAllRanges());

	await app.opened();
	const spot = {};
	const sheet = await app.page.evaluate(() => document.querySelector(".page").getBoundingClientRect().toJSON());

	for (const line of [...left, ...right].filter(Boolean)) {
		const { left, top, width, height } = await app.word(line);

		spot[line.split(" ")[0]] = { left, right: left + width, y: top + height / 2 };
	}
	const { alpha, bravo, charlie, delta, echo, foxtrot, hotel } = spot, stamp = await app.word(upright);
	const beside = [
		["from the left margin to behind a short last line", [alpha.left - 40, alpha.y], [charlie.right + 60, charlie.y], left.slice(0, 3)],
		["from just before the first letter", [alpha.left - 5, alpha.y], [bravo.right + 5, bravo.y], left.slice(0, 2)],
		["from the gray to the gray", [sheet.left / 2, delta.y], [sheet.right + 40, echo.y], left.slice(4)],
		["from behind a line", [alpha.right + 8, alpha.y], [bravo.right + 8, bravo.y], left.slice(1, 2)],
		["up, from behind a short last line into the margin", [charlie.right + 60, charlie.y], [bravo.left - 40, bravo.y], left.slice(1, 3)],
		["down the margin", [alpha.left - 40, alpha.y], [charlie.left - 40, charlie.y], left.slice(0, 2)],
		["from the gap above a paragraph to below it", [delta.left + 60, delta.y - 24], [delta.left + 60, echo.y + 60], left.slice(4)],
		["up, from below a paragraph to the gap above it", [delta.left + 60, echo.y + 60], [delta.left + 60, delta.y - 24], left.slice(4)],
		["in the other column", [foxtrot.left - 8, foxtrot.y], [hotel.right + 40, hotel.y], right],
		["from beside upright text", [delta.left - 40, delta.y], [echo.right + 40, echo.y], left.slice(4)],
		["along upright text", [stamp.left + stamp.width / 2, stamp.top + stamp.height - 1], [stamp.left + stamp.width / 2, stamp.top + 1], [upright]],
	];

	for (const [name, from, to, lines] of beside) for (const steps of [2, 15]) {
		await clear();
		await mouse.move(...from);
		await mouse.down();
		await mouse.move(...to, { steps });
		await app.page.waitForTimeout(60);
		await mouse.up();
		assert.equal(await selected(), lines.join(" / "), `${name}, ${steps} steps`);
	}

	const { left: start, width } = await app.word("alpha one "), two = [start + width + 1, alpha.y];

	// Selected text can be dragged away at once on Windows and Linux, and 0.15 seconds after the press on a Mac.
	for (const held of [0, 300]) for (const [name, ...path] of [
		["out of the text with the first movement and back into it", [alpha.left - 40, bravo.y], [charlie.right - 2, charlie.y]],
		["into the gap between two lines and on", [charlie.right - 2, (alpha.y + bravo.y) / 2], [charlie.right - 2, charlie.y]],
		["out of the text with the only movement", [charlie.right + 60, charlie.y]],
	]) {
		await clear();
		await app.page.waitForTimeout(600);
		await mouse.move(...two);
		await mouse.down();
		await app.page.waitForTimeout(held);
		for (const point of path) await mouse.move(...point);
		await mouse.up();
		assert.equal(await selected(), ["two three four five", ...left.slice(1, 3)].join(" / "), `${name}, ${held} ms after the press`);
	}

	for (const [place, x, y] of [["on the gray", sheet.left / 2, alpha.y], ["in the margin", alpha.left - 40, alpha.y]]) {
		await app.page.waitForTimeout(600);
		await mouse.click(x, y);
		assert.equal(await selected(), "", `a click ${place}`);
		await app.page.waitForTimeout(600);
		await mouse.dblclick(x, y);
		assert.equal(await selected(), "", `a double click ${place}`);
		await app.page.waitForTimeout(600);
		await mouse.click(x, y);
		await keyboard.down("Shift");
		await mouse.click(charlie.right + 60, charlie.y);
		await keyboard.up("Shift");
		assert.equal(await selected(), left.slice(0, 3).join(" / "), `a click ${place}, then one with Shift`);
	}
	await clear();
	const next = await app.word("india one two three");
	const blank = () => app.page.screenshot({ clip: { x: next.left + 200, y: next.top + 100, width: 8, height: 8 } });
	const paper = await blank();

	await mouse.move(echo.left - 20, echo.y);
	await mouse.down();
	await mouse.move(next.left + next.width + 20, next.top + next.height / 2, { steps: 8 });
	await mouse.up();
	await app.page.waitForTimeout(200);
	assert.match(await selected(), /^echo one.* \/ india one two three$/, "over to the next page");
	assert(paper.equals(await blank()), "the page itself is marked, not only its text");
	assert.equal(await app.page.evaluate(() => [...document.body.children].some((node) => node.inert) || Boolean(document.querySelector(".selecting"))), false, "something was left behind");
	assert.deepEqual(app.errors, []);
});

test("a double click and a triple click drawn on take whole words and lines, beside the text too", OPTIONS, async (t) => {
	const lines = ["alpha", "bravo", "charlie", "delta", "echo"].map((name) => `${name} one two, three four five.`);
	const app = await open(t, makePDF([{ lines }]), { surface: { viewport: { width: 1280, height: 700 } } });
	const { page } = app, { mouse } = page;
	const spot = {};

	await app.opened();
	for (const line of lines) {
		const { left, top, width, height } = await app.word(line);

		spot[line.split(" ")[0]] = { left: left - 40, right: left + width + 40, y: top + height / 2 };
	}
	const { alpha, bravo, delta, echo } = spot, press = await app.word("bravo one two, th"), inside = await app.word("delta one tw");
	const from = [press.left + press.width, bravo.y], within = [inside.left + inside.width, delta.y];
	const [first, second, third, fourth, fifth] = lines;
	const drawn = {
		"to the right margin": [alpha.right, bravo.y, "three four five.", second],
		"to the left margin": [alpha.left, bravo.y, "bravo one two, three", second],
		"down to the left margin": [delta.left, delta.y, ["three four five.", third, "delta"], [second, third, fourth]],
		"down to the right margin": [delta.right, delta.y, ["three four five.", third, fourth], [second, third, fourth]],
		"down into a word": [...within, ["three four five.", third, "delta one two"], [second, third, fourth]],
		"below the last line": [echo.left + 120, echo.y + 80, ["three four five.", third, fourth, fifth], [second, third, fourth, fifth]],
		"up to the left margin": [alpha.left, alpha.y, [first, "bravo one two, three"], [first, second]],
		"up to the right margin": [alpha.right, alpha.y, "bravo one two, three", [first, second]],
	};

	for (const [where, [x, y, ...expected]] of Object.entries(drawn)) for (const clicks of [2, 3]) for (const steps of [1, 9]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(...from);
		for (let click = 1; click < clicks; click += 1) {
			await mouse.down({ clickCount: click });
			await mouse.up({ clickCount: click });
		}
		await mouse.down({ clickCount: clicks });
		await mouse.move(x, y, { steps });
		await page.waitForTimeout(60);
		await mouse.up({ clickCount: clicks });
		assert.equal(await page.evaluate(() => String(getSelection()).trim().split(/\s*\n\s*/).join(" / ")), [expected[clicks - 2]].flat().join(" / "), `${clicks} clicks, then ${where}, ${steps} steps`);
	}
	assert.equal(await page.evaluate(() => [...document.body.children].some((node) => node.inert) || document.querySelector(".hnewhere-pdf-viewer").className), "hnewhere-pdf-viewer pdfViewer", "something was left behind");
	assert.deepEqual(app.errors, []);
});

test("selected text can be dragged away as on any page", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(1, () => ["alpha one two three four five", "bravo one two three four five"])));
	const { page } = app, { mouse } = page;
	const state = () => page.evaluate(() => [String(getSelection()), document.querySelectorAll("[inert]").length, document.querySelector(".hnewhere-pdf-viewer").className, window.dragged]);

	await app.opened();
	await page.evaluate(() => { window.dragged = 0; window.addEventListener("dragstart", () => { window.dragged += 1; }); });
	const { left, top, width, height } = await app.word("one");

	await mouse.dblclick(left + width / 2, top + height / 2);
	assert.equal((await state())[0], "one");
	await page.waitForTimeout(650);
	await mouse.down();
	await page.waitForTimeout(300);
	await mouse.move(left - 160, top + 60, { steps: 10 });
	await page.waitForTimeout(60);
	assert.deepEqual(await state(), ["one", 0, "hnewhere-pdf-viewer pdfViewer", 1], "while it is dragged");
	await mouse.up();
	await mouse.move(left, top + 120);
	assert.deepEqual(await state(), ["one", 0, "hnewhere-pdf-viewer pdfViewer", 1], "after it was dropped");
});

test("text dragged into a field arrives whole, wherever its letters were pressed", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(1, () => ["alpha one two three four five", "bravo one two three four five", "charlie one two three four five"])));
	const { page } = app, { mouse } = page;
	const field = page.locator("#field");

	await app.opened();
	await page.evaluate(() => {
		const field = Object.assign(document.createElement("textarea"), { id: "field" });

		field.style.cssText = "position: fixed; top: 300px; right: 20px; width: 160px; height: 200px; z-index: 2147483647";
		document.body.append(field);
	});
	const { left, top, height } = await app.word("alpha one two"), end = await app.word("charlie one"), press = await app.word("bravo one");
	const { x, y } = await field.boundingBox();

	for (const [name, from, way] of [["in their middle", height / 2, 1], ["at their lower edge", height - 1, 1], ["at their upper edge", 1, -1]]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(left + 1, top + height / 2);
		await mouse.down();
		await mouse.move(end.left + end.width, end.top + end.height / 2, { steps: 5 });
		await mouse.up();
		const chosen = await page.evaluate(() => String(getSelection()));

		await field.evaluate((field) => { field.value = ""; });
		await page.waitForTimeout(600);
		await mouse.move(press.left + press.width - 5, press.top + from);
		await mouse.down();
		await page.waitForTimeout(300);
		for (let step = 1; step < 9; step += 1) {
			await mouse.move(press.left + press.width - 5, press.top + from + step * way);
			await page.waitForTimeout(8);
		}
		await mouse.move(x + 60, y + 60, { steps: 8 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.match(chosen, /^alpha[^]+charlie one$/);
		assert(await waitFor(async () => await field.inputValue() !== "", 2000), `pressed ${name}: nothing arrived`);
		assert.equal((await field.inputValue()).split(/\s+/).join(" "), chosen.split(/\s+/).join(" "), `pressed ${name}`);
	}
	assert.deepEqual(app.errors, []);
});

test("beside the text Shift, the right button and a second button do what they do on any page", OPTIONS, async (t) => {
	const lines = ["alpha", "bravo", "charlie", "delta", "echo"].map((name) => `${name} one two three four five`);
	const app = await open(t, makePDF([{ lines }]));
	const { page } = app, { mouse, keyboard } = page;
	const ON_MAC = process.platform === "darwin";
	const selected = () => page.evaluate(() => String(getSelection()).trim().split(/\s*\n\s*/).join(" / "));
	const drag = async (from, to) => {
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(...from);
		await mouse.down();
		await mouse.move(...to, { steps: 5 });
		await mouse.up();
		await page.waitForTimeout(600);
	};

	await app.opened();
	const spot = {};

	for (const line of lines) {
		const { left, top, width, height } = await app.word(line), word = line.split(" ")[0], first = await app.word(`${word} one`);

		spot[word] = { left: [left - 40, top + height / 2], right: [left + width + 40, top + height / 2], one: [first.left + first.width, top + height / 2] };
	}
	const { alpha, bravo, delta, echo } = spot, chosen = ["two three four five", lines[2], "delta one"];
	const extended = [
		["down, then above it", bravo.one, delta.one, alpha.left, ON_MAC ? [lines[0], "bravo one", ...chosen] : [lines[0], "bravo one"]],
		["up, then below it", delta.one, bravo.one, echo.right, ON_MAC ? [...chosen, "two three four five", lines[4]] : ["two three four five", lines[4]]],
		["down, then further down", bravo.one, delta.one, echo.right, [...chosen, "two three four five", lines[4]]],
	];

	for (const [name, from, to, click, expected] of extended) {
		await drag(from, to);
		assert.equal(await selected(), chosen.join(" / "), name);
		await keyboard.down("Shift");
		await mouse.click(...click);
		await keyboard.up("Shift");
		assert.equal((await selected()).replaceAll(" / two", " two"), expected.join(" / ").replaceAll(" / two", " two"), `selected ${name} with Shift`);
	}

	await page.evaluate(() => { window.menus = 0; window.addEventListener("contextmenu", (event) => { window.menus += 1; event.preventDefault(); }); });
	const others = { "between two lines": [bravo.one[0], (bravo.one[1] + spot.charlie.one[1]) / 2], "in the left margin": spot.charlie.left, "in the right margin": spot.charlie.right, "on the gray": [40, bravo.one[1]] };

	for (const [at, [place, point]] of Object.entries(others).entries()) {
		await drag(bravo.one, delta.one);
		await mouse.click(...point, { button: "right" });
		await page.waitForTimeout(60);
		assert.equal(await selected(), chosen.join(" / "), `a right click ${place}`);
		assert.equal(await page.evaluate(() => window.menus), at + 1, `no menu ${place}`);
	}

	await page.evaluate(() => getSelection().removeAllRanges());
	await mouse.move(...bravo.left);
	await mouse.down();
	await mouse.move(...spot.charlie.one, { steps: 4 });
	await mouse.down({ button: "middle" });
	await mouse.move(...delta.left, { steps: 3 });
	await mouse.up();
	const drawn = await selected();

	await mouse.move(...echo.right, { steps: 4 });
	assert.match(drawn, /^bravo one/);
	assert.equal(await selected(), drawn, "the drag went on with the middle button");
	await mouse.up({ button: "middle" });
	assert.equal(await page.evaluate(() => [...document.body.children].some((node) => node.inert) || document.querySelector(".hnewhere-pdf-viewer").className), "hnewhere-pdf-viewer pdfViewer", "something was left behind");
	assert.deepEqual(app.errors, []);
});

test("a hand that trembles during a double click still selects the same word", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ lines: ["alpha one two three four five"] }]));
	const { page } = app, { mouse } = page;
	const chosen = async (x, y, trembling) => {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(x, y);
		for (const clickCount of [1, 2]) {
			await mouse.down({ clickCount });
			if (trembling && clickCount === 2) await mouse.move(x, y + 1);
			await mouse.up({ clickCount });
		}
		return page.evaluate(() => String(getSelection()));
	};

	await app.opened();
	const { left, top, height } = await app.word("alpha "), before = await app.word("alpha one"), gap = await app.word("alpha one ");
	const y = top + height / 2, places = { "on a letter": left + 14, "on the end of a word": before.left + before.width - 2, "right before a word": gap.left + gap.width - 1.5 };

	for (const [place, x] of Object.entries(places)) {
		assert.equal(await chosen(x, y, true), await chosen(x, y, false), place);
	}
	assert.deepEqual(app.errors, []);
});

test("on a laptop with a touch screen a tap and then a swipe scroll the PDF and select nothing", IN_CHROME, async (t) => {
	const app = await open(t, makePDF(paper(4, (page) => Array.from({ length: 12 }, (_, line) => `page ${page} line ${line} of the paper`))), { surface: { ...DESKTOP, hasTouch: true } });
	const { page, context } = app, screen = await context.newCDPSession(page);
	const touch = (type, ...points) => screen.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });

	await app.opened();
	const { left, top, height } = await app.word("page 1 line 4");

	for (const [place, x] of [["on the text", left + 40], ["in the margin", left - 40], ["on the gray", 40]]) {
		await app.scrollTo(0);
		await page.waitForTimeout(600);
		await page.touchscreen.tap(x, top + height / 2);
		await page.waitForTimeout(150);
		await touch("touchStart", [x + 60, 600]);
		for (let step = 1; step <= 10; step += 1) {
			await touch("touchMove", [x + 60, 600 - step * 30]);
			await page.waitForTimeout(16);
		}
		await touch("touchEnd");
		assert(await waitFor(async () => (await app.place()).top > 200, 2000), `${place}: the PDF did not scroll`);
		assert.deepEqual(await page.evaluate(() => [String(getSelection()), document.querySelector(".hnewhere-pdf-viewer").className]), ["", "hnewhere-pdf-viewer pdfViewer"], place);
	}
	assert.deepEqual(app.errors, []);
});

test("a table under its caption is selected cell by cell, its last row too", OPTIONS, async (t) => {
	const rows = [["Country", "Capital", "Area"], ["Austria", "Vienna", "83879"], ["Belgium", "Brussels", "30688"], ["Croatia", "Zagreb", "56594"]];
	const write = (x, y, words) => `BT /F1 11 Tf ${x} ${y} Td (${words}) Tj ET`;
	const caption = "Table 1: Countries of the European Union with their capitals and their area in square kilometers";
	const app = await open(t, makePDF([{ draw: [write(72, 720, caption), ...rows.flatMap((row, down) => row.map((cell, across) => write([72, 240, 420][across], 700 - down * 18, cell)))].join("\n") }]));
	const { page } = app, { mouse } = page;
	const at = async (word, dx) => {
		const { left, top, width, height } = await app.word(word);

		return [dx < 0 ? left + dx : left + width + dx, top + height / 2];
	};

	await app.opened();
	for (const [name, from, to, cells] of [
		["the whole table", ["Country", -40], ["56594", 40], rows.flat()],
		["two rows", ["Austria", -40], ["30688", 60], rows.slice(1, 3).flat()],
		["the whole table from its end", ["56594", 40], ["Country", -40], rows.flat()],
		["a cell in the middle", ["Brussels", -30], ["Brussels", 30], ["Brussels"]],
		["the last two cells of a row", ["Zagreb", -30], ["56594", 30], ["Zagreb", "56594"]],
	]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(...await at(...from));
		await mouse.down();
		await mouse.move(...await at(...to), { steps: 6 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.equal((await page.evaluate(() => String(getSelection()))).trim().split(/\s+/).join(" "), cells.join(" "), name);
	}
	assert.deepEqual(app.errors, []);
});

test("beside a short cell the row of that cell is meant, not the long cell above it", OPTIONS, async (t) => {
	const rows = [["Austria", "a small country in the middle of the continent"], ["Belgium", "another small country that lies close to the sea"], ["Total", "two"]];
	const app = await open(t, makePDF([{ draw: rows.flatMap((row, down) => row.map((words, across) => `BT /F1 11 Tf ${[72, 240][across]} ${700 - down * 13} Td (${words}) Tj ET`)).join("\n") }]));
	const { page } = app, { mouse } = page;

	await app.opened();
	const start = await app.word("Total"), end = await app.word("two");

	for (const beyond of [12, 60, 120]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(start.left - 30, start.top + start.height / 2);
		await mouse.down();
		await mouse.move(end.left + end.width + beyond, end.top + end.height / 2, { steps: 6 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.equal((await page.evaluate(() => String(getSelection()))).trim().split(/\s+/).join(" "), "Total two", `${beyond} pixels beside the cell`);
	}
	assert.deepEqual(app.errors, []);
});

test("a line with a sum sign in it is selected to its end", OPTIONS, async (t) => {
	const write = (x, y, words) => `BT /F1 14 Tf ${x} ${y} Td (${words}) Tj ET`;
	const app = await open(t, makePDF([{ draw: [write(72, 700, "A paragraph starts with a line that is as wide as the page allows it"), write(72, 676, "and the sum"), write(150, 687, "S"), write(162, 676, "of all its terms stays small in every one of them"), write(72, 652, "before it ends with this one.")].join("\n") }]));
	const { page } = app, { mouse } = page;

	await app.opened();
	const start = await app.word("and the sum"), end = await app.word("of all its terms stays small in every one of them");

	for (const beyond of [8, 60]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(start.left - 40, start.top + start.height / 2);
		await mouse.down();
		await mouse.move(end.left + end.width + beyond, end.top + end.height / 2, { steps: 6 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.equal((await page.evaluate(() => String(getSelection()))).replace(/\s+/g, ""), "andthesumSofallitstermsstayssmallineveryoneofthem", `${beyond} px beyond its end`);
	}
	assert.deepEqual(app.errors, []);
});

test("sideways and upside-down text is selected line by line too", OPTIONS, async (t) => {
	const lines = ["alpha", "bravo", "charlie", "delta"].map((name) => `${name} one two three four`);
	const across = ({ left, width }) => left + width / 2, down = ({ top, height }) => top + height / 2;
	const turned = {
		"read upward": [(at) => `0 1 -1 0 ${200 + at * 24} 200`, (box, far) => [across(box), box.top + box.height + far], (box, far) => [across(box), box.top - far]],
		"read downward": [(at) => `0 -1 1 0 ${400 - at * 24} 500`, (box, far) => [across(box), box.top - far], (box, far) => [across(box), box.top + box.height + far]],
		"upside down": [(at) => `-1 0 0 -1 450 ${200 + at * 24}`, (box, far) => [box.left + box.width + far, down(box)], (box, far) => [box.left - far, down(box)]],
	};
	const app = await open(t, makePDF(Object.values(turned).map(([matrix]) => ({ draw: lines.map((line, at) => `BT /F1 14 Tf ${matrix(at)} Tm (${line}) Tj ET`).join("\n") }))));
	const { page } = app, { mouse } = page;

	await app.opened();
	for (const [at, [name, [, before, after]]] of Object.entries(turned).entries()) {
		await page.evaluate((at) => { document.querySelector("[data-hnewhere-pdf-reader]").scrollTop += document.querySelectorAll(".page")[at].getBoundingClientRect().top; }, at);
		const boxOf = (line) => page.evaluate(([at, line]) => [...document.querySelectorAll(".page")[at].querySelectorAll(".textLayer span")].find(({ textContent }) => textContent === line)?.getBoundingClientRect().toJSON(), [at, line]);

		assert(await waitFor(async () => await boxOf(lines[3]), 4000), `no text ${name}`);
		for (const far of [6, 40]) for (const [first, last] of [[1, 2], [2, 2], [3, 0]]) {
			const [from, to] = first <= last ? [before(await boxOf(lines[first]), far), after(await boxOf(lines[last]), far)] : [after(await boxOf(lines[first]), far), before(await boxOf(lines[last]), far)];

			await page.evaluate(() => getSelection().removeAllRanges());
			await page.waitForTimeout(600);
			await mouse.move(...from);
			await mouse.down();
			await mouse.move(...to, { steps: 6 });
			await mouse.up();
			assert.deepEqual((await page.evaluate(() => String(getSelection()))).trim().split(/\s*\n\s*/), lines.slice(Math.min(first, last), Math.max(first, last) + 1), `${name}, ${far} px beyond, line ${first + 1} to ${last + 1}`);
		}
	}
	assert.deepEqual(app.errors, []);
});

test("a selection never ends inside a letter of a formula", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ fonts: { M1: FORMULA_FONT }, draw: "BT /M1 14 Tf 72 700 Td (abcdefg) Tj ET\nBT /F1 14 Tf 72 640 Td (so much for the formula) Tj ET" }]));
	const { page } = app, { mouse } = page, letters = Array.from({ length: 7 }, (_, at) => String.fromCodePoint(0x1d44e + at));

	await app.opened();
	const { left, top, width, height } = await app.word(letters.join(""));
	const ends = new Set();

	for (let across = -4; across <= width + 40; across += 3) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(left - 30, top + height / 2);
		await mouse.down();
		await mouse.move(left + across, top + height * 1.1, { steps: 2 });
		await mouse.up();
		ends.add(await page.evaluate(() => String(getSelection())));
	}
	assert.deepEqual([...ends], ["", ...letters.map((_, at) => letters.slice(0, at + 1).join(""))]);
	assert.deepEqual(app.errors, []);
});

test("text that runs from right to left is selected from margin to margin too", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ fonts: { H1: HEBREW_FONT }, draw: ["abcd efgh ijkl", "mnop qrst uvab", "cdef ghij klmn"].map((line, at) => `BT /H1 16 Tf 200 ${700 - at * 30} Td (${line}) Tj ET`).join("\n") }]));
	const { page } = app, { mouse } = page;

	await app.opened();
	const lines = await page.evaluate(() => [...document.querySelectorAll(".textLayer span")].map((span) => ({ text: span.textContent, dir: span.dir, ...span.getBoundingClientRect().toJSON() })));
	const [first, second, third] = lines.map((line) => ({ ...line, y: line.top + line.height / 2, middle: line.left + line.width / 2 }));

	assert.deepEqual(lines.map(({ text, dir }) => [text.length, dir]), [[14, "rtl"], [14, "rtl"], [14, "rtl"]]);
	for (const [name, from, to, expected] of [
		["from the right margin to the left one", [first.right + 40, first.y], [second.left - 40, second.y], [first, second]],
		["from behind a line", [first.left - 40, first.y], [second.left - 40, second.y], [second]],
		["to below the last line", [first.right + 40, first.y], [third.middle, third.bottom + 60], [first, second, third]],
		["up, to above the first line", [second.left - 40, second.y], [first.middle, first.top - 60], [first, second]],
	]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(...from);
		await mouse.down();
		await mouse.move(...to, { steps: 6 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.equal(await page.evaluate(() => String(getSelection()).trim().split(/\s*\n\s*/).join(" / ")), expected.map(({ text }) => text).join(" / "), name);
	}
	assert.deepEqual(app.errors, []);
});

for (const [name, spots] of [["from the left", [200, 252, 304]], ["from the right", [304, 252, 200]]]) test(`a line of right-to-left words is selected whole when the file has them ${name}`, OPTIONS, async (t) => {
	const words = ["abcd", "efgh", "ijkl", "mnop", "qrst", "uvab"];
	const app = await open(t, makePDF([{ fonts: { H1: HEBREW_FONT }, draw: words.map((word, at) => `BT /H1 16 Tf 1 0 0 1 ${spots[at % 3]} ${700 - Math.floor(at / 3) * 30} Tm (${word}) Tj ET`).join("\n") }]));
	const { page } = app, { mouse } = page;

	await app.opened();
	const pieces = await page.evaluate(() => [...document.querySelectorAll(".textLayer span")].filter((span) => span.textContent.trim()).map((span) => ({ text: span.textContent, dir: span.dir, ...span.getBoundingClientRect().toJSON() })));
	const row = (at) => { const all = pieces.slice(at * 3, at * 3 + 3); return { texts: all.map(({ text }) => text), y: all[0].top + all[0].height / 2, left: Math.min(...all.map(({ left }) => left)), right: Math.max(...all.map(({ right }) => right)), bottom: all[0].bottom }; };
	const first = row(0), second = row(1);

	assert.deepEqual(pieces.map(({ dir }) => dir), words.map(() => "rtl"));
	for (const [way, from, to, expected] of [
		["from the right margin to the left one", [first.right + 40, first.y], [first.left - 40, first.y], first.texts],
		["from right beside the line to its other side", [first.left - 6, first.y], [first.right + 6, first.y], first.texts],
		["to below the last line", [name === "from the left" ? first.left - 40 : first.right + 40, first.y], [first.left + 60, second.bottom + 60], [...first.texts, ...second.texts]],
	]) {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(...from);
		await mouse.down();
		await mouse.move(...to, { steps: 6 });
		await page.waitForTimeout(60);
		await mouse.up();
		assert.equal(await page.evaluate(() => String(getSelection()).replace(/\s+/g, "")), expected.join(""), way);
	}
	assert.deepEqual(app.errors, []);
});

test("a press right beside a line means that line, also where two columns nearly touch", OPTIONS, async (t) => {
	const right = ["foxtrot one two three", "golf one two three", "hotel one two three"];
	const app = await open(t, makePDF([{
		lines: ["alpha one two three four five", "bravo one two three four five", "charlie one two three four five"],
		draw: right.map((line, at) => `BT /F1 14 Tf 268 ${708 - at * 24} Td (${line}) Tj ET`).join("\n"),
	}]));
	const { page } = app, { mouse } = page;

	await app.opened();
	const first = await app.word(right[0]), last = await app.word(right[2]), beside = await app.word("charlie one two three four five");

	assert(first.left - 9 - (beside.left + beside.width) < 9, "the columns are too far apart for this");
	await mouse.move(first.left - 9, first.top + first.height / 2);
	await mouse.down();
	await mouse.move(first.left + 60, first.top + 20, { steps: 4 });
	await mouse.move(last.left + last.width + 9, last.top + last.height / 2, { steps: 4 });
	await mouse.up();
	assert.equal(await page.evaluate(() => String(getSelection()).trim().split(/\s*\n\s*/).join(" / ")), right.join(" / "));
	assert.deepEqual(app.errors, []);
});

test("a selection drawn past the edge of the window grows while the PDF scrolls", OPTIONS, async (t) => {
	const words = "one two three four five six seven eight nine ten eleven twelve".split(" ");
	const app = await open(t, makePDF(paper(6, (page) => words.map((word) => `sheet ${page} line ${word} of the text`))));
	const { page } = app, { mouse } = page;
	const selected = () => page.evaluate(() => String(getSelection()));

	await app.opened();
	await app.word("sheet 4 line one");
	const { left, top, height } = await app.word("sheet 1 line three"), bottom = page.viewportSize().height;

	for (const [place, x] of [["the text", left + 60], ["the margin", left - 40]]) {
		await app.scrollTo(0);
		await page.evaluate(() => getSelection().removeAllRanges());
		await page.waitForTimeout(600);
		await mouse.move(x, top + height / 2);
		await mouse.down();
		await mouse.move(x + 30, top + 200, { steps: 6 });
		await mouse.move(x + 60, bottom + 60, { steps: 6 });
		assert(await waitFor(async () => (await selected()).includes("sheet 3 line two"), 6000), `from ${place}: ${(await selected()).slice(-60)}`);
		await mouse.move(x + 60, bottom / 2, { steps: 4 });
		await mouse.up();
		await page.waitForTimeout(300);
		const drawn = await selected(), rest = await page.evaluate(() => document.querySelector("[data-hnewhere-pdf-reader]").scrollTop);

		await page.waitForTimeout(300);
		assert.match(drawn, /sheet 1 line three|line three of the text|ree of the text/, `from ${place} it lost its beginning: ${drawn.slice(0, 60)}`);
		assert(drawn.includes("sheet 2 line twelve"), `from ${place} it lost its end: ${drawn.slice(-60)}`);
		assert.equal(await page.evaluate(() => document.querySelector("[data-hnewhere-pdf-reader]").scrollTop), rest, `from ${place} it goes on scrolling`);
	}
	assert.deepEqual(app.errors, []);
});

test("on a phone VoiceOver gets the pages around the window, not the whole PDF at once", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF(paper(30)), { surface: PHONE });
	const offered = () => app.page.evaluate(() => [...document.querySelectorAll(".page")].flatMap((page, at) => page.closest("[aria-hidden='true']") ? [] : at + 1));

	await app.opened();
	assert(await waitFor(() => app.page.evaluate(() => document.querySelectorAll(".page .textLayer").length === 30)));
	const first = await offered();
	assert(first[0] === 1 && first.length > 2 && first.length < 9, JSON.stringify(first));
	await app.page.evaluate(() => document.querySelector(".page:nth-of-type(20)").scrollIntoView());
	assert(await waitFor(async () => { const now = await offered(); return now.length < 9 && [19, 20, 21, 22].every((page) => now.includes(page)); }), JSON.stringify(await offered()));
});

// What iOS does, one step after another: the finger, then the selection it makes of it. A number instead of a text means the layer of that page.
const touching = (page) => ({
	finger: (name, word, dx = 0, dy = 0, pointerType = "touch") => page.evaluate(([name, word, dx, dy, pointerType]) => {
		const span = [...document.querySelectorAll(".textLayer span")].find((each) => each.textContent.includes(word));
		const range = document.createRange();

		range.setStart(span.firstChild, span.textContent.indexOf(word));
		range.setEnd(span.firstChild, span.textContent.indexOf(word) + word.length);
		const { left, right, top, bottom } = range.getBoundingClientRect(), clientX = (left + right) / 2 + dx, clientY = (top + bottom) / 2 + dy;

		(dx || dy ? document.elementFromPoint(clientX, clientY) || span : span).dispatchEvent(new PointerEvent(name, { bubbles: true, pointerType, buttons: name === "pointerup" ? 0 : 1, clientX, clientY }));
	}, [name, word, dx, dy, pointerType]),
	choose: async (from, start, to, end) => {
		await page.evaluate(([from, start, to, end]) => {
			const node = (text) => typeof text === "number" ? document.querySelectorAll(".textLayer")[text - 1] : [...document.querySelectorAll(".textLayer span")].find((each) => each.textContent.startsWith(text)).firstChild;

			getSelection().setBaseAndExtent(node(from), start, node(to), end);
		}, [from, start, to, end]);
		await page.waitForTimeout(60);
		return page.evaluate(() => String(getSelection()));
	},
});

test("a finger held on a word selects that word on a phone, and the handles stay free", IN_SAFARI, async (t) => {
	const at = (x, y, text, size = 12) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET`;
	const app = await open(t, makePDF([{ draw: [at(60, 700, "Entirely."), at(130, 700, "Experiments on two machines"), at(60, 640, "T", 16), at(69.8, 640, "ABLE of contents")].join("\n") }]), { surface: PHONE });
	const { page } = app;
	const { finger, choose } = touching(page);

	await app.opened();
	await page.locator(".textLayer span").nth(3).waitFor({ state: "attached" });
	await finger("pointerdown", "Experiments");
	assert.equal(await choose("Entirely", 0, "Experiments", 6), "Experiments", "with the finger on it");
	await finger("pointerup", "Experiments");
	assert.equal(await choose("Entirely", 0, "Experiments", 6), "Experiments", "once the finger has left");

	// A handle: iOS reports the finger once and never says that it has left.
	await finger("pointerdown", "Experiments", 28);
	assert.equal(await choose("Experiments", 0, "Experiments", 14), "Experiments on", "with the handle at its end");
	assert.equal((await choose("Entirely", 3, "Experiments", 0)).trim(), "irely.", "with that handle drawn past the other one");
	assert.match(await choose("Entirely", 0, "ABLE", 16), /^Entirely\.[^]*contents$/, "with everything selected afterwards");
	assert(await waitFor(() => page.evaluate(() => !document.querySelector(".selecting")), 6000), "links stay dead after a handle was drawn");
	await finger("pointerdown", "Experiments");
	await page.waitForTimeout(1700);
	assert.match(await choose("Entirely", 0, "ABLE", 15), /^Entirely\.[^]*content$/, "with a handle that was only touched");

	await page.evaluate(() => getSelection().removeAllRanges());
	await page.waitForTimeout(600);
	await finger("pointerdown", "Experiments");
	await choose("Entirely", 0, "Experiments", 6);
	assert.equal(await choose("Entirely", 0, "Experiments", 18), "Experiments on two", "held and drawn on");
	assert.equal(await choose("Entirely", 2, "Experiments", 6), "tirely. Experiments", "held and drawn back");
	await finger("pointerup", "Experiments");

	await page.evaluate(() => getSelection().removeAllRanges());
	await page.waitForTimeout(600);
	await finger("pointerdown", "ABLE");
	assert.equal(await choose("Experiments", 23, "ABLE", 2), "TABLE", "a word in two pieces");
	await finger("pointerup", "ABLE");

	await page.evaluate(() => getSelection().removeAllRanges());
	await page.waitForTimeout(600);
	await finger("pointerdown", "Experiments");
	await finger("pointerup", "Experiments");
	assert.equal(await choose("Entirely", 0, "Experiments", 6), "Experiments", "a selection that comes when the finger has just left");

	// Beside, between and below the pages iOS finds no text and starts at the top of the document. Its loupe looks 36 px above the finger.
	await page.evaluate(() => getSelection().removeAllRanges());
	await page.waitForTimeout(600);
	await finger("pointerdown", "Experiments");
	await choose("Entirely", 0, "Experiments", 6);
	await finger("pointermove", "contents", 0, 36);
	assert.match(await choose("Entirely", 0, "Experiments", 11), /^Experiments on two machines\s*TABLE of c\w*$/, "drawn to where iOS finds nothing");
	await finger("pointerup", "contents", 0, 36);
	assert.match(await choose("Entirely", 0, "Experiments", 11), /^Experiments on two machines\s*TABLE of c\w*$/, "and lifted there");

	await page.evaluate(() => getSelection().removeAllRanges());
	await page.waitForTimeout(600);
	await finger("pointerdown", "Experiments", 0, 0, "mouse");
	await finger("pointermove", "Experiments", 4, 0, "mouse");
	assert.equal(await choose("Experiments", 2, "Experiments", 6), "peri", "a part of a word, with the trackpad of an iPad");
	await finger("pointerup", "Experiments", 4, 0, "mouse");
	assert.equal(await page.evaluate(() => Boolean(document.querySelector(".selecting"))), false);

	await page.waitForTimeout(600);
	assert.equal((await choose("Entirely", 0, "ABLE", 16)).includes("machines"), true, "a selection without a finger");
	assert.deepEqual(app.errors, []);
});

test("a finger drawn back takes the words before the one it rests on, however the line is made up", IN_SAFARI, async (t) => {
	const at = (x, text) => `BT /F1 14 Tf 1 0 0 1 ${x} 700 Tm (${text}) Tj ET`;
	const app = await open(t, makePDF([{ draw: [at(60, "one two"), at(150, "three four five"), at(290, "six seven eight")].join("\n") }]), { surface: PHONE });
	const { page } = app, { finger, choose } = touching(page);
	const flat = async (selected) => (await selected).replace(/\s+/g, " ").trim();

	await app.opened();
	await page.locator(".textLayer span").nth(2).waitFor({ state: "attached" });
	await finger("pointerdown", "three");
	assert.equal(await flat(choose("one", 4, "three", 4)), "three", "with the finger on it");
	await finger("pointermove", "two");
	assert.equal(await flat(choose("one", 4, "three", 3)), "two three", "drawn back over the word before");
	assert.equal(await flat(choose("one", 4, "six", 0)), "two three", "with iOS on the wrong side of the word");
	await finger("pointermove", "one");
	assert.equal(await flat(choose("one", 0, "six", 0)), "one two three", "drawn back to the start of the line");
	await finger("pointermove", "four");
	assert.equal(await flat(choose("one", 4, "three", 10)), "three four", "and forward again");
	await finger("pointermove", "one");
	await choose("one", 0, "three", 4);
	await finger("pointerup", "one");
	assert.equal(await flat(choose("one", 0, "six", 0)), "one two three", "lifted at the start of the line");
	assert.deepEqual(app.errors, []);
});

test("a finger that rests beside the text selects the word next to it, not the rest of the page", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF([{ lines: ["one two three", "four five six", "seven eight nine"] }, ...paper(2)]), { surface: PHONE });
	const { page } = app, { finger, choose } = touching(page);

	await app.opened();
	await page.locator(".textLayer").nth(1).locator("span").first().waitFor({ state: "attached" });
	for (const [place, line, word, at, dx] of [["a little to the right of the line", "four", "six", 10, 24], ["in the right margin", "four", "six", 10, 160], ["in the left margin", "four", "four", 0, -40]]) {
		await page.waitForTimeout(600);
		await page.evaluate(() => getSelection().removeAllRanges());
		await finger("pointerdown", word, dx);
		await page.waitForTimeout(300);
		assert.equal((await choose(line, at, 1, 3)).trim(), word, `${place}, held`);
		await finger("pointerup", word, dx);
		assert.equal((await choose(line, at, 2, 0)).trim(), word, `${place}, lifted`);
	}
	await page.waitForTimeout(600);
	await page.evaluate(() => getSelection().removeAllRanges());
	await finger("pointerdown", "four", -40);
	await page.waitForTimeout(300);
	assert.equal(await choose("four", 0, "four", 4), "four", "iOS chose the word itself");
	await finger("pointerup", "four", -40);
	assert.equal((await choose("four", 0, "seven", 0)).trim(), "four", "and ran on to the next line when the finger lifted");
	assert.deepEqual(app.errors, []);
});

test("a second word held while the first is selected leaves nothing behind when iOS makes a drag of it", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF([{ lines: ["one two three", "four five six"] }]), { surface: PHONE });
	const { page } = app, { finger, choose } = touching(page);

	await app.opened();
	await finger("pointerdown", "two");
	assert.equal(await choose("one", 4, "one", 7), "two");
	await finger("pointerup", "two");
	await page.waitForTimeout(600);
	await finger("pointerdown", "five");
	assert.equal(await choose("four", 5, "four", 9), "five");
	await page.evaluate(() => document.querySelector(".textLayer span").dispatchEvent(new DragEvent("dragstart", { bubbles: true })));
	assert(await waitFor(() => page.evaluate(() => !document.querySelector(".selecting")), 1500), "links and the rest of the page stay dead");
	assert.deepEqual(app.errors, []);
});

test("a drag whose end nobody reports does not leave the Sidebar dead", OPTIONS, async (t) => {
	COMMENT_TEXT.set(920000, "A comment to click on.");
	const app = await open(t, makePDF(paper(1, () => ["begin first line of words", "begin second line of words", "begin third line of words"])), { story: true, settings: { sidebarMode: "auto", autoOpenSidebar: true } });
	const { page } = app, { mouse } = page;
	const dead = () => page.evaluate(() => [...document.body.children].some((node) => node.inert));

	await app.opened();
	await page.locator(".comment[data-comment-id]").first().waitFor();
	const from = await app.word("begin first"), to = await app.word("begin third");
	const drag = async () => {
		await page.evaluate(() => getSelection().removeAllRanges());
		await mouse.move(from.left + 20, from.top + 5);
		await mouse.down();
		await mouse.move(to.left + 60, to.top + 5, { steps: 6 });
		assert.equal(await dead(), true, "the drag was not under way");
	};

	await page.evaluate(() => window.addEventListener("pointerup", (event) => window.swallow && event.stopImmediatePropagation(), true));
	await drag();
	await page.evaluate(() => { window.swallow = true; });
	await mouse.up();
	await mouse.move(to.left + 80, to.top + 9);
	assert.equal(await dead(), false, "after the next movement without a button");
	await page.evaluate(() => { window.swallow = false; });
	await drag();
	await page.evaluate(() => window.dispatchEvent(new Event("blur")));
	assert.equal(await dead(), false, "after leaving the window");
	await mouse.up();
	assert.deepEqual(app.errors, []);
});

test("copied text keeps the words of two pages apart", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(2, (page) => [`begin${page}`, `end${page}`])));

	await app.opened();
	assert(await waitFor(async () => (await app.page.locator(".page .textLayer").count()) === 2));
	const copied = await app.page.evaluate(() => {
		const words = [...document.querySelectorAll(".textLayer span")].filter((span) => span.textContent.trim());

		getSelection().setBaseAndExtent(words[0].firstChild, 0, words.at(-1).firstChild, 4);
		return String(getSelection());
	});

	assert.deepEqual(copied.split(/\s+/), ["begin1", "end1", "begin2", "end2"]);
});

test("every page can be searched at once, while only the pages in reach are drawn", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(40)));

	await app.opened();
	assert(await waitFor(() => app.page.evaluate(() => document.querySelector("[data-hnewhere-pdf-reader]").textContent.includes("marker40"))), "the last page has no text");
	assert.equal(await app.page.locator(".page .textLayer").count(), 40);
	assert((await app.pictures()).length <= 6, JSON.stringify(await app.pictures()));
	const box = await app.word("marker40");
	const last = await app.look(40);

	assert(box.top > last.top && box.top < last.top + last.height && box.width > 20, "the text of a far page is out of place: " + JSON.stringify([box, last]));
});

test("pictures of pages one has left are let go and come back, their text stays", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(30)));

	await app.opened();
	assert(await waitFor(() => app.page.evaluate(() => document.querySelectorAll(".page .textLayer").length === 30)));
	await app.page.evaluate(() => { window.firstPicture = document.querySelector(".page canvas"); });
	for (let page = 1; page <= 30; page += 3) {
		await app.scrollTo((page - 1) * 1078);
		assert(await waitFor(async () => (await app.pictures()).includes(page)), `page ${page} was not drawn`);
	}
	assert(await waitFor(async () => (await app.pictures()).length <= 7), JSON.stringify(await app.pictures()));
	assert.deepEqual(await app.page.evaluate(() => [window.firstPicture.width, window.firstPicture.isConnected]), [0, false], "a picture one has left still takes memory");
	assert.equal(await app.page.locator(".page .textLayer").count(), 30);
	await app.scrollTo(0);
	assert(await waitFor(async () => (await app.look(1)).ink), "the first page stayed empty");
});

test("a page's fonts are kept out of the document, so they do not restyle every word in it", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)));

	await app.opened();
	assert((await app.look(1)).ink, "nothing was drawn");
	assert.deepEqual(await app.page.evaluate(() => [[...document.fonts].map(({ family }) => family), [...document.querySelectorAll("iframe")].filter((frame) => frame.contentDocument?.fonts.size).length]), [[], 1]);
});

test("links lead where they say, also under a highlight", OPTIONS, async (t) => {
	const quote = "these words are quoted in a comment about the paper";

	COMMENT_TEXT.set(920000, `&gt; ${quote}<p>Exactly.`);
	const file = makePDF([{ lines: ["Contents", "Methods", "Site", quote], links: [
		{ rect: [72, 690, 200, 710], page: 3, top: 400 }, { rect: [72, 666, 200, 686], name: "methods" },
		{ rect: [72, 642, 200, 662], url: "https://example.com/a?b=(c)" }, { rect: [300, 642, 400, 662], url: "javascript:alert(1)" },
		{ rect: [72, 618, 140, 638], url: "https://example.com/quoted" }, { rect: [500, 20, 520, 40], action: "LastPage" },
	] }, ...paper(5)], { names: { methods: [5, 600] } });
	const app = await open(t, file, { story: true, settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto" } });

	await app.opened();
	assert(await waitFor(() => app.page.locator(".page a[href]").count()));
	const web = await app.page.evaluate(() => [...document.querySelectorAll(".page a[href]")].map((link) => ({ href: link.href, rel: link.rel, box: link.getBoundingClientRect().toJSON() })).filter(({ href }) => !href.startsWith(location.href.split("#")[0])));
	const first = await app.look(1), k = first.width / 612;

	assert.deepEqual(web.map(({ href }) => href), ["https://example.com/a?b=(c)", "https://example.com/quoted"]);
	assert(web.every(({ rel }) => /noopener/.test(rel) && /noreferrer/.test(rel)));
	near(web[0].box.left, first.left + 72 * k, 1.5, "a link's left edge");
	near(web[0].box.top, first.top + (792 - 662) * k, 1.5, "a link's top edge");
	near(web[0].box.width, 128 * k, 1.5, "a link's width");

	assert(await waitFor(() => app.page.locator('[title="Show the comments quoting this"]').count(), 15000), "the quote was not marked");
	const over = await app.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.href, { x: web[1].box.left + 20, y: web[1].box.top + web[1].box.height / 2 });

	assert.equal(over, "https://example.com/quoted", "the highlight covers the link");
	for (const [x, y, number, top] of [[100, 700, 3, 400], [100, 676, 5, 600], [510, 30, 6, 792]]) {
		await app.scrollTo(0);
		await app.page.waitForTimeout(100);
		const at = await app.look(1);

		if (y < 100) await app.scrollTo(500);
		const now = y < 100 ? await app.look(1) : at;

		await app.page.mouse.click(now.left + x * k, now.top + (792 - y) * k);
		assert(await waitFor(async () => { const sheet = await app.look(number); const line = sheet.top + (792 - top) * k; return line > -6 && line < 80; }, 3000), `link to page ${number}: ` + JSON.stringify(await app.look(number)));
	}
});

for (const [hash, number, top] of [["#page=4", 4, 792], ["#nameddest=methods", 5, 600], ["#methods", 5, 600]]) test(`an address with ${hash} opens there`, OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(7), { names: { methods: [5, 600] } }), { hash });

	await app.opened();
	const sheet = await app.look(number);

	near(sheet.top + (792 - top) * sheet.width / 612, 12, 24, "the line it names");
	assert(await waitFor(async () => (await app.look(number)).ink), "the page it names was not drawn");
});

test("a new page in the address leads there", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(6)));

	await app.opened();
	await app.page.evaluate(() => { location.hash = "#page=4"; });
	assert(await waitFor(async () => Math.abs((await app.look(4)).top) < 30, 3000), JSON.stringify(await app.look(4)));
});

test("a right click leaves the links alone", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ lines: ["Read on page two"], links: [{ rect: [70, 700, 200, 740], page: 2 }] }, { lines: ["Page 2"] }]));
	const link = app.page.locator(".page > a").first();

	await app.opened();
	await link.waitFor();
	for (const press of [{ button: 2 }, { button: 0, ctrlKey: true }]) {
		await app.page.locator(".textLayer span").first().dispatchEvent("pointerdown", { bubbles: true, ...press });
		assert.equal(await link.evaluate((node) => getComputedStyle(node).pointerEvents), "auto", JSON.stringify(press));
	}
	await link.click();
	assert(await waitFor(async () => Math.abs((await app.look(2)).top) < 30, 3000), "the link leads nowhere");
});

test("the wheel zooms around the pointer and the keys go back, without losing text or place", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(6, (page) => [`Page ${page}`, `a line that ends in the middle, at marker${page}`])), { surface: { ...DESKTOP, scale: 2 } });

	await app.opened();
	await app.page.evaluate(() => { document.querySelector(".textLayer span").dataset.kept = "yes"; });
	await app.scrollTo(700);
	const zoomIn = async () => {
		const from = (await app.look(2)).width;

		await app.page.keyboard.down("Control");
		for (const size of [1.24, 1.55]) {
			await app.page.mouse.wheel(0, -100);
			assert(await waitFor(async () => (await app.look(2)).width > from * size), "nothing got bigger");
		}
		await app.page.keyboard.up("Control");
		await app.page.waitForTimeout(250);
	};
	const small = await app.word("marker2");

	// Only a page wider than the window can keep every spot under the pointer.
	await app.page.mouse.move(small.left, small.top);
	await zoomIn();
	const before = await app.word("marker2");

	assert(before.top > 0 && before.top < 860, JSON.stringify(before));
	await app.page.mouse.move(before.left, before.top);
	await zoomIn();
	const after = await app.word("marker2");

	near(after.left, before.left, 5, "the word under the pointer, across");
	near(after.top, before.top, 5, "the word under the pointer, down");
	assert.equal(await app.page.locator('[data-kept="yes"]').count(), 1, "the text was built again");
	assert(await waitFor(async () => Math.abs((await app.look(2)).density - 2) < 0.05), "the bigger page is not sharp: " + (await app.look(2)).density);
	await app.page.keyboard.press(COMMAND + "+0");
	assert(await waitFor(async () => Math.abs((await app.look(2)).width - 816) < 2), JSON.stringify(await app.look(2)));
	await app.page.keyboard.press(COMMAND + "+Equal");
	assert(await waitFor(async () => Math.abs((await app.look(2)).width - 816 * 1.2) < 3), JSON.stringify(await app.look(2)));
});

test("zooming out of a sheet as big as a wall makes it smaller", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ size: [9000, 6000], top: 5000, lines: ["A plan"] }]));

	await app.opened();
	const { width } = await app.look(1);

	assert(width <= 1280, `it opened ${width} wide`);
	await app.page.keyboard.press(COMMAND + "+Minus");
	await app.page.waitForTimeout(400);
	assert((await app.look(1)).width <= width + 1, `it grew from ${width} to ${(await app.look(1)).width}`);
	await app.page.keyboard.press(COMMAND + "+Equal");
	assert(await waitFor(async () => (await app.look(1)).width > width * 1.1), "zooming in does nothing any more");
});

test("a window moved to a sharper screen gets sharper pages", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { before: (page) => page.addInitScript(() => {
		const ask = window.matchMedia, asked = [];
		let density = 1;

		Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => density });
		window.matchMedia = (query) => {
			if (!/resolution/.test(query)) return ask.call(window, query);
			const list = new EventTarget();

			asked.push({ query, list });
			return list;
		};
		window.moveToScreen = (next) => {
			const before = `(resolution: ${density}dppx)`;

			density = next;
			for (const { query, list } of asked.splice(0)) if (query === before) list.dispatchEvent(new Event("change"));
		};
	}) });

	await app.opened();
	near((await app.look(1)).density, 1, 0.05, "the first screen");
	for (const density of [2, 3, 1]) {
		await app.page.evaluate((density) => window.moveToScreen(density), density);
		assert(await waitFor(async () => Math.abs((await app.look(1)).density - density) < 0.05, 3000), `on a screen with ${density} dots per pixel: ${(await app.look(1)).density}`);
	}
});

test("a page too big for one picture is still sharp where one looks", OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ size: [612, 792], lines: ["Tiny print"] }]), { surface: { ...DESKTOP, scale: 2 } });

	await app.opened();
	const word = await app.word("Tiny");

	await app.page.mouse.move(word.left + 2, word.top + 2);
	await app.page.keyboard.down("Control");
	for (let turn = 0; turn < 12; turn += 1) { await app.page.mouse.wheel(0, -60); await app.page.waitForTimeout(20); }
	await app.page.keyboard.up("Control");
	assert(await waitFor(() => app.page.evaluate(() => {
		const sheet = document.querySelector(".page"), box = sheet.getBoundingClientRect();

		return box.width > 3500 && [...sheet.querySelectorAll("canvas")].some((canvas) => { const at = canvas.getBoundingClientRect(); return at.left <= 1 + Math.max(0, box.left) && at.right >= Math.min(innerWidth - 20, box.right) - 1 && canvas.width / at.width > 1.95; });
	})), JSON.stringify(await app.page.evaluate(() => [...document.querySelectorAll(".page canvas")].map((canvas) => [canvas.width, canvas.getBoundingClientRect().toJSON()]))));
	assert(await app.page.evaluate(() => [...document.querySelectorAll(".page canvas")].every(({ width, height }) => width * height < 34e6)), "a picture takes too much memory");
});

test("the reading keys work again after the Sidebar was used", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(6)));

	await app.opened();
	await app.page.evaluate(() => { document.activeElement?.blur(); });
	assert.equal(await app.page.evaluate(() => document.activeElement === document.body), true);
	await app.page.keyboard.press("PageDown");
	assert(await waitFor(async () => (await app.place()).top > 300, 2000), "Page Down did nothing");
});

test("the reading keys still work after the Backchannel button was moved aside", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(6)));
	const { page } = app;
	const place = () => page.locator("body > button").first().boundingBox();

	await app.opened();
	const { x, y, width, height } = await place();

	await page.mouse.move(x + width / 2, y + height / 2);
	await page.mouse.down();
	await page.mouse.move(x + width / 2 - 200, y + height / 2 + 300, { steps: 8 });
	await page.mouse.up();
	assert(await waitFor(async () => Math.abs((await place()).y - y) > 100, 2000), "the button was not moved");
	await page.keyboard.press("PageDown");
	assert(await waitFor(async () => (await app.place()).top > 300, 2000), "Page Down did nothing");
});

test("after a click in the Sidebar the reading keys move its comments, after one on the PDF the pages", OPTIONS, async (t) => {
	COMMENT_TEXT.set(920000, Array.from({ length: 40 }, () => "A long comment that fills the Sidebar.").join("<p>"));
	const app = await open(t, makePDF(paper(6)), { story: true, settings: { sidebarMode: "auto", autoOpenSidebar: true } });
	const comment = app.page.locator(".comment[data-comment-id]").first();

	await app.opened();
	await comment.waitFor();
	await comment.getByText("A long comment that fills the Sidebar.").nth(3).click();
	const { y } = await comment.boundingBox(), { top } = await app.place();

	await app.page.keyboard.press("PageDown");
	assert(await waitFor(async () => (await comment.boundingBox()).y < y - 100, 2500), "the comments did not move");
	assert.equal((await app.place()).top, top, "the PDF moved");
	await app.page.mouse.click(300, 500);
	await app.page.keyboard.press("PageDown");
	assert(await waitFor(async () => (await app.place()).top > top + 300, 2500), "the PDF did not move");
});

test("after a press in the Sidebar where nothing scrolls the reading keys still move the PDF", OPTIONS, async (t) => {
	COMMENT_TEXT.set(920000, Array.from({ length: 40 }, () => "A long comment that fills the Sidebar.").join("<p>"));
	const app = await open(t, makePDF(paper(12)), { story: true, settings: { sidebarMode: "auto", autoOpenSidebar: true } });
	const { page } = app, { mouse } = page;
	const comment = page.locator(".comment[data-comment-id]").first();
	const presses = {
		"the empty part of the header": async () => { const { x, y, width } = await page.locator("#panel > header").first().boundingBox(); await mouse.click(x + width * .45, y + 6); },
		"the edge that makes it wider": async () => { const { x, width } = await page.locator("#resize-handle").first().boundingBox(); await mouse.move(x + width / 2, 500); await mouse.down(); await mouse.move(x - 60, 500, { steps: 5 }); await mouse.up(); },
		"the tab of the discussion": () => page.locator("#discussion-comments").first().click(),
	};

	await app.opened();
	await comment.waitFor();
	for (const [name, press] of Object.entries(presses)) {
		await mouse.click(300, 500);
		const top = await app.restAt(1000), { y } = await comment.boundingBox();

		await press();
		await page.waitForTimeout(100);
		await page.keyboard.press("PageDown");
		assert(await waitFor(async () => (await app.place()).top > top + 300, 2000), `${name}: the PDF did not move`);
		assert.equal((await comment.boundingBox()).y, y, `${name}: the comments moved`);
	}
	const top = await app.restAt(2000), orders = page.locator("#sidebar-discussion-sort [role=menuitemradio]");

	await page.locator("#sidebar-discussion-sort button").first().click();

	assert(await waitFor(() => orders.first().isVisible(), 2000), "the menu did not open");
	await page.keyboard.press("ArrowDown");
	await page.waitForTimeout(500);
	assert.equal((await app.place()).top, top, "a key meant for the menu moved the PDF");
	assert.equal(await orders.first().isVisible(), true, "a key closed the menu");
	await page.keyboard.press("Escape");
	assert.deepEqual(app.errors, []);
});

test("with the focus on a button of the Sidebar the reading keys move what surrounds it, else the PDF", OPTIONS, async (t) => {
	COMMENT_TEXT.set(920000, Array.from({ length: 40 }, () => "A long comment that fills the Sidebar.").join("<p>"));
	const app = await open(t, makePDF(paper(12)), { story: true, settings: { sidebarMode: "auto", autoOpenSidebar: true } });
	const { page } = app, { keyboard, mouse } = page;
	const comment = page.locator(".comment[data-comment-id]").first();
	const more = page.locator("#sidebar-more");
	const toTheEnd = process.platform === "darwin" ? "Meta+ArrowDown" : ENGINE === "chromium" ? "Control+End" : "End";
	const starts = {
		"a menu was opened and closed with Escape": async () => {
			await more.click();
			assert(await waitFor(async () => await more.getAttribute("aria-expanded") === "true", 2000), "the menu did not open");
			await keyboard.press("Escape");
			assert(await waitFor(async () => await more.getAttribute("aria-expanded") === "false", 2000), "the menu did not close");
		},
		"a menu was opened and closed with its button": async () => { await more.click(); await page.waitForTimeout(150); await more.click(); await page.waitForTimeout(150); },
		"a button has the focus by itself": () => more.focus(),
		"a press on the header": async () => { const { x, y, width } = await page.locator("#panel > header").first().boundingBox(); await mouse.click(x + width * .45, y + 6); },
	};

	await app.opened();
	await comment.waitFor();
	for (const [name, start] of Object.entries(starts)) for (const key of ["PageDown", toTheEnd]) {
		await mouse.click(300, 500);
		await app.restAt(1000);
		await start();
		await keyboard.press(key);
		assert(await waitFor(async () => (await app.place()).top > (key === "PageDown" ? 1300 : 5000), 3000), `${name}: ${key} did not move the PDF`);
	}

	await mouse.click(300, 500);
	await app.restAt(1000);
	const { y } = await comment.boundingBox();

	await comment.locator(".comment-more").focus();
	await keyboard.press("PageDown");
	assert(await waitFor(async () => (await comment.boundingBox()).y < y - 200, 2000), "the comments did not move");
	assert.equal((await app.place()).top, 1000, "the PDF moved instead of the comments around the focus");
	assert.deepEqual(app.errors, []);
});

for (const [name, surface, options] of [["a phone", PHONE, IN_SAFARI], ["a desktop", { viewport: { width: 402, height: 714 } }, OPTIONS]]) test(`a window that changes its width keeps the page one was on: ${name}`, options, async (t) => {
	const app = await open(t, makePDF(paper(12)), { surface: { ...surface, scale: 2 }, height: 6000 });

	await app.opened();
	await app.scrollTo(2650);
	const share = async () => { const sheet = await app.look(6); return -sheet.top / sheet.height; };
	const before = await share();

	await app.page.setViewportSize({ width: 714, height: 402 });
	assert(await waitFor(async () => (await app.look(6)).width > 650), JSON.stringify(await app.look(6)));
	near(await share(), before, 0.05, "how far page 6 was read");
});

// -------------------------
// The browser's own viewer
// -------------------------

// Who has the keyboard: the page, Safari's find bar (the window stays active) or a dialog (it does not).
const keyboardIn = (page) => (place) => page.evaluate((place) => {
	const had = document.hasFocus(), has = place === "page";
	const window_ = document.querySelector("#window") || document.head.appendChild(Object.assign(document.createElement("style"), { id: "window" }));

	window_.textContent = `.hnewhere-pdf-window::-webkit-scrollbar { width: ${place === "dialog" ? 20 : 10}px !important; }`;
	document.hasFocus = () => has;
	if (had !== has) window.dispatchEvent(new Event(has ? "focus" : "blur"));
}, place);

test("a search looks only at our text, and printing still prints the PDF: Safari", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF(paper(3)));
	const embed = () => app.page.evaluate(() => getComputedStyle(document.querySelector("embed")).display);
	const frame = () => app.page.locator("iframe[src^='blob:']").count();
	const keyboard = keyboardIn(app.page);

	await app.opened();
	await keyboard("find bar");
	await keyboard("page");
	await app.page.keyboard.press(COMMAND + "+p");
	assert.deepEqual([await frame(), await embed()], [0, "block"], "printing works by itself until someone searches");
	await app.page.keyboard.press(COMMAND + "+f");
	assert.equal(await embed(), "none", "Find would look into the hidden viewer");
	await keyboard("find bar");
	await app.page.waitForTimeout(2300);
	assert.equal(await embed(), "none", "the find bar is still open");
	await keyboard("page");
	assert.deepEqual([await embed(), await app.native()], ["block", false], "the find bar is closed: the menu can print again");
	await keyboard("find bar");
	assert.equal(await embed(), "none", "back in the find bar");
	await keyboard("page");
	await app.page.keyboard.press(COMMAND + "+g");
	assert.equal(await embed(), "none", "the next match, without the find bar");
	assert(await waitFor(async () => await embed() === "block", 4000), "the menu cannot print");
	await app.page.evaluate(() => window.addEventListener("keydown", (event) => { if (event.key === "p") window.leftToSafari = !event.defaultPrevented; }));
	await app.page.keyboard.press(COMMAND + "+g");
	await app.page.keyboard.press(COMMAND + "+p");
	assert.deepEqual([await embed(), await frame(), await app.page.evaluate(() => window.leftToSafari)], ["block", 0, true], "Safari has nothing to print right after a search");
	await app.page.keyboard.press(COMMAND + "+g");
	assert.equal(await embed(), "none", "the next search looks into the hidden viewer");
});

test("a dialog that takes the keyboard after a search leaves the PDF there for Safari to print", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF(paper(3)));
	const embed = () => app.page.evaluate(() => getComputedStyle(document.querySelector("embed")).display);
	const keyboard = keyboardIn(app.page);

	await app.opened();
	await keyboard("page");
	await app.page.keyboard.press(COMMAND + "+f");
	await keyboard("find bar");
	assert.equal(await embed(), "none", "Find would look into the hidden viewer");
	await keyboard("dialog");
	assert(await waitFor(async () => await embed() === "block", 1000), "opened from the find bar, the dialog would print our page");
	await keyboard("find bar");
	await app.page.waitForTimeout(400);
	assert.equal(await embed(), "block", "the PDF left while the print was starting");
	assert(await waitFor(async () => await embed() === "none", 3000), "back in the find bar, Find would look into the hidden viewer");
	await keyboard("page");
	assert.equal(await embed(), "block", "the find bar is closed: the menu can print again");
	await app.page.evaluate(() => {
		window.restarts = 0;
		new MutationObserver((changes) => { window.restarts += changes.length; }).observe(document.querySelector("embed"), { attributes: true });
	});
	await keyboard("dialog");
	assert.equal(await embed(), "block", "opened from the page, the dialog would print our page");
	await app.page.waitForTimeout(2300);
	assert.equal(await embed(), "block", "the dialog stays open for a while");
	await keyboard("page");
	assert.equal(await embed(), "block", "the pages are drawn the moment the dialog closes");
	assert.equal(await app.page.evaluate(() => window.restarts), 0, "Safari starts its viewer again in the middle of a print");
	await keyboard("find bar");
	assert.equal(await embed(), "none", "a click into the find bar that is still open");
	assert.deepEqual(app.errors, []);
});

test("on a phone Safari keeps its viewer to share, save and print the PDF, and a search looks only there", IN_SAFARI, async (t) => {
	const app = await open(t, makePDF(paper(3)), { surface: PHONE });
	const state = () => app.page.evaluate(() => [getComputedStyle(document.querySelector("embed")).display, getComputedStyle(document.querySelector("embed")).visibility, getComputedStyle(document.querySelector(".textLayer span")).visibility]);
	const say = (name, { focus = false, height = 714 } = {}) => app.page.evaluate(([name, focus, height]) => {
		document.hasFocus = () => focus;
		Object.defineProperty(visualViewport, "height", { configurable: true, get: () => height });
		(name === "resize" ? visualViewport : window).dispatchEvent(new Event(name));
	}, [name, focus, height]);

	await app.opened();
	for (const [what, step, words] of [
		["to begin with", null, "visible"],
		["Find opens", ["blur"], "hidden"],
		["with its keyboard", ["resize", { height: 447 }], "hidden"],
		["a finger moves the page meanwhile", ["touchstart", { height: 447 }], "hidden"],
		["Find is closed", ["resize"], "visible"],
		["and opened again", ["resize", { height: 447 }], "hidden"],
		["the page is touched after Find", ["touchstart"], "visible"],
		["a comment is written in the Sidebar", ["blur", { focus: true }], "visible"],
		["with its keyboard", ["resize", { focus: true, height: 447 }], "visible"],
	]) {
		if (step) await say(...step);
		assert.deepEqual(await state(), ["block", "hidden", words], what);
	}
});

test("a search looks only at our text, and printing still prints the PDF: Chrome", IN_CHROME, async (t) => {
	const app = await open(t, makePDF(paper(3)));

	await app.opened();
	assert(await waitFor(() => app.page.locator("body > button").count()));
	await app.page.evaluate(() => { window.oldBody = document.body; });
	await app.page.keyboard.press(COMMAND + "+f");
	assert.deepEqual(await app.page.evaluate(() => [window.oldBody.isConnected, document.body !== window.oldBody, Boolean(document.querySelector("body > button")), getComputedStyle(document.body).visibility]), [false, true, true, "visible"]);
	await app.page.keyboard.press(COMMAND + "+p");
	assert(await waitFor(() => app.page.locator("iframe[src^='blob:']").count()), "nothing to print from");
	await app.page.keyboard.press(COMMAND + "+g");
	assert.equal(await app.page.locator("iframe[src^='blob:']").count(), 0, "Find would look into the frame made for printing");
});

test("printing twice in a row after a search makes one copy", IN_CHROME, async (t) => {
	const app = await open(t, makePDF(paper(3)));

	await app.opened();
	await app.page.keyboard.press(COMMAND + "+f");
	await app.page.evaluate((command) => {
		for (let press = 0; press < 2; press += 1) window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", [command.toLowerCase() + "Key"]: true, bubbles: true, cancelable: true }));
	}, COMMAND === "Meta" ? "meta" : "ctrl");
	await app.page.waitForTimeout(800);
	assert.equal(await app.page.locator("iframe[src^='blob:']").count(), 1);
});

test("a search leaves the Sidebar as it was, with a comment in the making", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { surface: { viewport: { width: 1280, height: 480 } }, story: true,
		settings: { sidebarMode: "auto", autoOpenSidebar: true }, values: { "HNewhere:source_account:hn": "signed-in" } });
	const { page } = app;
	const last = page.locator(".comment[data-comment-id]").last();
	const field = async () => (await sidebarComposer(page)).locator('.composer-text[contenteditable="true"][data-placeholder*="comment"]');

	await app.opened();
	await last.waitFor();
	await (await field()).click();
	await page.keyboard.type("Half a comment");
	await page.mouse.click(300, 240);
	await page.waitForTimeout(400);
	await last.evaluate((comment) => comment.scrollIntoView());
	const { y } = await last.boundingBox();

	assert(y < 400, `the comments cannot be scrolled: ${y}`);
	await page.keyboard.press(COMMAND + "+f");
	await page.waitForTimeout(500);
	near((await last.boundingBox()).y, y, 2, "the place in the comments");
	await (await field()).click();
	await page.keyboard.press("ControlOrMeta+ArrowRight");
	await page.keyboard.press("End");
	await page.keyboard.type(", and its end");
	assert.equal(await (await field()).textContent(), "Half a comment, and its end");
	assert.deepEqual(app.errors, []);
});

test("printed by the menu after a search, only the pages are on paper", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)));

	await app.opened();
	assert(await waitFor(() => app.page.locator("body > button").count()));
	await app.page.keyboard.press(COMMAND + "+f");
	await app.page.emulateMedia({ media: "print" });
	assert.deepEqual(await app.page.evaluate(() => [...document.documentElement.children].filter((node) => node.getClientRects().length).map((node) => node.getAttribute("data-hnewhere-pdf-reader") || node.outerHTML.slice(0, 80))), ["window"]);
	assert.equal(await app.page.evaluate(() => Math.round(document.querySelector(".page").getBoundingClientRect().top)), 0);
});

test("closing the viewer brings back the browser's own and ends its work", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true });

	await app.opened();
	assert.equal(app.page.workers().length, 1);
	await app.page.locator("body > button").first().click();
	await app.page.locator("#sidebar-more").click();
	await app.page.getByRole("menuitem", { name: /^Disable/ }).first().click();
	await app.page.getByRole("menuitem", { name: "Close the PDF reader" }).click();
	assert(await waitFor(() => app.page.locator(HOST).count().then((count) => !count)));
	assert.equal(await app.native(), true);
	assert(await waitFor(() => app.page.workers().length === 0), "pdf.js is still working");
	assert.equal(await app.page.locator("iframe").count(), 0, "the frame for the fonts is still there");
	await app.page.keyboard.press(COMMAND + "+f");
	await app.page.keyboard.press(COMMAND + "+p");
	await app.page.waitForTimeout(300);
	assert.deepEqual([await app.native(), await app.page.locator("iframe").count(), await app.page.locator("[data-hnewhere-pdf-native]").count()], [true, 0, 0], "the keys still work for the closed viewer");
	await app.page.evaluate(() => history.pushState(null, "", location.pathname + "?again"));
	await app.page.waitForTimeout(1500);
	assert.equal(await app.page.locator(HOST).count(), 0, "it opened again");
});

test("closed after a search, the PDF is still there, and opened again it prints the PDF: Chrome", IN_CHROME, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true, before: (page) => page.addInitScript(() => {
		const { createObjectURL, revokeObjectURL } = URL;

		window.copies = new Set();
		URL.createObjectURL = (blob) => { const address = createObjectURL.call(URL, blob); if (blob.type === "application/pdf") window.copies.add(address); return address; };
		URL.revokeObjectURL = (address) => { window.copies.delete(address); return revokeObjectURL.call(URL, address); };
	}) });
	const files = () => app.page.evaluate(() => [...document.querySelectorAll("iframe[src^='blob:']")].map((frame) => frame.getBoundingClientRect().height > 500 && getComputedStyle(frame).opacity === "1"));
	const disable = async (choice) => {
		await app.page.locator("#sidebar-more").click();
		await app.page.getByRole("menuitem", { name: /^Disable/ }).first().click();
		await app.page.getByRole("menuitem", { name: choice }).click();
		assert(await waitFor(() => app.page.locator(HOST).count().then((count) => !count)));
	};

	await app.opened();
	await app.page.keyboard.press(COMMAND + "+f");
	await app.page.locator("body > button").first().click();
	await disable("Disable on this page only");
	assert(await waitFor(async () => (await files()).includes(true)), "nothing is left to read");
	await app.page.getByText("undo", { exact: true }).click();
	assert(await waitFor(() => app.page.locator(HOST).count()), "it did not open again");
	assert(await waitFor(async () => !(await files()).length), "the file left behind is still under it");
	await app.page.keyboard.press(COMMAND + "+p");
	assert(await waitFor(async () => (await files()).length === 1), "the PDF is not printed");
	await app.page.locator("#sidebar-more").or(app.page.locator("body > button")).first().waitFor();
	if (!await app.page.locator("#sidebar-more").isVisible()) await app.page.locator("body > button").first().click();
	await disable("Close the PDF reader");
	assert(await waitFor(async () => JSON.stringify(await files()) === "[true]"), "nothing is left to read the second time");
	assert.deepEqual(await app.page.evaluate(() => [...window.copies]), await app.page.evaluate(() => [...document.querySelectorAll("iframe[src^='blob:']")].map(({ src }) => src)), "copies of the file nobody sees any more are kept");
});

test("a PDF whose text cannot be read stays with the browser", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { before: (page) => page.addInitScript(() => {
		const getReader = ReadableStream.prototype.getReader;

		ReadableStream.prototype.getReader = function (...options) {
			const reader = getReader.apply(this, options), read = reader.read.bind(reader);

			reader.read = () => read().then((step) => { if (step.value?.styles && step.value.items.length) throw new TypeError("this browser cannot read it"); return step; });
			return reader;
		};
	}) });

	await app.left();
});

test("when the browser cannot draw any more the PDF goes back to it", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(12)));

	await app.opened();
	await app.page.evaluate(() => { for (const { HTMLCanvasElement } of [window, document.querySelector("html > iframe[hidden]").contentWindow]) HTMLCanvasElement.prototype.getContext = () => null; });
	await app.scrollTo(8600);
	assert(await waitFor(() => app.page.locator(HOST).count().then((count) => !count)), "the page stays empty");
	assert.equal(await app.native(), true);
});

test("switching Backchannel off on a page gives its PDF back", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true });

	await app.opened();
	await app.page.locator("body > button").first().click();
	await app.page.locator("#sidebar-more").click();
	await app.page.getByRole("menuitem", { name: /^Disable/ }).first().click();
	await app.page.locator('[data-hide-scope="page"]').click();
	assert(await waitFor(() => app.page.locator(HOST).count().then((count) => !count)), "the enhanced viewer stayed");
	assert.equal(await app.native(), true);
});

test("closed after a search, the page still prints", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true });

	await app.opened();
	await app.page.keyboard.press(COMMAND + "+f");
	await app.page.locator("body > button").first().click();
	await app.page.locator("#sidebar-more").click();
	await app.page.getByRole("menuitem", { name: /^Disable/ }).first().click();
	await app.page.locator('[data-hide-scope="page"]').click();
	assert(await waitFor(async () => !(await app.page.locator(HOST).count())), "the enhanced viewer stayed");
	await app.page.emulateMedia({ media: "print" });
	assert.notEqual(await app.page.evaluate(() => getComputedStyle(document.body).display), "none", "the paper would be blank");
	assert.equal(await app.page.locator("[data-hnewhere-pdf-native]").count(), 0);
});

for (const [setting, name] of [["Enhanced PDF support", "Enhanced PDF support"], ["Annotations on websites", "the annotations it is for"]]) test(`switching ${name} off gives the PDF back at once, and on brings the viewer`, OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3), GRADUAL), { story: true, punctual: true });
	const { page } = app;
	const box = page.getByRole("checkbox", { name: setting, exact: true });

	await app.opened();
	await page.waitForTimeout(2600);
	await page.locator("body > button").first().click();
	await page.locator("#sidebar-more").click();
	await page.getByRole("menuitem", { name: /^Settings/ }).click();
	await page.locator('[data-settings-section="sidebar"]').click();
	await box.uncheck();
	assert(await waitFor(async () => !(await page.locator(HOST).count()), 3000), "the enhanced viewer stayed");
	assert.equal(await app.native(), true);
	await box.check();
	assert(await waitFor(() => page.locator(HOST + " .page canvas").count(), 6000), "the enhanced viewer did not come");
	assert.equal(await app.native(), false);
	assert(await box.isVisible(), "Settings closed");
	assert.deepEqual(app.errors, []);
});

test("once closed for a PDF, the viewer does not come back with a setting that is only about Reader", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true });
	const { page } = app;

	await app.opened();
	await page.locator("body > button").first().click();
	await page.locator("#sidebar-more").click();
	await page.getByRole("menuitem", { name: /^Disable/ }).first().click();
	await page.getByRole("menuitem", { name: "Close the PDF reader" }).click();
	assert(await waitFor(async () => !(await page.locator(HOST).count())), "the enhanced viewer stayed");
	await page.locator("#sidebar-more").click();
	await page.getByRole("menuitem", { name: /^Settings/ }).click();
	await page.locator('[data-settings-section="general"]').click();
	for (const on of [false, true]) {
		await page.locator("#setting-annotations").setChecked(on, { force: true });
		await page.waitForTimeout(1200);
		assert.deepEqual([await page.locator(HOST).count(), await app.native()], [0, true], `it came back with Annotations in Reader ${on ? "on" : "off"}`);
	}
	await page.locator('[data-settings-section="sidebar"]').click();
	await page.getByRole("checkbox", { name: "Enhanced PDF support", exact: true }).uncheck();
	await page.getByRole("checkbox", { name: "Enhanced PDF support", exact: true }).check();
	assert(await waitFor(() => page.locator(HOST + " .page canvas").count(), 6000), "its own switch does not bring it back");
});

test("switching the Sidebar off gives the PDF back", OPTIONS, async (t) => {
	const app = await open(t, makePDF(paper(3)), { story: true });
	const { page } = app;

	await app.opened();
	await page.locator("body > button").first().click();
	await page.locator("#sidebar-more").click();
	await page.getByRole("menuitem", { name: /^Settings/ }).click();
	await page.locator('[data-settings-section="sidebar"]').click();
	await page.locator("#setting-sidebar-enabled").uncheck({ force: true });
	await page.locator(".settings-panel.sidebar-off").waitFor();
	await page.waitForTimeout(300);
	await page.keyboard.press("Escape");
	assert(await waitFor(async () => !(await page.locator("[data-hnewhere-sidebar]").count()), 3000), "the Sidebar stayed");
	assert.equal(await page.locator(HOST).count(), 0, "the enhanced viewer stayed");
	assert.equal(await app.native(), true);
});

// -------------------------
// Highlights
// -------------------------

const ARRIVALS = { comments: "comments arrive before the pages", pages: "comments arrive after the pages", aside: "comments arrive while the phone shows something else" };

for (const [when, name] of Object.entries(ARRIVALS)) test(`quotes are marked when ${name}`, when === "aside" ? IN_SAFARI : OPTIONS, async (t) => {
	const quote = "attention is a resource that every reader spends";

	COMMENT_TEXT.set(920000, `&gt; ${quote}<p>True.`);
	const app = await open(t, makePDF(paper(3, (page) => page === 2 ? ["Page 2", quote] : [`Page ${page}`])), { story: true,
		surface: when === "aside" ? PHONE : DESKTOP, hold: when === "comments" ? 2500 : 0,
		settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto" },
		before: (page) => page.addInitScript((wait) => {
			const ask = window.__gmXHR;

			window.__gmXHR = async (request) => {
				if (/algolia|firebaseio/.test(request.url)) await new Promise((resolve) => setTimeout(resolve, wait));
				return ask(request);
			};
		}, when === "comments" ? 0 : 900) });

	await app.opened();
	if (when === "aside") await app.page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
	assert(await waitFor(() => app.page.locator('[title="Show the comments quoting this"]').count(), 15000), "the quote was not marked");
});

const LINES = ["Words worth quoting are seldom as short as a line of print,", "so a quotation only counts as marked once all of it is, includ-", "ing whatever stands on either side of a line end."];
const WHOLE = LINES.join(" ").replace("includ- ing", "including");

test("a quote is marked over all its lines, broken words too", OPTIONS, async (t) => {
	COMMENT_TEXT.set(920000, `&gt; ${WHOLE}<p>True.`);
	const app = await open(t, makePDF(paper(3, (page) => page === 2 ? ["Before it there is something else", ...LINES, "And after it too"] : [`Page ${page}`])), { story: true,
		settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto", autoOpenSidebar: true } });

	const marks = () => app.page.evaluate(() => [...document.querySelectorAll('[title="Show the comments quoting this"]')].map((mark) => mark.getBoundingClientRect().toJSON()));

	await app.opened();
	await waitFor(async () => (await marks()).length >= LINES.length, 6000);
	for (const line of LINES) {
		const words = await app.word(line), over = (await marks()).filter((mark) => Math.abs(mark.top + mark.height / 2 - words.top - words.height / 2) < 6);

		assert(over.length, `nothing is marked in "${line}": ${JSON.stringify(await marks())}`);
		near(Math.min(...over.map(({ left }) => left)), words.left, 6, `the start of the mark in "${line}"`);
		near(Math.max(...over.map(({ right }) => right)), words.left + words.width, 6, `the end of the mark in "${line}"`);
	}
	assert.equal(await app.page.locator(".comment [data-hnewhere-quote-link='1']").first().textContent(), WHOLE.slice(0, -1), "the quote in the comment leads nowhere");
	assert.deepEqual(app.errors, []);
});

const PASSAGE = ["The first sentence of the passage is long enough to be", "found on its own. The second sentence of the passage is", "also long enough for that. The third sentence ends the", "passage that somebody quotes in a comment."];
const SENTENCES = PASSAGE.join(" ").split(/(?<=\.) /);

for (const [name, comments] of [["one comment", [SENTENCES.join(" ")]], ["two comments, each with a part of it", [SENTENCES.slice(0, 2).join(" "), SENTENCES.slice(1).join(" ")]]]) test(`a passage of several sentences is marked once and lights up whole: quoted by ${name}`, OPTIONS, async (t) => {
	comments.forEach((quote, at) => COMMENT_TEXT.set(920000 + at, `&gt; ${quote}<p>True.`));
	const app = await open(t, makePDF([{ lines: ["Before it there is something else", ...PASSAGE, "And after it too"] }]), { story: true,
		settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto", autoOpenSidebar: true } });
	const over = (selector) => app.page.evaluate(({ selector, lines }) => {
		const marks = [...document.querySelectorAll(selector)].filter((mark) => getComputedStyle(mark.parentElement).opacity !== "0").map((mark) => mark.getBoundingClientRect());

		return lines.map((line) => {
			const words = [...document.querySelectorAll(".textLayer span")].find((span) => span.textContent === line).getBoundingClientRect(), middle = words.top + words.height / 2;

			return marks.filter((mark) => mark.top < middle && mark.bottom > middle).length;
		});
	}, { selector, lines: PASSAGE });
	const marks = () => over('[title="Show the comments quoting this"]');

	await app.opened();
	await waitFor(async () => (await marks()).every(Boolean), 8000);
	assert.deepEqual(await marks(), [1, 1, 1, 1], "marks on each line");
	for (const line of PASSAGE) {
		const words = await app.word(line.slice(0, 20));

		await app.page.mouse.move(words.left + 40, words.top + words.height / 2);
		assert(await waitFor(async () => (await over("[data-hnewhere-annotation-overlay] > :nth-child(3) > *")).every(Boolean), 2000), `pointing at "${line}" lights only ${JSON.stringify(await over("[data-hnewhere-annotation-overlay] > :nth-child(3) > *"))}`);
		await app.page.mouse.move(5, 5);
		await waitFor(async () => !(await over("[data-hnewhere-annotation-overlay] > :nth-child(3) > *")).some(Boolean), 2000);
	}
	const words = await app.word(PASSAGE[1].slice(0, 20));

	await app.page.mouse.click(words.left + 40, words.top + words.height / 2);
	const shown = app.page.locator(".comment[data-comment-id]:not(.comment-filter-hidden)");

	assert(await waitFor(async () => (await shown.count()) === comments.length, 3000), `${await shown.count()} comments are shown for it instead of ${comments.length}`);
	assert.equal((await app.page.locator("#filter-banner-quote").innerText()).replace(/\.$/, ""), SENTENCES.join(" ").slice(0, -1), "the passage named above them");
	assert.deepEqual(app.errors, []);
});

const TWICE = "the same sentence stands twice in this paper";
const COPIES = { first: { prefix: "First of all ", suffix: " at the top" }, second: { prefix: "And later on ", suffix: " at the end" } };

for (const [which, near] of Object.entries(COPIES)) test(`of two copies on one page the ${which} is marked when the note says so`, OPTIONS, async (t) => {
	const app = await open(t, makePDF([{ lines: ["Before both", `First of all ${TWICE} at the top`, "Something else entirely", "And later on the same sentence", "stands twice in this paper at the end", "After both"] }]), { story: true,
		settings: { sources: { hn: true, hypothesis: true }, annotationsWhenSidebarClosed: true, sidebarMode: "auto", autoOpenSidebar: true },
		responses: [{ match: (url) => /api\.hypothes\.is/.test(url), json: { total: 1, rows: [{ id: "note", text: "A remark", uri: ADDRESS, created: "2026-12-01T10:00:00Z", updated: "2026-12-01T10:00:00Z", user: "acct:reader@hypothes.is", permissions: { read: ["group:__world__"] }, target: [{ source: ADDRESS, selector: [{ type: "TextQuoteSelector", exact: TWICE, ...near }] }] }] } }] });
	const marked = () => app.page.evaluate(() => [...document.querySelectorAll("[data-hnewhere-annotation-overlay] [title]")].map((mark) => {
		const box = mark.getBoundingClientRect(), middle = box.top + box.height / 2;

		return [...document.querySelectorAll(".textLayer span")].find((span) => { const words = span.getBoundingClientRect(); return words.top < middle && words.bottom > middle; })?.textContent.slice(0, 12);
	}));

	await app.opened();
	await waitFor(async () => (await marked()).length, 6000);
	assert.deepEqual(await marked(), which === "first" ? ["First of all"] : ["And later on", "stands twice"]);
});

test("marks once drawn stay as they are while one reads on", OPTIONS, async (t) => {
	const words = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ");
	const quote = (page) => `the ${words[page - 1]} page has a sentence that somebody quotes`;

	COMMENT_TEXT.set(920000, Array.from({ length: 12 }, (_, at) => `&gt; ${quote(at + 1)}<p>True.`).join("<p>"));
	const app = await open(t, makePDF(paper(12, (page) => [`Page ${page}`, quote(page)])), { story: true, settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto" },
		before: (page) => page.addInitScript(() => {
			window.drawings = [];
			new MutationObserver((changes) => {
				if (changes.some(({ target, addedNodes }) => addedNodes.length && target.closest?.("[data-hnewhere-annotation-overlay]"))) window.drawings.push(Math.round(performance.now()));
			}).observe(document, { childList: true, subtree: true });
		}) });
	const marks = () => app.page.locator('[title="Show the comments quoting this"]').count();

	await app.opened();
	assert(await waitFor(async () => (await marks()) === 12, 15000), `${await marks()} of 12 quotes are marked`);
	await app.page.waitForTimeout(800);
	const before = await app.page.evaluate(() => window.drawings.length);

	for (let top = 0; top < 12500; top += 500) {
		await app.scrollTo(top);
		await app.page.waitForTimeout(60);
	}
	await app.page.waitForTimeout(300);
	assert.equal((await app.pictures()).at(-1), 12, "the last page was not reached");
	assert.equal(await app.page.evaluate(() => window.drawings.length), before, "the marks were drawn again on the way");
	assert.equal(await marks(), 12);
});

test("quotes are marked on far pages, on their words, and follow a zoom", OPTIONS, async (t) => {
	const quote = "attention is a resource that every reader spends";

	COMMENT_TEXT.set(920000, `&gt; ${quote}<p>True.`);
	const file = makePDF(paper(12, (page) => page === 9 ? ["Page 9", quote] : [`Page ${page} of the paper`, "nothing to quote here"]));
	const app = await open(t, file, { story: true, settings: { annotationsWhenSidebarClosed: true, sidebarMode: "auto" } });
	const marks = () => app.page.evaluate(() => [...document.querySelectorAll('[title="Show the comments quoting this"]')].map((mark) => mark.getBoundingClientRect().toJSON()));

	await app.opened();
	assert(await waitFor(async () => (await marks()).length > 0, 15000), "the quote was not marked");
	const onWords = async () => {
		const [mark] = await marks(), words = await app.word(quote);

		return Boolean(mark && Math.abs(mark.left - words.left) < 6 && Math.abs(mark.width - words.width) < 12 && Math.abs(mark.top + mark.height / 2 - words.top - words.height / 2) < 6);
	};

	assert(await waitFor(onWords, 3000), JSON.stringify([await marks(), await app.word(quote)]));
	await app.page.keyboard.press(COMMAND + "+Equal");
	assert(await waitFor(async () => (await app.look(9)).width > 900));
	assert(await waitFor(onWords, 3000), "after a zoom: " + JSON.stringify([await marks(), await app.word(quote)]));
});
