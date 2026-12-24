function stripInterpolations(template) {
	let css = "";
	let depth = 0;
	for (let index = 0; index < template.length; index += 1) {
		const char = template[index];
		if (char === "$" && template[index + 1] === "{") {
			depth += 1;
			index += 1;
		} else if (depth > 0) {
			if (char === "{") depth += 1;
			if (char === "}") depth -= 1;
		} else {
			css += char;
		}
	}
	return css;
}

export function sidebarFixtureCSS(source) {
	const marker = "<style>\n\n#panel {";
	const panelStart = source.indexOf(marker);
	const panelEnd = source.indexOf("</style>", panelStart);
	if (panelStart < 0 || panelEnd < 0) throw new Error("Sidebar stylesheet missing");

	const template = source.slice(panelStart + "<style>".length, panelEnd);
	const styles = template.replace(/\$\{(THEME_CSS|CHROME_CSS|STORY_TEXT_CSS)\}/g, (_, name) => {
		const declaration = `const ${name} = \``;
		const at = source.indexOf(declaration);
		const start = at + declaration.length;
		const end = source.indexOf("\n`;", start);
		if (at < 0 || end < 0) throw new Error(`${name} stylesheet missing`);
		return source.slice(start, end);
	});
	const dark = /const DARK_CLASS = "([^"]+)";/.exec(source)?.[1];
	if (!dark) throw new Error("Sidebar dark class missing");
	return stripInterpolations(styles.replaceAll("${DARK_CLASS}", dark));
}
