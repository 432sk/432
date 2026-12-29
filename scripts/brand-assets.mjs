// Run with `node scripts/brand-assets.mjs` after changing the SVG masters.
// Chromium is the same local Playwright browser used by the UI tests.
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const image = filename => new URL("../static/images/" + filename, import.meta.url);
async function dataURL(filename, type) {
	return "data:" + type + ";base64," + await readFile(image(filename), "base64");
}

// An ICO directory followed by one PNG for each native pixel size.
function windowsIcon(icons) {
	const header = Buffer.alloc(6 + 16 * icons.size);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(icons.size, 4);
	let entry = 6;
	let offset = header.length;
	for (const [size, png] of icons) {
		header[entry] = header[entry + 1] = size;
		header.writeUInt16LE(1, entry + 4);
		header.writeUInt16LE(32, entry + 6);
		header.writeUInt32LE(png.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		entry += 16;
		offset += png.length;
	}
	return Buffer.concat([header, ...icons.values()]);
}

async function icons(page) {
	const svg = await readFile(image("favicon.svg"), "utf8");
	await page.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>' + svg);
	const png = async (size, filename) => {
		await page.setViewportSize({ width: size, height: size });
		const bytes = await page.screenshot({ omitBackground: true });
		if (filename) await writeFile(image(filename), bytes);
		return bytes;
	};
	const sizes = new Map();
	for (const size of [16, 32, 48, 196]) {
		const bytes = await png(size, size === 48 ? undefined : `favicon-${size}x${size}.png`);
		if (size <= 48) sizes.set(size, bytes);
	}
	await writeFile(image("favicon.ico"), windowsIcon(sizes));
	const mark = await page.locator("#mark").evaluate(node => {
		const copy = node.cloneNode();
		copy.setAttribute("stroke", "black");
		return copy.outerHTML;
	});
	await writeFile(image("mask-icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n\t${mark}\n</svg>\n`);
	// Operating systems apply their own corner masks to touch and app icons.
	await page.locator("#tile rect").evaluate(rect => rect.setAttribute("rx", "0"));
	await png(180, "apple-touch-icon.png");
	await png(192, "icon-192.png");
	await png(512, "icon-512.png");
	await page.locator("#mark").evaluate(node => node.setAttribute("transform", "translate(50 50) scale(.71) skewX(-6) translate(-50 -50)"));
	await png(512, "icon-maskable-512.png");
}

async function shareCard(page) {
	await page.setViewportSize({ width: 1200, height: 630 });
	await page.setContent(`<!doctype html>
		<style>
			@font-face {
				font-family: Inter;
				src: url("${await dataURL("../fonts/inter-latin.woff2", "font/woff2")}");
				font-weight: 100 900;
			}
			body {
				margin: 0;
				height: 100vh;
				display: flex;
				align-items: center;
				color: #102047;
				font-family: Inter, sans-serif;
				background: radial-gradient(ellipse 52% 43% at 25% 60%, #ffffffad 10%, transparent 78%),
					radial-gradient(ellipse at 34% 39%, #ffffffcb, transparent 75%),
					linear-gradient(#e8f3ff 21%, transparent 68%),
					url("${await dataURL("glass-wave.webp", "image/webp")}") bottom / 100% 80% no-repeat #edf5ff;
			}
			main { margin-left: 92px; }
			h1 { margin: 40px 0 0; font-size: 118px; font-weight: 740; line-height: .99; letter-spacing: -.048em; }
			span {
				background: linear-gradient(110deg, #227aff, #424ef8 60%, #8141f9);
				background-clip: text;
				color: transparent;
			}
			.link { position: absolute; width: 565px; top: 105px; right: 50px; filter: drop-shadow(0 26px 26px #2953aa32); }
		</style>
		<main>
			<img width="220" src="${await dataURL("logo.svg", "image/svg+xml")}" alt="432">
			<h1>Shorten<br><span>any link.</span></h1>
		</main>
		<img class="link" src="${await dataURL("glass-link.webp", "image/webp")}" alt="">`);
	await page.evaluate(async () => {
		await document.fonts.ready;
		await Promise.all([...document.images].map(img => img.decode()));
	});
	await writeFile(image("card.png"), await page.screenshot());
}

const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	await icons(page);
	await shareCard(page);
} finally {
	await browser.close();
}
