const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

test("public metadata and crawler boundaries", async t => {
	const directory = mkdtempSync(join(tmpdir(), "432-seo-"));
	const origin = "https://432.example";
	Object.assign(process.env, {
		DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
		SITE_NAME: "432", DEFAULT_DOMAIN: "432.example", APP_ORIGIN: origin + "/",
		BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "a-disposable-long-seo-integration-test-secret",
		DISALLOW_ANONYMOUS_LINKS: "false", REPORT_EMAIL: "abuse@example.com",
		CONTACT_EMAIL: "contact@example.com", ANONYMOUS_LINK_EXPIRATION_DAYS: "19",
		PAYMENT_COLLECTOR_COREID: "cb20" + "3".repeat(40), PAYMENT_PORTAL_FEE_PERCENT: "4",
		PRO_PRICE: "9.99", PRO_GRACE_PERIOD_DAYS: "5", FREE_LINK_EXPIRATION_DAYS: "95",
		CLOUDFLARE_EMAIL_ENABLED: "false", PAID_LINK_MAX_AMOUNT: "8", DOMAINS_IPFS: "ipfs.example.com",
		REDIS_ENABLED: "false", NODE_APP_INSTANCE: "1", NODE_ENV: "test", TRUST_PROXY: "false",
	});
	const db = require("../server/knex");
	const server = require("../server/server").listen(0, "127.0.0.1");
	t.after(async () => {
		server.close();
		await db.destroy();
		rmSync(directory, { recursive: true, force: true });
	});
	await once(server, "listening");
	await db.migrate.latest({ directory: "server/migrations" });
	const host = "http://127.0.0.1:" + server.address().port;
	const get = (path, accept = "*/*") => fetch(host + path, { redirect: "manual", headers: { accept } });
	const books = await db("directory_categories").where({ name: "Books" }).first();
	const art = await db("directory_categories").where({ name: "Art" }).first();
	await db("links").insert(Array.from({ length: 21 }, (_, i) => ({
		address: "book" + i, target: "https://example.com/book/" + i, directory_category_id: books.id,
	})));
	await db("links").insert({
		address: "protected", target: "https://example.com/private", directory_category_id: art.id, password: "locked",
	});

	await t.test("the sitemap contains only public pages and populated public categories", async () => {
		const rules = await (await get("/robots.txt")).text();
		assert.doesNotMatch(rules, /^Disallow: \/$/m);
		assert.ok(rules.includes("Sitemap: " + origin + "/sitemap.xml"));
		const xml = await (await get("/sitemap.xml")).text();
		const addresses = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
		const expected = ["/", "/pro", "/faq", "/directory", "/latest", "/privacy", "/terms", "/report", "/refunds", "/directory/books"];
		assert.deepEqual(addresses.sort(), expected.map(route => origin + route).sort());
		const titles = new Set();
		const descriptions = new Set();
		for (const url of addresses) {
			const res = await get(new URL(url).pathname);
			assert.equal(res.status, 200, url);
			assert.equal(res.headers.get("x-robots-tag"), null, url);
			const html = await res.text();
			assert.ok(html.includes(`<link rel="canonical" href="${url}">`), url);
			assert.ok(html.includes(`property="og:url" content="${url}"`), url);
			assert.equal(html.match(/<h1\b/g)?.length, 1, url);
			titles.add(html.match(/<title>(.+?)<\/title>/)[1]);
			descriptions.add(html.match(/name="description" content="(.+?)"/)[1]);
		}
		assert.equal(titles.size, addresses.length);
		assert.equal(descriptions.size, addresses.length);
	});

	await t.test("the public FAQ uses configured plan values and reachable topics without JavaScript", async () => {
		const faq = await (await get("/faq")).text();
		const pro = await (await get("/pro")).text();
		assert.match(pro, /href="\/faq">FAQ/);
		assert.match(pro, /href="\/faq#grace"/);
		for (const [, id] of (faq + pro).matchAll(/href="(?:\/faq)?#([\w-]+)"/g)) {
			assert.ok(faq.includes(`<section id="${id}">`), id);
		}
		assert.match(faq, /<summary>How much does Pro cost/);
		assert.match(faq, /<dt>90 days<\/dt><dd>29\.97 USDX/);
		assert.match(faq, /<dt>360 days · Yearly<\/dt><dd>99\.90 USDX/);
		assert.match(pro, /119\.88 USDX<\/s>\s*99\.9 <small>USDX/);
		// 9.99 USDX for 30 days cannot buy exactly 1 or 15 days with cent precision.
		assert.doesNotMatch(faq, /<dt>(1 day|15 days)<\/dt>/);
		assert.match(faq, /5-day grace period/);
		assert.match(faq, /95 days after Pro expired/);
		assert.match(faq, /Email reminders are off/);
		assert.match(faq, /up to 8\.00 USDX/);
		assert.match(faq, /ipfs\.example\.com/);
	});

	await t.test("policies reflect configured prices, fees and retention and link to the correct sections", async () => {
		const pages = {};
		for (const path of ["/terms", "/privacy", "/faq", "/pro", "/refunds", "/login", "/"]) {
			const response = await get(path, "text/html");
			assert.equal(response.status, 200, path);
			pages[path] = await response.text();
		}
		for (const path of ["/terms", "/privacy"]) {
			const html = pages[path];
			assert.match(html, /href="mailto:contact@example\.com"/);
			assert.match(html, /19 days/);
			assert.match(html, /5-day grace period/);
			assert.match(html, /95 days after Pro expired/);
			assert.match(html, /href="\/report"/);
		}
		const terms = pages["/terms"];
		assert.match(terms, /9\.99 USDX for 30 days/);
		assert.match(terms, /99\.9 USDX for 360 days/);
		assert.match(terms, /60 extra days free/);
		assert.match(terms, /up to 8\.00 USDX/);
		assert.match(terms, /4% portal fee/);
		assert.match(terms, /Paid links may open for free/);
		assert.match(pages["/privacy"], /up to 24 hours/);
		assert.match(pages["/login"], /href="\/privacy#corepass"/);
		assert.match(pages["/pro"], /href="\/terms#pro"/);
		assert.match(pages["/refunds"], /href="\/terms#withdrawal"/);
		for (const [path, html] of Object.entries(pages)) {
			for (const [, route, id] of html.matchAll(/href="(\/terms|\/privacy|\/faq)?#([\w-]+)"/g)) {
				if (!route && !["/terms", "/privacy"].includes(path)) continue;
				const target = pages[route || path];
				assert.equal(target.split(' id="' + id + '"').length, 2, path + " → " + (route || path) + "#" + id);
			}
		}
	});

	await t.test("the FAQ route is reserved when creating or editing a short address", async () => {
		const apikey = "faq-test-only";
		const [userId] = await db("users").insert({ email: "faq@example.com", password: "-", apikey, verified: true, pro_status: "pro" });
		const [link] = await db("links").insert({ user_id: userId, address: "original", target: "ipfs://example" }).returning("uuid");
		for (const [method, path, body] of [
			["POST", "/api/v2/links", { target: "ipfs://example", customurl: "faq" }],
			["PATCH", "/api/v2/links/" + link.uuid, { address: "FaQ" }]
		]) {
			const response = await fetch(host + path, {
				method, body: JSON.stringify(body), headers: { "content-type": "application/json", "x-api-key": apikey }
			});
			assert.equal(response.status, 400);
			assert.match((await response.json()).error, /can't use this custom URL/);
		}
	});

	await t.test("canonical and social URLs use the configured origin without tracking parameters", async () => {
		const html = await (await get("/?utm_source=campaign")).text();
		assert.ok(html.includes(`rel="canonical" href="${origin}/"`));
		assert.ok(html.includes(`property="og:image" content="${origin}/images/card.png"`));
		assert.match(html, /name="twitter:card" content="summary_large_image"/);
		const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
		assert.equal(schema["@type"], "WebSite");
		assert.equal(schema.name, "432");
		assert.equal(schema.url, origin + "/");
		const page = await (await get("/directory/books?page=2&utm_source=campaign")).text();
		assert.match(page, /<title>Books – 432 Link Directory · Page 2<\/title>/);
		assert.match(page, /rel="canonical" href="https:\/\/432\.example\/directory\/books\?page(?:&#x3D;|=)2"/);
	});

	await t.test("private links, filters, account screens and errors are excluded", async () => {
		for (const route of ["/login", "/settings", "/admin", "/book0", "/book0/qr", "/protected", "/directory/art",
			"/directory/books?topics=fiction", "/latest?type=web", "/api/v2/directory", "/404", "/no/such/page"]) {
			const res = await get(route, "text/html");
			assert.match(res.headers.get("x-robots-tag"), /noindex/, route);
			if (route === "/404" || route === "/no/such/page") assert.equal(res.status, 404);
			assert.doesNotMatch(await res.text(), /rel="canonical"|property="og:url"/);
		}
		const response = await get("/directory", "application/json");
		assert.match(response.headers.get("content-type"), /application\/json/);
		assert.match(response.headers.get("x-robots-tag"), /noindex/);
	});

	await t.test("app icons and the social card are available at their declared sizes", async () => {
		const manifest = await (await get("/manifest.webmanifest")).json();
		const card = { src: "/images/card.png", sizes: "1200x630" };
		for (const { src, sizes } of [...manifest.icons, card]) {
			const bytes = Buffer.from(await (await get(src)).arrayBuffer());
			assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes);
		}
		for (const route of ["/favicon.ico", "/images/favicon.svg", "/images/logo.svg", "/images/apple-touch-icon.png"]) {
			const res = await get(route);
			assert.equal(res.status, 200, route);
			assert.match(res.headers.get("content-type"), /^image\//);
		}
	});
});
