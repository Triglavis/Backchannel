// Small PDFs made in memory, so the viewer tests need no binary files.

const escaped = (value) => String(value).replace(/[\\()]/g, "\\$&");

const lines = (page) => {
	const [, height] = page.size || [612, 792];

	return (page.lines || []).map((line, at) => `BT /F1 14 Tf 72 ${(page.top ?? height - 72) - at * 24} Td (${escaped(line)}) Tj ET`).join("\n");
};

const stream = (dictionary, data) => Buffer.concat([
	Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`, "latin1"), Buffer.from(data, "latin1"), Buffer.from("\nendstream", "latin1"),
]);

// pages: { size, rotate, unit, lines, top, draw, links: [{ rect, quads, url, page, name, action }], images: [{ dictionary, data }], fonts, fields }
export function makePDF(pages, { first = "", names = {}, trailer = "", form = "" } = {}) {
	const objects = [];
	const reserve = () => objects.push("") && objects.length;
	const add = (body) => objects.push(body);
	const catalog = reserve();
	const tree = reserve();
	const helvetica = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
	const sheets = pages.map(reserve);
	const place = (number, top = null) => `[${sheets[number - 1]} 0 R /XYZ 0 ${top ?? "null"} null]`;
	const fields = [];

	pages.forEach((page, index) => {
		const [width, height] = page.size || [612, 792];
		const images = (page.images || []).map(({ dictionary, data }) => add(stream(`/Type /XObject /Subtype /Image ${dictionary}`, data)));
		const fonts = Object.entries(page.fonts || {}).map(([name, make]) => `/${name} ${make(add)} 0 R`).join(" ");
		const contents = add(stream("", Buffer.from([lines(page), page.draw || ""].filter(Boolean).join("\n"), "latin1")));
		const notes = (page.links || []).map((link) => add(
			`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${link.rect.join(" ")}] ${link.quads ? `/QuadPoints [${link.quads.join(" ")}]` : ""} ${
				link.url ? `/A << /S /URI /URI (${escaped(link.url)}) >>` : link.action ? `/A << /S /Named /N /${link.action} >>` : link.name ? `/Dest (${escaped(link.name)})` : `/Dest ${place(link.page, link.top)}`} >>`));

		for (const field of page.fields || []) {
			const number = add(`<< /Type /Annot /Subtype /Widget /FT /${field.type} /T (${field.name}) /Rect [${field.rect.join(" ")}] /P ${sheets[index]} 0 R /DA (/F1 12 Tf 0 g) /F 4 ${field.flags ? `/Ff ${field.flags}` : ""} >>`);

			fields.push(number);
			notes.push(number);
		}

		objects[sheets[index] - 1] = `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${width} ${height}] ${page.rotate ? `/Rotate ${page.rotate}` : ""} ${page.unit ? `/UserUnit ${page.unit}` : ""} /Contents ${contents} 0 R
/Resources << /Font << /F1 ${helvetica} 0 R ${fonts} >> /XObject << ${images.map((number, at) => `/Im${at} ${number} 0 R`).join(" ")} >> >> ${notes.length ? `/Annots [${notes.map((number) => number + " 0 R").join(" ")}]` : ""} >>`;
	});

	const known = Object.entries(names).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, [number, top]]) => `(${escaped(name)}) ${place(number, top)}`).join(" ");

	objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R ${known ? `/Names << /Dests << /Names [${known}] >> >>` : ""} ${fields.length || form ? `/AcroForm << ${form} /Fields [${fields.map((number) => number + " 0 R").join(" ")}] /DR << /Font << /F1 ${helvetica} 0 R >> >> >>` : ""} >>`;
	objects[tree - 1] = `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((number) => number + " 0 R").join(" ")}] >>`;

	const parts = [Buffer.from(`%PDF-1.7\n${first}`, "latin1")];
	const starts = [];
	let at = parts[0].length;
	const push = (part) => { const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part, "latin1"); parts.push(bytes); at += bytes.length; };

	objects.forEach((body, index) => {
		starts.push(at);
		push(`${index + 1} 0 obj\n`);
		push(body);
		push("\nendobj\n");
	});

	const table = at;

	push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => String(start).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R ${trailer} >>\nstartxref\n${table}\n%%EOF\n`);

	return Buffer.concat(parts);
}

// A fax picture: 64 lines that all say "like the line above", drawn black.
export const FAX_IMAGE = {
	dictionary: "/Width 64 /Height 64 /BitsPerComponent 1 /ColorSpace /DeviceGray /Decode [1 0] /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 64 /Rows 64 >>",
	data: Buffer.from([255, 255, 255, 255, 255, 255, 255, 255, 0x00, 0x10, 0x01]),
};

// Japanese text in a font the file only names, encoded with a table pdf.js has to fetch.
export const JAPANESE_FONT = (add) => {
	const info = add("<< /Type /FontDescriptor /FontName /Ryumin-Light /Flags 6 /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>");
	const glyphs = add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Ryumin-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor ${info} 0 R >>`);

	return add(`<< /Type /Font /Subtype /Type0 /BaseFont /Ryumin-Light-90ms-RKSJ-H /Encoding /90ms-RKSJ-H /DescendantFonts [${glyphs} 0 R] >>`);
};

// Hebrew text: the letters a to v are Alef to Tav, and pdf.js turns each line around.
const lettersFont = (count, letter) => (add) => {
	const letters = Array.from({ length: count }, (_, at) => `<${(0x61 + at).toString(16)}> <${String.fromCodePoint(letter + at).split("").map((unit) => unit.charCodeAt(0).toString(16).padStart(4, "0")).join("")}>`);
	const table = `begincmap 1 begincodespacerange <00> <FF> endcodespacerange ${letters.length} beginbfchar ${letters.join(" ")} endbfchar endcmap`;
	const map = add(`<< /Length ${table.length} >>\nstream\n${table}\nendstream`);

	return add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode ${map} 0 R >>`);
};

export const HEBREW_FONT = lettersFont(22, 0x5d0);

// The slanted letters of formulas, each made of two halves in JavaScript.
export const FORMULA_FONT = lettersFont(7, 0x1d44e);

export const LOCKED = {
	trailer: `/ID [<${"00".repeat(16)}> <${"00".repeat(16)}>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> >>`,
};
