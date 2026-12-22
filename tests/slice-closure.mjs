// sliceClosure, lifted from tests/unread.html: slices named top-level functions and
// declarations, and everything they reach, out of the userscript source.

export function sliceClosure(src, seeds) {
	const lines = src.split("\n");
	const defs = new Map();
	const order = new Map();

	lines.forEach((l, i) => {
		const fn = /^\t(?:async )?function (\w+)\(/.exec(l);

		if (fn) {
			const end = lines.findIndex((other, j) => j > i && other === "\t}");

			if (end > i) {
				defs.set(fn[1], lines.slice(i, end + 1).join("\n"));
				order.set(fn[1], i);
			}

			return;
		}

		const decl = /^\t(?:const|let) (\w+)\s*=/.exec(l);

		if (!decl) return;

		if (l.trimEnd().endsWith(";")) {
			defs.set(decl[1], l);
			order.set(decl[1], i);
			return;
		}

		const list = /=\s*\[$/.test(l.trimEnd());

		for (let j = i + 1; j < Math.min(i + (list ? 1000 : 80), lines.length); j++) {
			if (/^\t[\])}]*;\s*$/.test(lines[j]) || (list && /^\t\]\.\w[^;]*;\s*$/.test(lines[j]))) {
				defs.set(decl[1], lines.slice(i, j + 1).join("\n"));
				order.set(decl[1], i);
				return;
			}
		}
	});

	const want = new Set();
	const queue = [...seeds];

	while (queue.length) {
		const name = queue.pop();

		if (want.has(name) || !defs.has(name)) continue;

		want.add(name);

		for (const id of new Set([...defs.get(name).matchAll(/\b(\w+)\b/g)].map((x) => x[1]))) {
			if (defs.has(id) && !want.has(id)) queue.push(id);
		}
	}

	return [...want]
		.sort((a, b) => order.get(a) - order.get(b))
		.map((name) => defs.get(name))
		.join("\n");
}
