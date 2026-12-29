const assert = require("node:assert/strict");
const test = require("node:test");

const links = require("../server/handlers/links.handler");

const { parseReportedShortLink } = links.__reportTesting;

test("abuse reports accept complete short URLs and preserve the host port", () => {
	assert.deepEqual(parseReportedShortLink("http://localhost:3000/abc123"), {
		address: "abc123",
		host: "localhost:3000"
	});
});

test("abuse reports accept a short address and reject nested paths", () => {
	assert.deepEqual(parseReportedShortLink("abc123"), {
		address: "abc123",
		host: null
	});
	assert.equal(parseReportedShortLink("https://432.sk/folder/abc123"), null);
});
