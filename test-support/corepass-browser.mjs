import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { chromium, webkit } from "playwright";
import { authenticator, identity } from "./corepass.mjs";

const require = createRequire(import.meta.url);

// Substitute only the device boundary. Keep the shipped SimpleWebAuthn bundle,
// HTTP routes, cookie jar, verification, session checks and navigation intact.
function installDevice() {
	function decode(str) {
		return Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)).buffer;
	}
	async function respond({ publicKey }) {
		if (window.stalled) return new Promise(() => {});
		if (window.cancelPrompt) throw new DOMException("Cancelled", "NotAllowedError");
		const challenge = btoa(String.fromCharCode(...new Uint8Array(publicKey.challenge)))
			.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		const { id, type, response } = await window.deviceResponse({
			rp: publicKey.rp, rpId: publicKey.rpId, challenge, timeout: publicKey.timeout,
		});
		for (const key of Object.keys(response)) if (typeof response[key] === "string") response[key] = decode(response[key]);
		response.getTransports = () => ["internal"];
		return { id, type, rawId: decode(id), response, getClientExtensionResults: () => ({}) };
	}
	Object.defineProperty(Object.getPrototypeOf(navigator.credentials), "create", { value: respond });
	Object.defineProperty(Object.getPrototypeOf(navigator.credentials), "get", { value: respond });
}

test("mobile CorePass UI", async t => {
	const directory = mkdtempSync(join(tmpdir(), "kutt-corepass-browser-"));
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const origin = "http://localhost:" + server.address().port;
	Object.assign(process.env, {
		DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
		BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "a-disposable-long-corepass-browser-test-secret",
		DEFAULT_DOMAIN: new URL(origin).host, TRUST_PROXY: "false", PRO_MEMBERSHIP: "true",
		DISALLOW_ANONYMOUS_LINKS: "false",
		REDIS_ENABLED: "false", NODE_APP_INSTANCE: "1", NODE_ENV: "test",
	});
	const knex = require("../server/knex");
	t.after(async () => {
		server.close();
		await knex.destroy();
		rmSync(directory, { recursive: true, force: true });
	});
	await knex.migrate.latest({ directory: "server/migrations" });
	server.on("request", require("../server/server"));

	for (const engine of [chromium, webkit]) await t.test(engine.name(), async t => {
		const browser = await engine.launch();
		t.after(() => browser.close());
		const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
		page.setDefaultTimeout(7500);
		const issues = [];
		page.on("pageerror", e => issues.push(e.message));
		await page.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
		const phone = identity();
		let device = authenticator(origin);
		const requests = [];
		await page.exposeFunction("deviceResponse", options => {
			requests.push(options);
			return device.respond(options);
		});
		await page.addInitScript(installDevice);
		const action = name => page.locator(`[data-action="${name}"]`).tap();
		const login = () => page.goto(origin + "/login?returnTo=/pro");
		const logout = async () => {
			await page.evaluate(() => fetch("/api/auth/sign-out", {
				method: "POST", headers: { "content-type": "application/json" }, body: "{}",
			}));
			await login();
		};
		async function approve(path, fields) {
			const res = await fetch(origin + path, phone.request(path, fields));
			assert.equal(res.status, 200, await res.text());
		}
		await page.goto(origin);
		await page.locator(".menu-toggle").tap();
		await page.getByRole("link", { name: "My links" }).tap();
		await page.waitForURL(origin + "/login?returnTo=/links");
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		assert.equal(await page.locator('a[href="https://corepass.net/passkey/"]').getAttribute("target"), "_blank");
		for (const platform of ["android", "ios"]) {
			await page.locator(`[data-guide="${platform}"]`).tap();
			await page.locator("dialog[open] img").evaluate(image => image.decode());
			await page.locator("dialog button").tap();
		}
		await page.evaluate(() => { window.stalled = true; });
		await action("login");
		await page.locator("[data-cancel-prompt]").waitFor();
		await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
		await page.locator("[data-cancel-prompt]").tap();
		await page.locator("[data-error]").waitFor();
		assert.match(await page.locator("[data-error]").textContent(), /closed/);
		await page.evaluate(() => { window.stalled = false; window.cancelPrompt = true; });
		await action("login");
		await page.locator("[data-error]").waitFor();
		assert.match(await page.locator("[data-error]").textContent(), /No passkey/);
		assert.equal((await knex("user").where({ isAnonymous: true })).length, 0);
		await page.evaluate(() => { window.cancelPrompt = false; });
		await action("register");
		await action("create");
		await page.locator('[data-step="waiting"]').waitFor();
		await approve("/webauthn/data", { credentialId: device.id, userData: { backedUp: true } });
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await page.waitForURL(origin + "/links");
		await page.getByRole("link", { name: "New link" }).tap();
		await page.getByRole("button", { name: "Advanced options" }).tap();
		await page.locator("#description").fill("Product guide");
		await page.locator("#target").fill("https://example.com/guide");
		await page.getByRole("button", { name: "Shorten", exact: true }).tap();
		const result = await page.getByRole("button", { name: "Copy link" }).getAttribute("data-url");
		assert.equal(await page.getByRole("link", { name: "QR code" }).getAttribute("href"), result + "/qr");
		await page.locator(".menu-toggle").tap();
		await page.getByRole("link", { name: "My links" }).tap();
		assert.equal(await page.locator("td.short-link a").getAttribute("href"), result);
		assert.equal((await page.locator("td.original-url .description").textContent()).trim(), "Product guide");
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await page.getByRole("button", { name: "Show QR code" }).tap();
		await page.locator("dialog[open] .qr-code canvas").waitFor({ state: "attached" });
		await page.keyboard.press("Escape");
		await page.locator("dialog[open]").waitFor({ state: "hidden" });
		await logout();
		let verified = false;
		let checks = 0;
		page.on("response", response => {
			if (response.url().endsWith("/verify-authentication") && response.ok()) verified = true;
		});
		await page.route("**/api/corepass/status", route => {
			if (verified && ++checks === 1) return route.fulfill({ json: {
				sessionId: "previous-session", hasPasskey: true, registered: true,
			} });
			return route.continue();
		});
		await action("login");
		await page.waitForURL(origin + "/pro");
		assert.ok(checks >= 2, "stale session must be retried before navigation");
		await page.unroute("**/api/corepass/status");
		await logout();
		await action("recover");
		await action("start");
		await page.locator("[data-open]").waitFor();
		const deepLink = new URL(await page.locator("[data-open]").getAttribute("href"));
		assert.equal(deepLink.protocol, "corepass:");
		assert.equal(deepLink.hostname, "passkey-restore");
		assert.equal(deepLink.searchParams.get("url"), origin + "/webauthn/restore");
		assert.equal(deepLink.searchParams.get("signaturePath"), "/webauthn/restore");
		await page.reload();
		await page.locator("[data-qr] canvas, [data-qr] img").first().waitFor({ state: "attached" });
		await approve("/webauthn/restore", { restoreId: deepLink.searchParams.get("restoreId") });
		await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
		await page.locator('[data-step="replace"]').waitFor();
		device = authenticator(origin);
		await action("replace");
		await page.waitForURL(origin + "/pro");
		assert.deepEqual(requests.map(options => options.timeout), [180000, 180000, 180000]);
		assert.deepEqual(issues, []);
	});
});
