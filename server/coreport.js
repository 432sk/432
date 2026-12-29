const { createHmac, randomUUID } = require("node:crypto");
const ICAN = require("@blockchainhub/ican");
const env = require("./env");
const checkout = require("./queries/checkout.queries");
const { CustomError } = require("./utils");

const CURRENCY = "USDX";
const MONTH_DAYS = 30;
const SIGNED_FIELDS = [
	"id", "amount", "currency", "settle", "strict", "type", "rc", "rd",
	"wh", "wh-data", "split-id", "split-percent", "name", "item"
];

function httpsURL(value) {
	if (!URL.canParse(value)) return null;
	const url = new URL(value);
	return url.protocol === "https:" && !url.username && !url.password ? url : null;
}

let publicKey;
let publicKeyJwk;
let remoteJwks;
let remoteJwksUrl;

function getCorePortWebhookJwksURL(options = {}) {
	if (options.jwksUrl) return options.jwksUrl;
	if (env.COREPORT_WEBHOOK_JWKS_URL) return env.COREPORT_WEBHOOK_JWKS_URL;

	return new URL("/.well-known/jwks.json", env.COREPORT_URL).toString();
}

async function getPublicKey(options = {}) {
	const { createRemoteJWKSet, importJWK } = await import("jose");
	const verifyKeyJwk = options.verifyKeyJwk || env.COREPORT_WEBHOOK_VERIFY_KEY_JWK;

	if (verifyKeyJwk) {
		if (publicKey && publicKeyJwk === verifyKeyJwk) return publicKey;

		const jwk = typeof verifyKeyJwk === "string" ? JSON.parse(verifyKeyJwk) : verifyKeyJwk;
		if (jwk.kty !== "EC" || jwk.crv !== "P-256" || jwk.d || (jwk.alg && jwk.alg !== "ES256")) {
			throw new Error("Expected a CorePort ES256 public key.");
		}
		publicKey = await importJWK(jwk, "ES256");
		publicKeyJwk = verifyKeyJwk;
		return publicKey;
	}

	const jwksUrl = getCorePortWebhookJwksURL(options);
	if (!remoteJwks || remoteJwksUrl !== jwksUrl) {
		if (!httpsURL(jwksUrl)) throw new Error("CorePort JWKS requires HTTPS.");
		remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
		remoteJwksUrl = jwksUrl;
	}
	return remoteJwks;
}

async function canVerifyPayments() {
	try {
		const key = await getPublicKey();
		if (typeof key !== "function") return key.type === "public" && key.usages.includes("verify");
		if (!key.fresh) await key.reload();
		return key.jwks().keys.some(k => k.kty === "EC" && k.crv === "P-256" &&
			(!k.alg || k.alg === "ES256") && (!k.use || k.use === "sig") && k.x && k.y && !k.d);
	} catch {
		return false;
	}
}

function webhookURL() {
	if (env.COREPORT_WEBHOOK_URL) return httpsURL(env.COREPORT_WEBHOOK_URL);
	const base = httpsURL(env.BETTER_AUTH_URL);
	return base && new URL("/api/coreport/webhook", base);
}

function price(value) {
	if (!["number", "string"].includes(typeof value) || !/^\d{1,6}(?:\.\d{1,2})?$/.test(String(value))) return null;
	const amount = Number(value);
	return amount > 0 && amount <= 999999 ? amount.toFixed(2) : null;
}

function proPlans() {
	const cents = Math.round(env.PRO_PRICE * 100);
	return {
		monthly: { price: env.PRO_PRICE, days: MONTH_DAYS },
		annual: {
			price: cents * 10 / 100,
			regularPrice: cents * 12 / 100,
			days: MONTH_DAYS * 12,
			bonusDays: MONTH_DAYS * 2
		}
	};
}

function proQuote(plan = "custom", amount, quotedPrice) {
	if (!["monthly", "annual", "custom"].includes(plan)) {
		throw new CustomError("Choose a valid Pro plan.", 400);
	}
	if (quotedPrice !== undefined && price(quotedPrice) !== price(env.PRO_PRICE)) {
		throw new CustomError("The Pro price has changed. Refresh the Pro page to review the new price.", 409);
	}
	if (plan === "custom") return { amount: price(amount), days: null };
	const selected = proPlans()[plan];
	const expected = price(selected.price);
	if (amount !== undefined && price(amount) !== expected) {
		throw new CustomError("The amount does not match the selected Pro plan.", 400);
	}
	return { amount: expected, days: selected.days };
}

function coreId(value) {
	return ICAN.electronicFormat(value || "").toLowerCase();
}

function available(link) {
	const receiver = link ? link.payment_core_id : env.COREPORT_CORE_ID;
	if (!receiver || !ICAN.isValid(receiver, "main") || !webhookURL() || !httpsURL(env.COREPORT_URL)) return false;
	if (env.COREPORT_SETTLEMENT_CURRENCY.toUpperCase() !== CURRENCY) return false;
	if (env.COREPORT_LINK_KEY && env.COREPORT_LINK_KEY.length < 32 && coreId(receiver) === coreId(env.COREPORT_CORE_ID)) return false;
	if (!link) return !!price(env.PRO_PRICE) && ["USD", CURRENCY].includes(env.PRO_CURRENCY.toUpperCase());
	if (!price(link.payment_amount)) return false;
	if (!env.PAYMENT_COLLECTOR_COREID || env.PAYMENT_PORTAL_FEE_PERCENT === 0) return true;
	const fee = env.PAYMENT_PORTAL_FEE_PERCENT;
	return ICAN.isValid(env.PAYMENT_COLLECTOR_COREID, "main") && Number.isInteger(fee) && fee >= 0 && fee < 100;
}

function paymentURL(order, returnURL) {
	const url = new URL("/link", env.COREPORT_URL);
	// CorePort prices the link in USD. The settlement and PayTo asset are USDX.
	const params = new URLSearchParams({
		id: order.receiver,
		amount: order.amount,
		currency: "usd",
		settle: "usdx",
		strict: "1",
		method: "payto",
		asset: "usdx",
		name: env.SITE_NAME,
		item: order.link_id ? "Paid link access" : `${env.SITE_NAME} Pro${order.pro_term_days ? " · " + order.pro_term_days + " days" : ""}`,
		wh: webhookURL().href,
		"wh-data": JSON.stringify({ checkoutId: order.id })
	});
	if (returnURL.protocol === "https:") {
		returnURL.searchParams.set("coreport", "return");
		params.set("rd", returnURL.href);
	}
	if (order.collector) {
		params.set("split-id", order.collector);
		params.set("split-percent", String(order.fee_percent));
	}
	if (order.signed) {
		const canonical = ["coreport-link-v1", ...SIGNED_FIELDS.map(name =>
			`${name}=${encodeURIComponent(params.get(name) || "")}`)].join("\n");
		params.set("sig", createHmac("sha256", env.COREPORT_LINK_KEY).update(canonical).digest("hex"));
	}
	url.search = params.toString();
	return url.href;
}

function cookieName(linkId) {
	return "kutt_cp_" + (linkId || "pro");
}

async function start(res, { user, link, amount, plan, quotedPrice, returnURL }) {
	if (!available(link)) throw new CustomError("CorePort payments are unavailable.", 503);
	const quote = link ? null : proQuote(plan, amount, quotedPrice);
	const value = link ? price(link.payment_amount) : quote.amount;
	if (!value) throw new CustomError("Enter a positive USDX amount with up to two decimal places.", 400);
	// Don't redirect a payer when the configured gateway cannot supply a
	// verification key. The remote JWKS cache is shared with the webhook.
	if (!await canVerifyPayments()) {
		return res.status(503).type("text").send("CorePort confirmation is temporarily unavailable. No payment has been started.");
	}
	const receiver = coreId(link ? link.payment_core_id : env.COREPORT_CORE_ID);
	const collector = coreId(env.PAYMENT_COLLECTOR_COREID);
	const split = link && collector && collector !== receiver && env.PAYMENT_PORTAL_FEE_PERCENT > 0;
	const order = {
		id: randomUUID(),
		user_id: user?.id || null,
		link_id: link?.id || null,
		amount: value,
		currency: CURRENCY,
		receiver,
		monthly_price: link ? null : env.PRO_PRICE,
		pro_term_days: quote?.days ?? null,
		collector: split ? collector : null,
		fee_percent: split ? env.PAYMENT_PORTAL_FEE_PERCENT : 0,
		signed: !!env.COREPORT_LINK_KEY && receiver === coreId(env.COREPORT_CORE_ID)
	};
	const url = paymentURL(order, returnURL);
	await checkout.create(order);
	// CorePort may suppress an unlisted return host. Back to the original page
	// must still find this payment. Never use a public transaction hash as a ticket.
	res.cookie(cookieName(order.link_id), order.id, {
		httpOnly: true, secure: returnURL.protocol === "https:", sameSite: "lax", maxAge: 24 * 60 * 60 * 1000
	});
	res.set("Cache-Control", "private, no-store");
	return res.redirect(303, url);
}

async function receipt(req, res, scope) {
	res.set("Cache-Control", "private, no-store");
	const name = cookieName(scope.link_id);
	const id = req.cookies[name];
	if (!id) return null;
	const order = await checkout.find(id, scope);
	if (!order || order.transaction_id || req.query.coreport === "restart") res.clearCookie(name);
	if (!order?.transaction_id && req.query.coreport === "restart") return null;
	return order;
}

module.exports = { available, receipt, start, getPublicKey, proPlans, CURRENCY, MONTH_DAYS };
