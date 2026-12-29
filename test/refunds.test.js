const assert = require("node:assert/strict");
const test = require("node:test");

const refunds = require("../server/handlers/refunds.handler");

const { parseShortLink } = refunds.__testing;

test("refund links accept complete short URLs and preserve the host port", () => {
	assert.deepEqual(parseShortLink("http://localhost:3000/abc123"), {
		address: "abc123",
		host: "localhost:3000"
	});
});

test("refund links accept a short address and reject nested paths", () => {
	assert.deepEqual(parseShortLink("abc123"), {
		address: "abc123",
		host: null
	});
	assert.equal(parseShortLink("https://432.sk/folder/abc123"), null);
});
