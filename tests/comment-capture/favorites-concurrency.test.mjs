import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const full = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
const boot = full.lastIndexOf("\n\tif (isSidebarSettingsPage) {");
assert(boot > 0);
const source = full.slice(0, boot) + `
    seedCollectedMarks = async () => {};
    refreshCollectionViews = async () => {};
    pageAddress = () => location.href;
    loadSettings = async () => ({ sources: { hn: true } });
    traceOrphanLink = async () => ({ link: "https://news.example.org/12", title: "Article 12", thread: "12" });
    return {
        toggle(item) { return toggleSaved(item, rowContext(item)); },
        hidden: hiddenLinkSettings,
        repair: traceOrphanedComments,
        openPDF(url) {
            appState = {};
            ownPdfReader = { app: { pdfDocument: { fingerprints: ["fixture"] } } };
            noteDocumentSubject = () => ({ url, title: "Paper" });
            openPageContext = () => ({ link: url, title: "Paper", addresses: [url] });
            reopenForNotes = async () => {};
            return loadNotes();
        },
        removeNote(note) { return deleteNote(note.id, note); },
        insert(item) { return withCollectionStorage(async (write) => {
            const saved = await GM.getValue(STORAGE.saved, []);
            await write(STORAGE.saved, [...saved, item]);
        }); },
        keepQuote() { return keptNotes({ version: 1, notes: [{ id: "pdf", exact: "Selected words", page: 8, text: "" }] }); }
    };
})();`;

const key = "HNewhere:favorites";
const story = (id) => ({ id, key: "hn:" + id, source: "hn", url: "https://news.example.org/" + id, title: "Article " + id });
function client(storage, beforeWrite = async () => {}) {
    const GM = {
        getValue: async (name, fallback) => structuredClone(storage.has(name) ? storage.get(name) : fallback),
        setValue: async (name, value) => { await beforeWrite(name); storage.set(name, structuredClone(value)); },
        deleteValue: async (name) => { storage.delete(name); },
        listValues: async () => [...storage.keys()],
    };
    const events = new EventTarget();
    const context = vm.createContext({
        GM, URL, URLSearchParams, crypto, setInterval, clearInterval, setTimeout, clearTimeout, console,
        location: new URL("https://backchnnl.app/"), document: {},
        addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events)
    });
    vm.runInContext("window = top = self = globalThis", context);
    return vm.runInContext(source, context);
}

for (const action of ["hide", "show"]) {
    test("concurrent Hidden links edits survive a Sidebar " + action, { timeout: 5000 }, async () => {
        const hidden = "HNewhere:hidden_stories";
        const first = "publisher.example/first", second = "publisher.example/second";
        const original = { key: "publisher.example/old", title: "Existing link", future: { retained: true } };
        const future = { format: 2, data: "retained" };
        const storage = new Map([[hidden, [original, null, future, ...(action === "show" ? [{ key: first }] : [])]]]);
        const reached = Promise.withResolvers(), release = Promise.withResolvers();
        const sidebar = client(storage, async (key) => {
            if (key === hidden) { reached.resolve(); await release.promise; }
        });
        const settings = client(storage);
        const early = action === "hide" ? sidebar.hidden.add(first) : sidebar.hidden.remove(first);
        try {
            await Promise.race([reached.promise, early.then(() => assert.fail("Hidden links was never written"))]);
            const hasLease = [...storage].some(([name, row]) =>
                name.startsWith("HNewhere:storage_lock:account-storage:") && row.expires > Date.now());
            const concurrent = settings.hidden.add(second);
            if (!hasLease) await concurrent;
            release.resolve();
            await Promise.all([early, concurrent]);
            const rows = storage.get(hidden);
            assert(rows.some(row => row?.key === second), "the concurrent hidden link is retained");
            assert.equal(rows.some(row => row?.key === first), action === "hide");
            assert.deepEqual(rows.find(row => row?.key === original.key), original);
            assert.deepEqual(rows.filter(row => !row?.key), [null, future]);
        } finally {
            release.resolve();
        }
    });
}

for (const action of ["save", "unsave", "repair"]) {
    test("a concurrent library save survives a Sidebar " + action, { timeout: 5000 }, async () => {
        const first = story("12"), second = story("20"), orphan = { ...story("42"), kind: "comment", url: "", parent: "" };
        const original = action === "save" ? [] : [action === "unsave" ? first : orphan];
        const storage = new Map([[key, original], ["HNewhere:collected_migrated", true], ["HNewhere:collected", []]]);
        const reached = Promise.withResolvers(), release = Promise.withResolvers();
        const sidebar = client(storage, async (name) => {
            if (name === key) { reached.resolve(); await release.promise; }
        });
        const other = client(storage);
        const early = action === "repair" ? sidebar.repair() : sidebar.toggle(first);
        try {
            await Promise.race([reached.promise, early.then(() => assert.fail("The operation never wrote favorites"))]);
            const hasLease = [...storage].some(([name, row]) =>
                name.startsWith("HNewhere:storage_lock:account-storage:") && row.expires > Date.now());
            const concurrent = other.insert(second);
            if (!hasLease) await concurrent;
            release.resolve();
            await Promise.all([early, concurrent]);
            const rows = storage.get(key);
            assert(rows.some((row) => row.key === second.key), "the concurrent entry remains saved");
            assert.equal(rows.some((row) => row.key === first.key), action === "save");
            if (action === "repair") assert.equal(rows.find((row) => row.key === orphan.key)?.url, first.url);
        } finally {
            release.resolve();
        }
    });
}

test("a PDF quote with no written commentary survives the Sidebar's next note mutation", () => {
    const [note] = client(new Map()).keepQuote();
    assert.equal(note?.exact, "Selected words");
    assert.equal(note?.page, 8);
});

test("PDFKit and Safari PDF notes remain editable in their original documents", async () => {
    const url = "https://news.example.org/paper.pdf?edition=2";
    const address = "HNewhere:notes:url:news.example.org/paper.pdf?edition=2";
    const fingerprint = "HNewhere:notes:pdf:fixture";
    const storage = new Map([
        [address, { version: 1, notes: [{ id: "same", exact: "From PDFKit", url, page: 2 }] }],
        [fingerprint, { version: 1, notes: [{ id: "same", text: "From Safari", url }] }],
    ]);
    const sidebar = client(storage);
    const notes = await sidebar.openPDF(url + "#page=2");
    assert.equal(notes.length, 2);
    assert.equal(new Set(notes.map(note => note.id)).size, 2);
    const quote = notes.find(note => note.exact === "From PDFKit");
    assert.equal(quote.page, 2);
    await sidebar.removeNote(quote);
    assert.equal(storage.get(address).notes.length, 0);
    assert.equal(storage.get(fingerprint).notes[0].text, "From Safari");
    assert.equal((await sidebar.openPDF(url))[0].id, "same");
});
