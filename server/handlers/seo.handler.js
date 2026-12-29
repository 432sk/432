const { readFileSync } = require("node:fs");
const path = require("node:path");
const env = require("../env");
const query = require("../queries");
const { categorySlug } = require("../utils");

// Keep the portal's identity independent of the incoming Host and custom link domains.
const site = env.SITE_NAME;
const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(env.DEFAULT_DOMAIN);
const origin = new URL(env.APP_ORIGIN || env.BETTER_AUTH_URL ||
	`${local ? "http" : "https"}://${env.DEFAULT_DOMAIN}`).origin;
const image = origin + "/images/card.png";
const rules = readFileSync(path.join(__dirname, "../../static/robots.txt"), "utf8").trim();

const pages = {
	"/": {
		title: `${site} – Free URL Shortener & QR Code Generator`,
		description: `Shorten web URLs, PayTo, IPFS and magnet links with ${site}. Copy a short link or download its QR code. Use Pro for custom domains and visit statistics.`,
	},
	"/pro": {
		title: `${site} Pro – Custom Domains & Link Analytics`,
		description: `Compare free and Pro features on ${site}. Use a custom domain, choose short addresses, password-protect links and track visits.`,
	},
	"/faq": {
		title: `Frequently Asked Questions – ${site}`,
		description: `Learn how to use ${site} Pro features, pay with CorePort and renew during grace. See what happens to your links and API keys if Pro expires.`,
	},
	"/latest": {
		title: `Fresh Links – ${site}`,
		description: `Explore the latest links shared on ${site}. Filter by web, IPFS, PayTo or magnet links, or show only free links.`,
	},
	"/directory": {
		title: `Link Directory – ${site}`,
		description: `Browse public links on ${site} by category. Find resources on art, technology, education and more, then narrow your results by topic or link type.`,
	},
	"/report": {
		title: `Report an Unsafe Link – ${site}`,
		description: `Report a suspicious ${site} short link for review, including phishing, malware, scams and spam.`,
	},
	"/refunds": {
		title: `Request a Refund for a Paid Link – ${site}`,
		description: `Learn how to request a refund from the seller of a paid link on ${site}, what payment details to include and when to expect a response.`,
	},
	"/terms": {
		title: `Terms of Service – ${site}`,
		description: `Read the terms for creating and sharing links on ${site}, including acceptable use, paid links, Pro membership and API access.`,
	},
	"/privacy": {
		title: `Privacy Policy – ${site}`,
		description: `Learn how ${site} handles account information, short links, visit statistics and payment data, and how to exercise your privacy rights.`,
	},
};

if (env.DISALLOW_ANONYMOUS_LINKS) delete pages["/"];
if (!env.REPORT_EMAIL) delete pages["/report"];

function metadata(route, { title, description }, page = 1) {
	const url = origin + route + (page > 1 ? `?page=${page}` : "");
	const data = { title: page > 1 ? `${title} · Page ${page}` : title, description, url, image };
	if (route === "/") {
		// JSON inside a script element must never contain a literal closing tag.
		data.schema = JSON.stringify({
			"@context": "https://schema.org",
			"@type": "WebSite",
			name: site, url, description, image, inLanguage: "en",
			mainEntity: {
				"@type": "WebApplication",
				name: site, url, description, image,
				applicationCategory: "UtilitiesApplication",
				operatingSystem: "Any",
			},
		}).replaceAll("<", "\\u003c");
	}
	return data;
}

function noindex(res) {
	res.set("X-Robots-Tag", "noindex, nofollow");
	res.locals.seo = null;
}

function pageMetadata(req, res, next) {
	const route = req.path.toLowerCase().replace(/\/$/, "") || "/";
	const listing = route === "/latest" || route.startsWith("/directory/");
	if (listing || route === "/directory") {
		// Browsers and preview bots often send */*. Keep explicit JSON requests intact.
		res.vary("Accept");
		req.isHTML = req.accepts(["html", "json"]) === "html";
		if (!req.isHTML) {
			noindex(res);
			return next();
		}
	}
	// Only public portal routes opt into search. Short URLs and QR pages get noindex.
	if (!pages[route] || listing || req.query.apikey || req.query.error) noindex(res);
	else res.locals.seo = metadata(route, pages[route]);
	next();
}

function listingMetadata(req, res, model) {
	const { category, page, pages: count, links } = model;
	if (res.locals.layout === null || req.query.apikey || req.query.error || page > count) return;
	if (category && !links.length) return;
	if (["type", "by", "sort", "topics", "subcategory", "paid", "non_paid"].some(key => key in req.query)) return;
	const route = category ? "/directory/" + category.slug : "/latest";
	const info = category ? {
		title: `${category.name} – ${site} Link Directory`,
		description: `Browse the ${category.name} category in the ${site} directory. Sort links by popularity or date, filter by link type or find free resources.`,
	} : pages["/latest"];
	res.locals.seo = metadata(route, info, page);
	res.removeHeader("X-Robots-Tag");
}

function robots(req, res) {
	res.type("text/plain").send(`${rules}\n\nSitemap: ${origin}/sitemap.xml\n`);
}

async function sitemap(req, res) {
	const names = await query.link.getPublicCategoryNames();
	const routes = new Set(Object.keys(pages));
	for (const name of names) {
		const slug = categorySlug(name);
		if (slug) routes.add("/directory/" + slug);
	}
	const entries = [...routes].map(route => {
		const url = (origin + route).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
		return `\t<url><loc>${url}</loc></url>`;
	});
	res.set("Cache-Control", "public, max-age=600");
	res.type("application/xml").send([
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...entries,
		"</urlset>",
	].join("\n"));
}

module.exports = { pageMetadata, listingMetadata, noindex, robots, sitemap };
