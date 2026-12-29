const assert = require("node:assert/strict");
const test = require("node:test");

process.env.DB_CLIENT = "better-sqlite3";
process.env.DB_FILENAME = ":memory:";
process.env.REDIS_ENABLED = "false";
process.env.PRO_GRACE_PERIOD_DAYS = "7";
const knex = require("../server/knex");
const users = require("../server/queries/user.queries");
const query = require("../server/queries");
const utils = require("../server/utils");
const { __proGuards: guards } = require("../server/handlers/links.handler");
const { getLinkCreationLimit } = require("../server/handlers/helpers.handler");
const DAY = 86400000;
const now = new Date("2026-10-20T12:00:00Z");
const expiredAt = utils.dateToUTC(new Date(now.getTime() - 8 * DAY));

test.before(async () => {
	await knex.schema.createTable("users", table => {
		table.increments("id");
		table.string("email");
		table.string("core_id");
		table.string("role").defaultTo("USER");
		table.string("pro_status");
		table.timestamp("pro_expires_at");
		table.timestamp("updated_at");
		table.string("apikey");
		table.timestamp("pro_grace_notified_at");
		table.timestamp("pro_started_at");
		table.timestamp("pro_expiration_notified_at");
		table.boolean("pro_grace_payment_pending").defaultTo(false);
	});
	await knex.schema.createTable("coreport_payments", table => table.string("transaction_id").primary());
	await knex.schema.createTable("links", table => {
		table.increments("id");
		table.integer("user_id");
		table.string("password");
		table.timestamp("expire_in");
	});
	await knex.schema.createTable("api_keys", table => {
		table.increments("id");
		table.integer("user_id");
		table.string("key");
		table.timestamp("created_at");
	});
});
test.after(() => knex.destroy());

test("grace is exactly seven days and admins are exempt", () => {
	const user = { pro_status: "pro", pro_expires_at: expiredAt };
	assert.equal(utils.isInProGracePeriod(user, new Date(utils.parseDatetime(expiredAt).getTime() + 7 * DAY - 1)), true);
	assert.equal(utils.isInProGracePeriod(user, new Date(utils.parseDatetime(expiredAt).getTime() + 7 * DAY)), false);
	assert.equal(utils.isInProGracePeriod({ ...user, role: "ADMIN" }, now), false);
	const graceUser = { ...user, pro_expires_at: new Date(Date.now() - DAY) };
	assert.equal(utils.getApiKeyLimit(graceUser), 0);
	assert.equal(getLinkCreationLimit({ user: graceUser }), 10);
});

test("runtime pauses paid, gateway, player and kickback settings without changing stored values", async () => {
	const original = query.user.find;
	let owner = { id: 80, pro_status: "pro", pro_expires_at: new Date(Date.now() - DAY).toISOString() };
	query.user.find = async () => owner;
	try {
		const link = { user_id: 80, use_gateway: true, include_player: true, paid: true, fintag_ican_xcb: "saved", fintag_defi_fee: 2 };
		const paused = await guards.applyOwnerProAccess(link);
		assert.equal(paused.use_gateway, false);
		assert.equal(paused.include_player, false);
		assert.equal(paused.paid, false);
		assert.equal(paused.fintag_ican_xcb, null);
		assert.equal(paused.fintag_defi_fee, null);
		assert.equal(link.paid, true);
		assert.ok(await guards.applyOwnerProAccess({ ...link, password: "hash" }));
		owner = { ...owner, pro_expires_at: new Date(Date.now() + DAY).toISOString() };
		assert.deepEqual(await guards.applyOwnerProAccess(link), link);
		owner = { ...owner, pro_expires_at: new Date(Date.now() - 8 * DAY).toISOString() };
		assert.equal(await guards.applyOwnerProAccess({ ...link, password: "hash" }), null);
	} finally {
		query.user.find = original;
	}
});

test("cleanup retains grace accounts, renewals and admins; expires lifetime links once and keeps oldest key", async () => {
	const graceExpiry = utils.dateToUTC(new Date(now.getTime() - DAY));
	await knex("users").insert([
		{ id: 1, role: "USER", email: "expired@example.com", pro_status: "pro", pro_expires_at: expiredAt, apikey: "legacy-newer" },
		{ id: 2, role: "USER", pro_status: "pro", pro_expires_at: graceExpiry },
		{ id: 3, role: "USER", pro_status: "pro", pro_expires_at: utils.dateToUTC(new Date(now.getTime() + DAY)) },
		{ id: 4, role: "ADMIN", pro_status: "pro", pro_expires_at: expiredAt }
	]);
	const customExpiry = "2027-01-01T00:00:00Z";
	await knex("links").insert([
		{ id: 1, user_id: 1 }, { id: 2, user_id: 1, password: "hash" },
		{ id: 3, user_id: 1, expire_in: customExpiry }, { id: 4, user_id: 2, password: "hash" }
	]);
	await knex("api_keys").insert([
		{ user_id: 1, key: "oldest", created_at: "2026-01-01" },
		{ user_id: 1, key: "legacy-newer", created_at: "2026-02-01" },
		{ user_id: 2, key: "grace-first", created_at: "2026-01-01" },
		{ user_id: 2, key: "grace-second", created_at: "2026-02-01" }
	]);
	assert.equal((await users.findProGraceNotices(now)).length, 1);
	assert.equal(await users.deactivateExpiredPro(now), 1);
	assert.equal((await knex("users").where({ id: 1 }).first()).pro_status, "free");
	assert.equal((await knex("users").where({ id: 1 }).first()).apikey, "oldest");
	assert.equal(await knex("links").where({ id: 2 }).first(), undefined);
	assert.equal(utils.parseDatetime((await knex("links").where({ id: 1 }).first()).expire_in).getTime(), utils.parseDatetime(expiredAt).getTime() + 120 * DAY);
	assert.equal((await knex("links").where({ id: 3 }).first()).expire_in, customExpiry);
	assert.ok(await knex("links").where({ id: 4 }).first());
	assert.equal((await knex("api_keys").where({ user_id: 1 })).length, 1);
	assert.equal((await knex("api_keys").where({ user_id: 2 })).length, 2);
	assert.equal(await users.deactivateExpiredPro(new Date(now.getTime() + DAY)), 0);
});

test("API key creation is rejected during grace even when there are no existing keys", async () => {
	const auth = require("../server/handlers/auth.handler");
	await assert.rejects(auth.generateApiKey({
		user: { id: 20, pro_status: "pro", pro_expires_at: new Date(Date.now() - DAY) },
		body: { description: "new key" }, isHTML: false
	}, {}), error => error.statusCode === 403 || /Existing API keys remain active/.test(error.message));
});


test("payments add time to paid expiry during grace and repeated payments do not reset grace", async () => {
	const paidExpiry = new Date(Math.floor((Date.now() - 3 * DAY) / 1000) * 1000);
	await knex("users").insert({ id: 50, role: "USER", pro_status: "pro", pro_expires_at: utils.dateToUTC(paidExpiry) });
	const first = await users.extendProFromCorePortPayment({ userId: 50, transactionId: "grace-payment-one", extensionMilliseconds: DAY });
	assert.equal(first.proExpiresAt.getTime(), paidExpiry.getTime() + DAY);
	assert.equal(first.stillInGrace, true);
	assert.equal(utils.hasProAccess(first.updatedUser), false);
	const pending = await knex("users").where({ id: 50 }).first();
	assert.equal(pending.pro_grace_payment_pending, 1);
	assert.equal((await users.findProGraceNotices()).some(user => user.id === 50), true);
	await users.markProGraceNotified(pending);
	assert.equal((await knex("users").where({ id: 50 }).first()).pro_grace_payment_pending, 0);
	const duplicate = await users.extendProFromCorePortPayment({ userId: 50, transactionId: "grace-payment-one", extensionMilliseconds: DAY });
	assert.equal(duplicate.duplicate, true);
	const second = await users.extendProFromCorePortPayment({ userId: 50, transactionId: "grace-payment-two", extensionMilliseconds: DAY });
	assert.equal(second.proExpiresAt.getTime(), paidExpiry.getTime() + 2 * DAY);
	assert.equal(second.stillInGrace, true);
	const third = await users.extendProFromCorePortPayment({ userId: 50, transactionId: "grace-payment-three", extensionMilliseconds: 2 * DAY });
	assert.equal(third.proExpiresAt.getTime(), paidExpiry.getTime() + 4 * DAY);
	assert.equal(third.stillInGrace, false);
	assert.equal(utils.hasProAccess(third.updatedUser), true);
	assert.equal((await knex("users").where({ id: 50 }).first()).pro_grace_payment_pending, 0);
});

test("a purchase after grace starts from payment time", async () => {
	await knex("users").insert({ id: 51, role: "USER", pro_status: "free", pro_expires_at: utils.dateToUTC(new Date(Date.now() - 10 * DAY)) });
	const before = Date.now();
	const result = await users.extendProFromCorePortPayment({ userId: 51, transactionId: "new-membership", extensionMilliseconds: DAY });
	assert.ok(result.proExpiresAt.getTime() >= before + DAY);
	assert.equal(result.stillInGrace, false);
});
