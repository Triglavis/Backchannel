export function userscriptFixture(source, setup, storage = new Map(), fixture = {}) {
	const start = source.indexOf("(function () {");
	const boot = source.lastIndexOf("\n\tif (isSidebarSettingsPage) {");
	if (start < 0 || boot < start) throw new Error("Userscript startup block missing");

	const gm = {
		getValue: async (key, fallback) => structuredClone(storage.has(key) ? storage.get(key) : fallback),
		setValue: async (key, value) => { storage.set(key, structuredClone(value)); },
		deleteValue: async (key) => { storage.delete(key); },
		listValues: async () => [...storage.keys()],
	};
	const request = async () => { throw new Error("Unexpected request from userscript fixture"); };
	const run = new Function("GM", "unsafeWindow", "fetch", "fixture", `return ${source.slice(start, boot)}\n${setup}\n})();`);
	const name = window.name;
	try {
		if (window.top !== window.self) window.name = "backchannel-article";
		return run(gm, window, request, fixture);
	} finally {
		window.name = name;
	}
}
