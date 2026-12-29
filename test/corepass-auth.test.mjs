import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";
import { authenticator, identity } from "../test-support/corepass.mjs";

const require = createRequire(import.meta.url);
const origin = "https://links.example.com";
const sharedEmail = "owner@example.com";
const directory = mkdtempSync(join(tmpdir(), "kutt-corepass-"));
Object.assign(process.env, {
	DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
	BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "a-disposable-long-corepass-integration-test-secret",
	DEFAULT_DOMAIN: "links.example.com", ADMIN_COREIDS: "", TRUST_PROXY: "false",
	// Old deployment settings must never enable another sign-in method.
	AUTH_GOOGLE_ID: "unused-legacy-client", AUTH_GOOGLE_SECRET: "unused-legacy-secret",
	REDIS_ENABLED: "false", NODE_APP_INSTANCE: "1", NODE_ENV: "test",
});

test("CorePass registration, signed data, login and browser-bound recovery through Kutt", async t => {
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
	const host = "http://127.0.0.1:" + server.address().port;
	const cookies = new Map();
	const cookie = () => [...cookies].map(([key, value]) => key + "=" + value).join("; ");
	async function browser(path, body, expected = 200) {
		const res = await fetch(host + path, {
			method: body ? "POST" : "GET",
			headers: { origin, cookie: cookie(), "Content-Type": "application/json" },
			body: body && JSON.stringify(body),
		});
		for (const header of res.headers.getSetCookie()) {
			const [name, value] = header.split(";")[0].split(/=(.*)/);
			if (value) cookies.set(name, value);
			else cookies.delete(name);
		}
		const text = await res.text();
		assert.equal(res.status, expected, path + " returned " + res.status);
		if (path.includes("passkey/") || path === "/api/corepass/status") assert.match(res.headers.get("cache-control"), /no-store/);
		return JSON.parse(text);
	}
	const status = () => browser("/api/corepass/status");
	const start = "/api/auth/sign-in/anonymous";
	await t.test("only CorePass is offered even with legacy provider settings", async () => {
		const login = await fetch(host + "/links", { headers: { accept: "text/html" } });
		assert.equal(login.url, host + "/login?returnTo=/links");
		const page = await login.text();
		assert.match(page, /data-corepass data-return-to="\/links"/);
		for (const action of ["login", "register", "recover"]) {
			assert.ok(page.includes(`data-action="${action}"`));
		}
		assert.doesNotMatch(page, /google|wallet-login|wallet-connect|type="password"/i);
		for (const [path, body] of [
			["/api/auth/google"], ["/api/v2/auth/google"], ["/api/better-auth/callback/google"],
			["/api/auth/sign-in/social", { provider: "google" }],
			["/api/better-auth/link-social", { provider: "google" }],
			["/api/auth/wallet-connect/create", {}],
			["/api/auth/sign-in/email", {}], ["/api/auth/sign-up/email", {}],
		]) {
			const res = await fetch(host + path, {
				method: body ? "POST" : "GET", redirect: "manual",
				headers: { origin, "Content-Type": "application/json" },
				body: body && JSON.stringify(body),
			});
			assert.equal(res.status, 404, path);
			assert.equal(res.headers.get("set-cookie"), null);
		}
	});
	await t.test("a legacy signed-in session cannot claim an account", async () => {
		await browser(start, {});
		// Model an existing user with a valid session from a retired provider.
		const { id } = await knex("user").first("id");
		await knex("user").where({ id }).update({ isAnonymous: false, email: sharedEmail, emailVerified: true });
		assert.equal((await status()).otherSession, true);
		await browser("/api/users", null, 401);
		assert.equal((await knex("users")).length, 0);
		await browser("/api/auth/passkey/generate-register-options", null, 403);
		await browser("/api/auth/sign-out", {});
		assert.equal((await knex("user").where({ id }).first()).email, sharedEmail);
	});
	const register = async (device, expected) => {
		const options = await browser("/api/auth/passkey/generate-register-options?name=CorePass");
		assert.equal(options.rp.id, "links.example.com");
		assert.equal(options.authenticatorSelection.residentKey, "required");
		assert.deepEqual(options.pubKeyCredParams.map(p => p.alg), [-7, -257]);
		return browser("/api/auth/passkey/verify-registration", { response: device.respond(options), name: "CorePass" }, expected);
	};
	const verify = "/api/auth/passkey/verify-authentication";
	const loginOptions = () => browser("/api/auth/passkey/generate-authenticate-options");
	const phone = identity();
	const first = authenticator(origin);
	const data = "/webauthn/data";
	const restore = "/webauthn/restore";
	const send = async (path, fields, expected = 200, signer = phone) => {
		const res = await fetch(host + path, signer.request(path, fields));
		const result = await res.text();
		assert.equal(res.status, expected, path + " " + result);
		assert.equal(res.headers.get("set-cookie"), null);
		return JSON.parse(result);
	};
	assert.equal((await fetch(host + data, { method: "HEAD" })).status, 200);
	assert.equal((await fetch(host + "/libs/simplewebauthn.js")).status, 200);
	await browser(start, { email: sharedEmail }, 400);
	await browser(start, {});
	assert.equal((await status()).hasSession, true);
	await browser("/api/users", null, 401);
	assert.equal((await knex("users")).length, 0);
	await browser(start, {}, 400);
	assert.equal((await register(authenticator(origin, Buffer.alloc(16)), 400)).code, "AAGUID_NOT_ALLOWED");
	assert.equal((await status()).hasPasskey, false);
	await register(first);
	assert.equal((await status()).registered, false);
	await browser("/api/users", null, 401);
	const profile = { credentialId: first.id, userData: { email: sharedEmail, backedUp: true, kycDoc: "test-document" } };
	await send(data, { ...profile, coreId: phone.coreId }, 401, identity());
	assert.equal((await status()).registered, false);
	await send(data, profile);
	assert.equal((await status()).registered, true);
	const account = await browser("/api/users");
	assert.equal(account.admin, false);
	assert.notEqual(account.email, sharedEmail);
	assert.equal((await knex("user").where({ email: sharedEmail }).first()).isCorePass, 0);
	assert.equal((await knex("corepass_profile").first()).kycDoc, null);
	await t.test("upgrading an existing CorePass account preserves its verified identity", async () => {
		const migration = require("../server/migrations/20261229160000_user_core_id");
		const user = await knex("users").first();
		assert.equal(user.core_id, phone.coreId.toUpperCase());
		await migration.down(knex);
		await migration.up(knex);
		assert.equal((await knex("users").where({ id: user.id }).first()).core_id, user.core_id);
	});
	await t.test("only a listed Core ID grants CorePass admin access for sessions and API keys", async t => {
		const env = require("../server/env");
		const utils = require("../server/utils");
		t.after(() => { env.ADMIN_COREIDS = ""; });
		const { apikey } = await browser("/api/users/apikey", { description: "CorePass test" }, 201);
		const endpoint = "/api/users/admin";
		const adminByKey = async () => {
			const res = await fetch(host + endpoint, { headers: { "x-api-key": apikey } });
			await res.text();
			return res.status;
		};

		const otherId = identity().coreId;
		env.ADMIN_COREIDS = [sharedEmail, account.email, otherId].join(",");
		assert.deepEqual(utils.getAdminCoreIds(), [otherId.toUpperCase()]);
		await browser(endpoint, null, 401);
		assert.equal(await adminByKey(), 401);

		env.ADMIN_COREIDS = ` ${otherId}, , ${phone.coreId} ,`;
		assert.equal((await browser("/api/users")).admin, true);
		assert.equal(await adminByKey(), 200);
		const admins = await browser(endpoint + "?role=ADMIN&pro=true");
		assert.equal(admins.total, 1);
		assert.equal(admins.data[0].role, "ADMIN");
		assert.equal(admins.data[0].is_admin, true);
		assert.equal(admins.data[0].is_pro, true);
		assert.equal((await browser(endpoint + "?role=USER")).total, 0);
		assert.equal((await browser(endpoint + "?pro=false")).total, 0);
		assert.equal((await knex("users").first()).role, "USER");

		// A role saved before the upgrade must not outlive the configured Core ID.
		await knex("users").where({ email: account.email }).update({ role: "ADMIN" });
		env.ADMIN_COREIDS = "";
		assert.equal(utils.isAdmin(await knex("users").first()), false);
		await browser(endpoint, null, 401);
		assert.equal(await adminByKey(), 401);
	});
	await browser("/api/auth/passkey/generate-register-options", null, 403);
	await browser("/api/auth/passkey/verify-registration", { response: {} }, 403);
	assert.equal((await fetch(host + "/api/auth/passkey/delete-passkey", {
		method: "POST", headers: { origin, cookie: cookie(), "Content-Type": "application/json" }, body: "{}",
	})).status, 404);
	await browser(start, {}, 400);
	await browser("/api/auth/sign-out", {});
	assert.equal((await status()).hasSession, false);
	const credential = first.respond(await loginOptions());
	const verified = await browser(verify, { response: credential });
	assert.equal((await status()).sessionId, verified.session.id);
	assert.equal((await browser("/api/users")).email, account.email);
	await browser(verify, { response: credential }, 400);
	const previous = cookie();
	cookies.clear();
	const { restoreId, signaturePath } = await browser(restore + "/init", {});
	assert.equal(signaturePath, restore);
	const finish = restore + "/complete";
	assert.equal((await browser(finish, { restoreId })).status, "pending");
	await send(restore, { restoreId });
	assert.equal((await fetch(host + "/api/users", { headers: { cookie: previous } })).status, 401);
	assert.equal((await fetch(host + finish, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ restoreId }) })).status, 403);
	assert.equal((await browser(finish, { restoreId })).status, "completed");
	const recovering = await status();
	assert.equal(recovering.recovering, true);
	assert.equal(recovering.registered, false);
	await browser("/api/users", null, 401);
	assert.equal((await knex("passkey").first()).credentialID, first.id);
	// Abandon an approved restore and repeat it before the first one expires.
	await browser("/api/auth/sign-out", {});
	const retry = await browser(restore + "/init", {});
	await send(restore, { restoreId: retry.restoreId });
	await browser(finish, { restoreId: retry.restoreId });
	assert.equal((await status()).recovering, true);
	assert.equal((await knex("restore_challenge").where({ id: restoreId }).first()).status, "superseded");
	const replacement = authenticator(origin);
	await register(replacement);
	assert.equal((await status()).registered, true);
	assert.deepEqual((await knex("passkey").pluck("credentialID")), [replacement.id]);
	assert.equal((await browser("/api/users")).email, account.email);
	await browser("/api/auth/sign-out", {});
	await browser(verify, { response: first.respond(await loginOptions()) }, 401);
	await browser(verify, { response: replacement.respond(await loginOptions()) });
	assert.equal((await browser("/api/users")).email, account.email);
	assert.equal((await knex("users")).length, 1);
	const settings = await fetch(host + "/settings", { headers: { cookie: cookie(), accept: "text/html" } });
	const page = await settings.text();
	assert.ok(page.includes(phone.coreId.toUpperCase()));
	assert.ok(!page.includes(account.email));
	async function remove(identifier) {
		return fetch(host + "/api/users", {
			method: "DELETE", headers: { cookie: cookie(), "Content-Type": "application/json" },
			body: JSON.stringify({ confirm_email: identifier }),
		});
	}
	assert.equal((await remove(sharedEmail)).status, 400);
	assert.equal((await remove(phone.coreId)).status, 200);
	assert.equal((await knex("users")).length, 0);
	for (const table of ["corepass_profile", "passkey", "restore_challenge", "session"]) {
		assert.equal((await knex(table)).length, 0);
	}
});
