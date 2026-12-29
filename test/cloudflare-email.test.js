const assert = require("node:assert/strict");
const test = require("node:test");

const { __cloudflareEmail } = require("../server/mail");

const config = {
	CLOUDFLARE_EMAIL_ENABLED: true,
	CLOUDFLARE_EMAIL_ACCOUNT_ID: "account/id",
	CLOUDFLARE_EMAIL_API_TOKEN: "secret-token"
};

test("Cloudflare email uses the account endpoint and bearer token", async () => {
	let request;
	const fetchImpl = async (url, options) => {
		request = { url, options };
		return new Response(JSON.stringify({
			success: true,
			result: { delivered: ["user@example.com"], permanent_bounces: [], queued: [] }
		}), { status: 200, headers: { "Content-Type": "application/json" } });
	};

	const result = await __cloudflareEmail.sendCloudflareEmail({
		to: "user@example.com",
		from: { address: "notifications@432.sk", name: "432" },
		subject: "Expiration",
		text: "Your subscription expires soon."
	}, fetchImpl, config);

	assert.deepEqual(result.delivered, ["user@example.com"]);
	assert.equal(request.url, "https://api.cloudflare.com/client/v4/accounts/account%2Fid/email/sending/send");
	assert.equal(request.options.headers.Authorization, "Bearer secret-token");
	assert.equal(JSON.parse(request.options.body).from.address, "notifications@432.sk");
});

test("Cloudflare email surfaces permanent API errors", async () => {
	const fetchImpl = async () => new Response(JSON.stringify({
		success: false,
		errors: [{ code: 1000, message: "Sender domain not verified" }]
	}), { status: 400, headers: { "Content-Type": "application/json" } });

	await assert.rejects(
		__cloudflareEmail.sendCloudflareEmail({ text: "test" }, fetchImpl, config),
		/Sender domain not verified/
	);
});

test("expiration email HTML values are escaped", () => {
	assert.equal(
		__cloudflareEmail.escapeHtml('<script>"test" & more</script>'),
		"&lt;script&gt;&quot;test&quot; &amp; more&lt;/script&gt;"
	);
});
