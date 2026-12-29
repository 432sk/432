import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { chromium, webkit } from "playwright";

const require = createRequire(import.meta.url);
const hoursAgo = hours => new Date(Date.now() - hours * 3600000).toISOString().slice(0, 19).replace("T", " ");

async function seed(knex) {
	const users = ["studio", "9river", "lee", "design", "marco", "support", "nora", "alex"].map((name, i) => ({
		id: i + 1, email: name + "@example.org", apikey: randomUUID(), password: "-", verified: i !== 4,
		banned: i === 2, role: i === 5 ? "ADMIN" : "USER", created_at: hoursAgo(28 * (8 - i)),
		pro_status: i % 3 === 0 ? "pro" : "free", pro_expires_at: i % 3 === 0 ? hoursAgo(-350) : null
	}));
	await knex("users").insert(users);
	await knex("domains").insert(["work.example", "go.studio.example", "notes.example"].map((address, i) => ({
		id: i + 1, uuid: randomUUID(), address, homepage: "https://" + address, user_id: [null, 1, 4][i], created_at: hoursAgo(90 - i * 31)
	})));
	const addresses = ["archive", "help", "library", "feed", "assets", "audio", "workshop", "podcast", "launch", "design", "summer", "notes", "guide"];
	await knex("links").insert(addresses.map((address, i) => ({
		id: i + 1, address, uuid: randomUUID(), target: i === 10 ? "ipfs://bafybeiexample" : "https://example.org/" + address,
		domain_id: i === 12 ? 2 : i === 11 ? 3 : null, user_id: [4, 2, 8, 2, 1, 7, 2, 8, 3, null, 7, 4, 1][i],
		visit_count: [0, 17, 103, 970, 11, 92, 63, 1802, 0, 94, 304, 621, 1284][i],
		description: ["", "", "", "", "", "", "Workshop materials", "New episodes", "Launch page", "Design resources", "Summer collection", "Release notes", "Getting started"][i],
		paid: i === 11, payment_amount: i === 11 ? "4.50" : null, payment_core_id: i === 11 ? "cb12" + "1".repeat(40) : null,
		banned: i === 8, password: i === 9 ? "protected" : null, created_at: hoursAgo((12 - i) ** 2 + 0.1)
	})));
	const payments = [1, 2, 3].map(id => ({
		link_id: 12, transaction_id: randomUUID(), amount: "4.50", currency: "USDX", created_at: hoursAgo(id)
	}));
	await knex("paid_link_payments").insert(payments);
	await knex("refund_requests").insert(["pending", "failed", "sent"].map((status, i) => ({
		link: "https://notes.example/notes", sender_email: users[i].email, seller_email: users[3].email,
		link_id: 12, status, description: "I purchased the same download twice.", transaction_id: payments[i].transaction_id,
		created_at: hoursAgo(i + 1), delivery_error: i === 1 ? "Message could not be delivered" : null
	})));
	return users;
}

test("administration", async t => {
	const directory = mkdtempSync(join(tmpdir(), "432-admin-test-"));
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const origin = "http://localhost:" + server.address().port;
	Object.assign(process.env, {
		DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "test.sqlite"), DATABASE_URL: "",
		DEFAULT_DOMAIN: "432.example", REDIS_ENABLED: "false", ADMIN_COREIDS: "",
		BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: randomUUID(), TRUST_PROXY: "false",
		NODE_APP_INSTANCE: "1", NODE_ENV: "test", PRO_MEMBERSHIP: "true"
	});
	const knex = require("../server/knex");
	t.after(async () => {
		server.close();
		await knex.destroy();
		rmSync(directory, { recursive: true, force: true });
	});
	await knex.migrate.latest({ directory: "server/migrations" });
	const users = await seed(knex);
	server.on("request", require("../server/server"));
	const anonymous = await fetch(origin + "/admin", { headers: { Accept: "text/html" }, redirect: "manual" });
	assert.equal(anonymous.headers.get("location"), "/login?returnTo=/admin");
	const regular = await fetch(origin + "/admin", { headers: { "x-api-key": users[0].apikey } });
	assert.equal(regular.status, 401);

	for (const engine of [chromium, webkit]) await t.test(engine.name(), async t => {
		const browser = await engine.launch();
		t.after(() => browser.close());
		const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
		page.setDefaultTimeout(5500);
		const issues = [];
		page.on("pageerror", e => issues.push(e.message));
		await page.route("**/*", route => {
			const req = route.request();
			return req.url().startsWith(origin + "/")
				? route.continue({ headers: { ...req.headers(), "x-api-key": users[5].apikey } })
				: route.abort();
		});
		const rows = page.locator(".admin-table tbody tr");
		const first = rows.first();
		const panel = page.locator("#admin-results");
		const search = page.locator(".admin-search input");
		const dialog = page.locator("#admin-table-dialog[open]");
		const total = value => panel.locator('[data-total="' + value + '"]').waitFor();
		const close = async () => {
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "hidden" });
		};
		const checkWidth = async () => {
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
			assert.ok(overflow <= 0, page.url() + " overflowed by " + overflow + "px");
		};
		const tab = async view => {
			await page.locator("#tab-" + view).click();
			await page.locator('[data-view="' + view + '"] .admin-table').waitFor();
			await checkWidth();
		};
		await page.goto(origin + "/admin");
		await first.waitFor();
		assert.equal(await rows.count(), 10);
		await total(13);
		await page.keyboard.press("/");
		assert.ok(await search.evaluate(el => el === document.activeElement));
		await search.fill("https://go.studio.example/guide");
		await total(1);
		await first.locator('[aria-label="Edit link"]').click();
		const updated = "Edited in " + engine.name();
		await dialog.locator('[name="description"]').fill(updated);
		await dialog.locator('[name="address"]').fill("invalid alias");
		await dialog.getByText("Save changes").click();
		await dialog.locator("#dialog-error[role=alert]").filter({ hasText: "not valid" }).waitFor();
		assert.equal(await dialog.locator('[name="description"]').inputValue(), updated);
		await dialog.locator('[name="address"]').fill("guide");
		await dialog.getByText("Save changes").click();
		await dialog.waitFor({ state: "hidden" });
		await first.getByText(updated).waitFor();
		assert.equal(await search.inputValue(), "https://go.studio.example/guide");
		await search.fill("no-results-in-this-test");
		await panel.getByText("No matching links").waitFor();
		await panel.getByText("Clear all filters").click();
		await total(13);

		await page.locator('[data-sort="views"]').click();
		await page.locator('[aria-sort="descending"] [data-sort="views"]').waitFor();
		assert.match(await first.innerText(), /1,802/);
		await page.getByLabel("Next page").click();
		await panel.locator('[data-skip="10"]').waitFor();
		assert.equal(await rows.count(), 3);
		await page.locator(".admin-filter-toggle").click();
		await page.locator('#admin-extra [name="user"]').fill("9river");
		await total(3);
		assert.equal(await panel.locator(".admin-pager").getAttribute("data-skip"), "0");
		await page.locator("#admin-filters [data-reset]").click();
		await total(13);
		await page.locator('[name="protocol"]').selectOption("ipfs");
		await total(1);
		await first.locator("summary").click();
		await first.getByText("Ban link").click();
		await dialog.getByText("Ban link?").waitFor();
		assert.equal(await dialog.locator('input[name="host"]').count(), 0);
		await dialog.getByText("Cancel").click();
		await first.locator("summary").click();
		await first.getByText("Delete link").click();
		await dialog.getByText("Delete link?").waitFor();
		await close();
		await first.getByLabel("Show QR code").click();
		await dialog.locator(".qr-code canvas, .qr-code img").first().waitFor({ state: "attached" });
		await close();

		await tab("users");
		await search.fill("9river");
		await total(1);
		assert.match(await first.innerText(), /9river@example.org/);
		for (const action of ["Grant Pro", "Suspend Pro"]) {
			await first.getByText(action).click();
			await dialog.locator(".confirm").click();
			await dialog.locator(".icon.success").waitFor();
			await close();
		}
		await first.getByText("Grant Pro").waitFor();
		await page.locator("#admin-filters [data-reset]").click();
		await total(8);
		assert.equal(await rows.filter({ hasText: "support@example.org" }).locator(".admin-danger").count(), 0);

		await page.setViewportSize({ width: 375, height: 812 });
		await checkWidth();
		await page.getByLabel("Create user").click();
		await dialog.locator('[name="email"]').fill("test@example.org");
		await dialog.locator('[type="submit"]').click();
		await dialog.locator(".icon.success").waitFor();
		await close();
		await total(9);
		await page.locator("#tab-users strong").filter({ hasText: "9" }).waitFor();
		assert.match(await first.innerText(), /test@example.org/);
		await first.locator("summary").click();
		await first.getByText("Delete user").click();
		await dialog.locator(".confirm").click();
		await dialog.locator(".icon.success").waitFor();
		await close();
		await total(8);

		await tab("domains");
		await page.locator(".admin-tools").getByText("Add domain").click();
		await dialog.locator('[name="address"]').fill("docs.example.org");
		await dialog.locator('[type="submit"]').click();
		await dialog.locator(".icon.success").waitFor();
		await close();
		await total(4);
		assert.match(await first.innerText(), /docs.example.org/);
		await first.locator("summary").click();
		await first.getByText("Delete domain").click();
		await dialog.locator(".confirm").click();
		await dialog.locator(".icon.success").waitFor();
		await close();
		await total(3);
		await first.locator(".admin-primary a").click();
		await page.locator('[data-view="links"] [data-total="1"]').waitFor();
		assert.equal(await page.locator('[name="domain"]').inputValue(), "notes.example");
		await checkWidth();
		await page.locator("#admin-filters [data-reset]").click();
		await total(13);
		await page.locator("[data-sort-mobile]").selectOption("earnings:desc");
		await first.getByText("13.50 USDX").waitFor();
		await checkWidth();

		await tab("payments");
		await search.fill("notes.example/notes");
		await panel.locator(".admin-filtered").waitFor();
		assert.equal(await rows.count(), 3);
		await tab("refunds");
		await page.locator('select[name="status"]').selectOption("failed");
		await total(1);
		await first.getByText("Details").click();
		await dialog.getByText("Message could not be delivered").waitFor();
		await checkWidth();
		await close();
		await page.setViewportSize({ width: 320, height: 640 });
		await checkWidth();
		await tab("links");
		await page.locator(".admin-filter-toggle").click();
		await page.locator('select[name="anonymous"]').selectOption("true");
		await total(1);
		await checkWidth();
		assert.deepEqual(issues, []);
	});
});
