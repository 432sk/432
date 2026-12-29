const assert = require("node:assert/strict");
const test = require("node:test");
process.env.CLOUDFLARE_EMAIL_ENABLED = "true";
process.env.CLOUDFLARE_EMAIL_ACCOUNT_ID = "test-account";
process.env.CLOUDFLARE_EMAIL_API_TOKEN = "test-token";
process.env.PRO_GRACE_PERIOD_DAYS = "7";
process.env.APP_ORIGIN = "https://432.example";
const { sendProGraceEmail, sendProGracePaymentEmail } = require("../server/mail");

test("grace email explains dates, protected-link deletion, key retention and renewal", async () => {
	let message;
	await sendProGraceEmail({ email: "user@example.com", pro_expires_at: "2026-10-20 12:00:00" }, async (url, options) => {
		message = JSON.parse(options.body);
		return new Response(JSON.stringify({ success: true, result: { queued: ["user@example.com"] } }));
	});
	assert.match(message.text, /October 27, 2026/);
	assert.match(message.text, /February 17, 2027/);
	assert.match(message.text, /Password-protected links will be permanently deleted/);
	assert.match(message.text, /oldest API key remains/);
	assert.match(message.html, /href="https:\/\/432.example\/pro">Extend Pro<\/a>/);
});


test("partial payment email says still in grace and gives the exact updated downgrade time", async () => {
	let message;
	await sendProGracePaymentEmail({ email: "user@example.com", pro_expires_at: "2026-10-18 12:00:00" }, async (url, options) => {
		message = JSON.parse(options.body);
		return new Response(JSON.stringify({ success: true, result: { queued: ["user@example.com"] } }));
	});
	assert.match(message.subject, /still in grace/);
	assert.match(message.text, /downgraded on October 25, 2026/);
	assert.match(message.text, /12:00 PM UTC/);
	assert.match(message.text, /does not restart a full grace period/);
	assert.match(message.text, /two days into grace, with five days remaining/);
	assert.match(message.html, />Extend Pro<\/a>/);
});
