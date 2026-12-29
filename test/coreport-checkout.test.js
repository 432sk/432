const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const { generateKeyPairSync, randomUUID } = require("node:crypto");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const merchant = "cb75" + "1".repeat(40);
const seller = "cb96" + "2".repeat(40);
const collector = "cb20" + "3".repeat(40);
const auth = { "x-api-key": "test-key" };
const origin = "https://links.example.com";
const directory = mkdtempSync(join(tmpdir(), "kutt-coreport-"));

Object.assign(process.env, {
	DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
	BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "a-disposable-long-coreport-integration-test-secret",
	DEFAULT_DOMAIN: "links.example.com", TRUST_PROXY: "false", REDIS_ENABLED: "false",
	NODE_APP_INSTANCE: "1", NODE_ENV: "test", CLOUDFLARE_EMAIL_ENABLED: "false",
	COREPORT_URL: "https://coreport.example", COREPORT_CORE_ID: merchant,
	COREPORT_LINK_KEY: "local-disposable-merchant-secret-for-tests",
	COREPORT_WEBHOOK_VERIFY_KEY_JWK: JSON.stringify(publicKey.export({ format: "jwk" })),
	COREPORT_WEBHOOK_URL: "", COREPORT_SETTLEMENT_CURRENCY: "USDX",
	PAYMENT_COLLECTOR_COREID: collector, PAYMENT_PORTAL_FEE_PERCENT: "2",
	PRO_CURRENCY: "USD", PRO_PRICE: "10", PRO_MEMBERSHIP: "true"
});

test("CorePort checkout, signed USDX webhooks and one-time returns", async t => {
	const knex = require("../server/knex");
	const app = require("../server/server");
	const server = app.listen(0, "127.0.0.1");
	t.after(async () => {
		server.close();
		await knex.destroy();
		rmSync(directory, { recursive: true, force: true });
	});
	await once(server, "listening");
	await knex.migrate.latest({ directory: "server/migrations" });
	await knex("users").insert({ id: 1, email: "reader@example.com", password: "-", apikey: auth["x-api-key"], verified: true });
	const base = "http://127.0.0.1:" + server.address().port;
	const get = (path, headers) => fetch(base + path, { redirect: "manual", headers: { accept: "text/html", ...headers } });
	const post = (path, fields, headers) => fetch(base + path, {
		method: "POST", redirect: "manual", body: new URLSearchParams(fields), headers
	});

	async function webhook(body, expected, tamper = false) {
		const { FlattenedSign } = await import("jose");
		const raw = JSON.stringify(body);
		const signature = await new FlattenedSign(Buffer.from(raw))
			.setProtectedHeader({ alg: "ES256", b64: false, crit: ["b64"] }).sign(privateKey);
		const res = await fetch(base + "/api/coreport/webhook", {
			method: "POST", body: raw + (tamper ? " " : ""),
			headers: { "content-type": "application/json", "x-jws-signature": signature.protected + ".." + signature.signature }
		});
		const result = await res.text();
		assert.equal(res.status, expected, result);
		return JSON.parse(result);
	}

	function checkout(response, amount, receiver) {
		assert.equal(response.status, 303);
		const url = new URL(response.headers.get("location"));
		assert.equal(url.origin + url.pathname, "https://coreport.example/link");
		const params = url.searchParams;
		for (const [name, value] of Object.entries({
			id: receiver, amount, currency: "usd", settle: "usdx", strict: "1", method: "payto", asset: "usdx",
			wh: origin + "/api/coreport/webhook"
		})) assert.equal(params.get(name), value, name);
		const data = JSON.parse(params.get("wh-data"));
		assert.deepEqual(Object.keys(data), ["checkoutId"]);
		assert.match(data.checkoutId, /^[0-9a-f-]{36}$/);
		const cookie = response.headers.getSetCookie().find(s => s.startsWith("kutt_cp_"));
		assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
		return { cookie: cookie.split(";")[0], params, data };
	}

	const proHTML = await (await get("/pro", auth)).text();
	assert.match(proHTML, /Every 10 USDX adds 30 days/);
	assert.match(proHTML, /<input id="pro-amount"[^>]*value="10"/);
	assert.match(proHTML, /name="plan" value="monthly" checked/);
	assert.match(proHTML, /name="plan" value="annual"/);
	assert.match(proHTML, /60 days free/);
	assert.match(proHTML, /120 USDX<\/s>\s*100 <small>USDX/);
	assert.match(proHTML, /Payment amount \(USDX\)/);
	assert.match(proHTML, /Activate Pro with CorePort/);
	assert.equal((await post("/api/coreport/pro", { plan: "annual" })).status, 401);
	assert.equal((await post("/api/coreport/pro", { plan: "annual", amount: "90" }, auth)).status, 400);
	assert.equal((await post("/api/coreport/pro", { plan: "annual", quoted_price: "9" }, auth)).status, 409);
	assert.equal((await post("/api/coreport/pro", { plan: "unknown", amount: "10" }, auth)).status, 400);
	for (const amount of ["-1", "0", "0.001", "1e2", "NaN", "1000000"]) {
		assert.equal((await post("/api/coreport/pro", { amount }, auth)).status, 400);
	}
	const env = require("../server/env");
	const trustedKey = env.COREPORT_WEBHOOK_VERIFY_KEY_JWK;
	env.COREPORT_WEBHOOK_VERIFY_KEY_JWK = '{"kty":"RSA"}';
	const unavailable = await post("/api/coreport/pro", { plan: "monthly" }, auth);
	assert.equal(unavailable.status, 503);
	assert.equal(unavailable.headers.get("location"), null);
	assert.equal((await knex("coreport_checkouts")).length, 0);
	env.COREPORT_WEBHOOK_VERIFY_KEY_JWK = trustedKey;
	env.COREPORT_SETTLEMENT_CURRENCY = "EURX";
	assert.equal((await post("/api/coreport/pro", { plan: "annual" }, auth)).status, 503);
	env.COREPORT_SETTLEMENT_CURRENCY = "USDX";
	const pro = checkout(await post("/api/coreport/pro", { amount: "3", userId: 7 }, auth), "3.00", merchant);
	assert.match(pro.params.get("sig"), /^[0-9a-f]{64}$/);
	assert.equal(pro.params.get("rd"), origin + "/pro?coreport=return");
	const paid = {
		transactionId: randomUUID(), txHash: "0x1234", receiverCoreId: merchant, receiverAddress: merchant,
		status: "completed", paidOut: true, currency: "USDX", paidCurrency: "USDX",
		amountStatus: "full", amount: "3.0007", netAmount: "3.0007", customData: pro.data,
		merchantVerified: true, linkAmount: "3", linkCurrency: "USD"
	};
	await webhook(paid, 401, true);
	await webhook({ ...paid, status: "failed" }, 202);
	await webhook({ ...paid, customData: { userId: 1 } }, 404);
	for (const change of [
		{ receiverCoreId: seller }, { paidCurrency: "XCB" }, { netAmount: "2.99" }, { paidOut: false },
		{ merchantVerified: false }, { linkAmount: "1" }, { currency: "USD" }, { amountStatus: "underpaid" }
	]) await webhook({ ...paid, ...change }, 400);
	assert.equal((await knex("coreport_payments")).length, 0);
	const waiting = await get("/pro?coreport=return&status=success", { ...auth, cookie: pro.cookie });
	assert.match(await waiting.text(), /data-coreport-pending/);
	const now = Date.now();
	const first = await webhook(paid, 200);
	assert.equal(first.duplicate, false);
	assert.ok(Math.abs(Date.parse(first.pro_expires_at) - now - 9 * 86400000) < 5000);
	assert.equal((await webhook(paid, 200)).duplicate, true);
	assert.equal((await webhook({ ...paid, transactionId: randomUUID() }, 200)).duplicate, true);
	assert.equal((await knex("coreport_payments")).length, 1);
	const confirmation = await get("/pro", { ...auth, cookie: pro.cookie });
	assert.match(await confirmation.text(), /CorePort confirmed your payment of 3.00 USDX/);

	const extension = checkout(await post("/api/coreport/pro", { plan: "monthly", quoted_price: "10" }, auth), "10.00", merchant);
	const corepay = {
		paymentId: "ping-payment-id", addressTo: merchant, receiverCoreId: merchant, currency: "usdx",
		expectedCurrency: "usdx", amount: "10", expectedAmount: "10", status: "completed",
		merchantVerified: true, linkAmount: "10.00", linkCurrency: "USD", customData: extension.data
	};
	const extended = await webhook(corepay, 200);
	// SQLite truncates milliseconds when storing the original expiry.
	const storedExpiry = Math.floor(Date.parse(first.pro_expires_at) / 1000) * 1000;
	assert.equal(Date.parse(extended.pro_expires_at) - storedExpiry, 30 * 86400000);

	await t.test("Yearly charges for ten months and extends a current plan by 360 days once", async () => {
		const annual = checkout(await post("/api/coreport/pro", {
			plan: "annual", quoted_price: "10", pro_term_days: "999", userId: 7
		}, auth), "100.00", merchant);
		assert.match(annual.params.get("item"), /360 days/);
		const order = await knex("coreport_checkouts").where({ id: annual.data.checkoutId }).first();
		assert.equal(order.user_id, 1);
		assert.equal(order.pro_term_days, 360);
		assert.equal(Number(order.monthly_price), 10);
		const event = {
			...paid, transactionId: randomUUID(), amount: "100", netAmount: "100",
			linkAmount: "100.00", customData: annual.data
		};
		await webhook({ ...event, amount: "99.99", netAmount: "99.99" }, 400);
		assert.equal((await knex("coreport_payments")).length, 2);
		// A rate change between checkout and confirmation must preserve the order.
		env.PRO_PRICE = 12;
		try {
			const result = await webhook(event, 200);
			assert.equal(Date.parse(result.pro_expires_at) - Date.parse(extended.pro_expires_at), 360 * 86400000);
			assert.equal((await webhook(event, 200)).duplicate, true);
			const receipt = await get("/pro", { ...auth, cookie: annual.cookie });
			assert.match(await receipt.text(), /100.00 USDX for 360 days of Pro/);
		} finally {
			env.PRO_PRICE = 10;
		}
	});

	await t.test("custom amounts keep their proportional rate even at the annual price", async () => {
		const custom = checkout(await post("/api/coreport/pro", {
			plan: "custom", amount: "100", pro_term_days: "360"
		}, auth), "100.00", merchant);
		const order = await knex("coreport_checkouts").where({ id: custom.data.checkoutId }).first();
		assert.equal(order.pro_term_days, null);
		const result = await webhook({
			...corepay, paymentId: randomUUID(), amount: "100", expectedAmount: "100",
			linkAmount: "100", customData: { ...custom.data, plan: "annual" }
		}, 200);
		assert.equal(Date.parse(result.pro_expires_at) - Date.parse(extended.pro_expires_at), (360 + 300) * 86400000);
	});

	await knex("links").insert({
		uuid: randomUUID(), user_id: 1, address: "example", paid: true, payment_core_id: require("@blockchainhub/ican").printFormat(seller),
		payment_amount: "10", target: "https://example.net/private"
	});
	const wall = await get("/example?utm_source=abc");
	assert.equal(wall.status, 402);
	const paymentPage = await wall.text();
	assert.match(paymentPage, /Pay 10.00 USDX with CorePort/);
	assert.match(paymentPage, /href="\/terms#paid-links"/);
	assert.match(paymentPage, /href="\/privacy#payments"/);
	assert.equal((await get("/api/links/lookup/example")).status, 402);
	assert.doesNotMatch(await (await get("/example/qr")).text(), /example.net\/private/);
	const link = checkout(await post("/api/coreport/links/example?utm_source=abc", {
		amount: "0.01", id: collector
	}), "10.00", seller);
	assert.equal(link.params.has("sig"), false);
	assert.equal(link.params.get("split-id"), collector);
	assert.equal(link.params.get("split-percent"), "2");
	assert.equal(link.params.get("rd"), origin + "/example?utm_source=abc&coreport=return");
	const callback = "/example?utm_source=abc&coreport=return&status=success&tx_hash=0xdifferent&action=payment&asset=USD&amount=10";
	const receipt = { cookie: link.cookie };
	assert.match(await (await get(callback, receipt)).text(), /data-coreport-pending/);
	const sale = {
		...paid, transactionId: randomUUID(), receiverCoreId: seller, receiverAddress: seller,
		amount: "10.00", netAmount: "9.8", splits: [{ coreId: collector, amount: "0.2" }],
		merchantVerified: false, customData: JSON.stringify(link.data)
	};
	await webhook({ ...sale, splits: null }, 400);
	await webhook({ ...sale, netAmount: "1.00" }, 400);
	const results = await Promise.all([webhook(sale, 200), webhook(sale, 200)]);
	assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true]);
	const [payment] = await knex("paid_link_payments");
	assert.equal(Number(payment.amount), 9.8);
	assert.equal(payment.currency, "USDX");
	assert.equal((await get(callback)).status, 402);
	assert.equal((await get("/example?transaction_id=" + sale.transactionId)).status, 402);
	const redirect = await get(callback, receipt);
	assert.equal(redirect.status, 302);
	assert.equal(redirect.headers.get("location"), "https://example.net/private?utm_source=abc");
	assert.equal((await get(callback, receipt)).status, 402);

	const abandoned = checkout(await post("/api/coreport/links/example"), "10.00", seller);
	await knex("coreport_checkouts").where({ id: abandoned.data.checkoutId }).update({ created_at: "2020-01-01 00:00:00" });
	await knex("coreport_checkouts").where({ id: pro.data.checkoutId }).update({ created_at: "2020-01-01 00:00:00" });
	assert.equal(await require("../server/queries/checkout.queries").removeAbandoned(), 1);
	assert.ok(await knex("coreport_checkouts").where({ id: pro.data.checkoutId }).first());
});
