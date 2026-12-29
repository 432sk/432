const assert = require("node:assert/strict");
const test = require("node:test");
const { getFormats, resolve, gatewayTarget } = require("../server/utils/payment-formats");
const iban = "payto://iban/FR1420041010050500013M02606?receiver-name=Jane%20Doe&amount=EUR:12.50";

test("library detects bank and national QR capabilities, with PayTo as default", async () => {
	assert.deepEqual(await getFormats(iban), ["payto", "epc"]);
	for (const [country, scheme] of Object.entries({ kh: "khqr", la: "laoqr", my: "duitnow", mm: "mmqr", sg: "paynow", th: "promptpay", vn: "vietqr" })) {
		const identifier = { kh: "john_smith%40devb", mm: "123456789012345", sg: "%2B6581234567", th: "0066812345678" }[country] || "00123";
		assert.deepEqual(await getFormats(`payto://qr/${country}/${identifier}`), ["payto", scheme]);
	}
	for (const target of ["payto://xcb/123", "payto://qr/id/ID123456", "payto://qr/ph/ABC123", "invalid", undefined]) {
		assert.deepEqual(await getFormats(target), ["payto"]);
	}
	assert.equal(await resolve(iban, true, undefined, true), "payto");
});

test("format changes require a compatible Pro payto gateway", async () => {
	assert.equal(await resolve(iban, true, "epc", true), "epc");
	await assert.rejects(resolve(iban, true, "epc", false), /Pro/);
	await assert.rejects(resolve(iban, false, "epc", true), /not supported/);
	await assert.rejects(resolve(iban, true, "khqr", true), /not supported/);
	await assert.rejects(resolve("ipfs://abc", true, "epc", true), /not supported/);
	await assert.rejects(resolve(iban, true, {}, true), /Invalid/);
});

test("edits preserve supported choices and reset incompatible choices", async () => {
	assert.equal(await resolve(iban, true, undefined, true, "epc"), "epc");
	assert.equal(await resolve(iban, true, "payto", true, "epc"), "payto");
	assert.equal(await resolve("payto://xcb/123", true, undefined, true, "epc"), "payto");
	assert.equal(await resolve(iban, false, undefined, true, "epc"), "payto");
});

test("gateway sends saved format to portal without changing payment data", () => {
	const destination = new URL(gatewayTarget(`${iban}&format=khqr#details`, "epc"));
	assert.equal(destination.origin, "https://payto.money");
	assert.equal(destination.pathname, "/://iban/FR1420041010050500013M02606");
	assert.equal(destination.searchParams.get("format"), "epc");
	assert.equal(destination.searchParams.get("receiver-name"), "Jane Doe");
	assert.equal(destination.searchParams.get("amount"), "EUR:12.50");
	assert.equal(destination.hash, "#details");
	assert.equal(new URL(gatewayTarget(`${iban}&format=epc`, "payto")).searchParams.get("format"), "payto");
});

test("migration upgrades existing links with PayTo and is idempotent", async () => {
	const knex = require("knex")({ client: "better-sqlite3", connection: { filename: ":memory:" }, useNullAsDefault: true });
	const migration = require("../server/migrations/20260916120000_add_link_payment_format");
	try {
		await knex.schema.createTable("links", table => table.increments("id"));
		await knex("links").insert({ id: 1 });
		await migration.up(knex);
		await migration.up(knex);
		assert.equal((await knex("links").first()).payment_format, "payto");
		await knex("links").where({ id: 1 }).update({ payment_format: "epc" });
		assert.equal((await knex("links").first()).payment_format, "epc");
		await migration.down(knex);
		assert.equal(await knex.schema.hasColumn("links", "payment_format"), false);
	} finally {
		await knex.destroy();
	}
});

test("owner and admin can edit only the payment format, and lookup uses it", async t => {
	const links = require("../server/handlers/links.handler");
	const query = require("../server/queries");
	let saved = { id: 1, uuid: "format-link", address: "sample", target: iban, use_gateway: true, payment_format: "payto", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
	t.mock.method(query.link, "find", async () => saved);
	t.mock.method(query.link, "update", async (match, update) => { saved = { ...saved, ...update }; return [saved]; });
	const user = { id: 1, role: "ADMIN" };
	const res = { status() { return this; }, send(value) { this.value = value; } };
	await links.edit({ user, params: { id: saved.uuid }, body: { payment_format: "epc" } }, res);
	assert.equal(saved.payment_format, "epc");
	await links.lookup({ params: { address: saved.address }, query: {} }, res);
	assert.equal(new URL(res.value.target).searchParams.get("format"), "epc");
	await links.editAdmin({ user, params: { id: saved.uuid }, body: { payment_format: "payto" } }, res);
	assert.equal(saved.payment_format, "payto");
});

test("selector restores edits, hides PayTo-only choices, and disables outside the gateway", async () => {
	const vm = require("node:vm");
	const fs = require("node:fs");
	const script = fs.readFileSync(require.resolve("../static/scripts/main.js"), "utf8");
	let pending;
	let formats = ["payto", "epc"];
	const context = {
		AbortController, console,
		Option: function(text, value) { this.text = text; this.value = value; },
		setTimeout(callback) { pending = callback; }, clearTimeout() {},
		getShortenerTargetProtocol: target => target.startsWith("payto:") ? "payto" : "web",
		fetch: async () => ({ ok: true, json: async () => ({ formats }) })
	};
	vm.createContext(context);
	vm.runInContext(script.slice(script.indexOf("const paymentFormatLabels =")), context);
	const target = { value: iban };
	const gateway = { checked: true };
	const select = { value: "payto", dataset: { selected: "epc" }, replaceChildren(...options) { this.options = options; } };
	const label = { hidden: true, classList: { add() { label.hidden = true; }, toggle(name, hidden) { label.hidden = hidden; } } };
	context.syncPaymentFormats(target, gateway, select, label);
	await pending();
	assert.equal(select.value, "epc");
	assert.equal(select.disabled, false);
	assert.equal(label.hidden, false);
	formats = ["payto"];
	target.value = "payto://xcb/123";
	context.syncPaymentFormats(target, gateway, select, label);
	await pending();
	assert.equal(select.value, "payto");
	assert.equal(label.hidden, true);
	gateway.checked = false;
	context.syncPaymentFormats(target, gateway, select, label);
	assert.equal(select.disabled, true);
	assert.equal(label.hidden, true);
});
