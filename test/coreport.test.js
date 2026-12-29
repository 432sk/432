const assert = require("node:assert/strict");
const test = require("node:test");

const coreport = require("../server/handlers/coreport.handler");

const { __testing } = coreport;
const DAY = 24 * 60 * 60 * 1_000;

async function createSignedRequest(body, privateKey) {
	const rawBody = Buffer.from(JSON.stringify(body));
	const { FlattenedSign } = await import("jose");
	const { protected: protectedHeader, signature } = await new FlattenedSign(rawBody)
		.setProtectedHeader({ alg: "ES256", b64: false, crit: ["b64"] })
		.sign(privateKey);

	return {
		body,
		rawBody,
		get(name) {
			return name === "X-JWS-Signature"
				? `${protectedHeader}..${signature}`
				: undefined;
		}
	};
}

test("CorePort payment amounts extend Pro proportionally", () => {
	assert.equal(__testing.getExtensionMilliseconds(9, { monthlyPrice: 9 }), 30 * DAY);
	assert.equal(__testing.getExtensionMilliseconds(18, { monthlyPrice: 9 }), 60 * DAY);
	assert.equal(__testing.getExtensionMilliseconds(13.5, { monthlyPrice: 9 }), 45 * DAY);
	assert.equal(__testing.getExtensionMilliseconds(0, { monthlyPrice: 9 }), null);
});

test("a signed payment must cover the stored USDX price and the exact recipients", () => {
	const order = { receiver: "cb_seller", amount: "10.00", currency: "USDX", fee_percent: "2.00", collector: "cb_portal" };
	const payment = {
		paidOut: true, paidCurrency: "USDX", currency: "USDX", amount: "10.0007", netAmount: "9.800686",
		receiverCoreId: "CB_SELLER", receiverAddress: "cb_seller", splits: [{ coreId: "cb_portal", amount: "0.200014" }]
	};
	assert.equal(__testing.verifiedPayout(payment, order), 9.8);
	for (const change of [
		{ amount: "9.999999999999999999" }, { netAmount: "9.79" }, { currency: "XCB" },
		{ paidCurrency: "EURX" }, { receiverAddress: "someone_else" }, { paidOut: false },
		{ splits: null }, { splits: [{ coreId: "cb_else", amount: "0.2" }] },
		{ splits: [{ coreId: "cb_portal", amount: "0.01" }] },
		{ netAmount: null }, { amountStatus: "underpaid" }, { amount: [10] }
	]) assert.equal(__testing.verifiedPayout({ ...payment, ...change }, order), null, JSON.stringify(change));
});

test("a mint must have succeeded, and a Ping payment must reach the merchant in USDX", () => {
	const order = { receiver: "cb_seller", currency: "USDX", amount: "3.00" };
	const common = { receiverCoreId: "cb_seller", amount: "3.00", currency: "usdx" };
	const mint = { ...common, transactionId: "tx", paymentIntentId: "card", minterSuccess: true, netAmount: "3" };
	assert.equal(__testing.verifiedPayout(mint, order), 3);
	assert.equal(__testing.verifiedPayout({ ...mint, minterSuccess: false }, order), null);
	const ping = { ...common, paymentId: "ping", addressTo: "cb_seller", expectedAmount: "3", expectedCurrency: "usdx" };
	assert.equal(__testing.verifiedPayout(ping, order), 3);
	assert.equal(__testing.verifiedPayout({ ...ping, addressTo: "cb_else" }, order), null);
	assert.equal(__testing.verifiedPayout({ ...ping, expectedCurrency: "EURX" }, order), null);
});

test("CorePort supports object and JSON order references", () => {
	const customData = { checkoutId: "checkout" };
	assert.deepEqual(__testing.getWebhookCustomData({ customData }), customData);
	assert.deepEqual(__testing.getWebhookCustomData({ customData: JSON.stringify(customData) }), customData);
	assert.equal(__testing.getWebhookCustomData({ customData: "invalid" }), null);
});

test("CorePort detached ES256 JWS verifies the raw body", async () => {
	const { generateKeyPair, exportJWK } = await import("jose");
	const { publicKey, privateKey } = await generateKeyPair("ES256");
	const publicJwk = await exportJWK(publicKey);
	const req = await createSignedRequest({ status: "completed" }, privateKey);

	await __testing.verifyCorePortSignature(req, { verifyKeyJwk: publicJwk });

	await assert.rejects(
		() => __testing.verifyCorePortSignature({
			...req,
			rawBody: Buffer.from(JSON.stringify({ status: "failed" }))
		}, { verifyKeyJwk: publicJwk }),
		/signature|Signature|verify/i
	);
});
