const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

test("manual Pro membership changes require an administrator", async t => {
	// Better Auth and Knex use separate connections and must see the same tables.
	const directory = mkdtempSync(join(tmpdir(), "kutt-membership-"));
	Object.assign(process.env, {
		NODE_ENV: "test", NODE_APP_INSTANCE: "1", REDIS_ENABLED: "false",
		DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
		DEFAULT_DOMAIN: "links.example.com", BETTER_AUTH_URL: "https://links.example.com",
		BETTER_AUTH_SECRET: randomUUID(), ADMIN_COREIDS: "", PRO_MEMBERSHIP: "true"
	});
	const db = require("../server/knex");
	const app = require("../server/server");
	const query = require("../server/queries");
	const utils = require("../server/utils");
	const server = app.listen(0, "127.0.0.1");
	t.after(async () => {
		server.close();
		await db.destroy();
		rmSync(directory, { recursive: true, force: true });
	});
	await once(server, "listening");
	await db.migrate.latest({ directory: "server/migrations" });

	const admin = randomUUID();
	const member = randomUUID();
	await db("users").insert([
		{ id: 1, email: "admin@example.com", role: "ADMIN", apikey: admin, verified: true, password: "-" },
		{ id: 2, email: "member@example.com", role: "USER", apikey: member, verified: true, password: "-" }
	]);
	const account = () => db("users").where({ id: 2 }).first();
	const post = async (path, key, body = {}) => {
		const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
			method: "POST", redirect: "manual", body: JSON.stringify(body),
			headers: { "content-type": "application/json", ...(key && { "x-api-key": key }) }
		});
		await response.text();
		return response.status;
	};

	for (const prefix of ["/api/users", "/api/v2/users"]) {
		const manage = prefix + "/admin/pro/2/";
		assert.equal(await post(prefix + "/pro-status", member), 404);
		assert.equal(await post(manage + "grant"), 401);
		assert.equal(await post(manage + "grant", member), 401);
		assert.equal((await account()).pro_status, "free");

		const expiry = new Date(Date.now() + 30 * 86400000);
		assert.equal(await post(manage + "grant", admin, { expires_at: expiry.toISOString() }), 200);
		const granted = await account();
		assert.ok(utils.isProUser(granted));
		assert.equal(granted.pro_expires_at, utils.dateToUTC(expiry));
		assert.equal(await post(manage + "suspend", member), 401);
		assert.equal(await post(manage + "grant", member), 401);
		assert.deepEqual(await account(), granted);

		const earlier = new Date(Date.now() + 86400000);
		assert.equal(await post(manage + "suspend", admin, { suspended_from: earlier.toISOString() }), 200);
		await query.user.deactivateExpiredPro(new Date());
		const scheduled = await account();
		assert.equal(scheduled.pro_expires_at, utils.dateToUTC(earlier));
		assert.ok(utils.isProUser(scheduled));
		assert.equal(await post(manage + "suspend", admin), 200);
		assert.equal((await account()).pro_status, "free");
	}
});
