const assert = require("node:assert/strict");
const test = require("node:test");

const {
	isBlockedAddress,
	isLocalHostname,
	isPublicDestination
} = require("../server/utils/public-destination");
const { formatCurrency } = require("../server/utils");

test("currency values use locale-aware USD formatting", () => {
	assert.equal(formatCurrency(1), "$1.00");
	assert.equal(formatCurrency("1234.5"), "$1,234.50");
	assert.equal(formatCurrency(null), "$0.00");
});

test("local and private IPv4 destinations are blocked", async () => {
	for (const address of [
		"0.0.0.0",
		"10.0.0.1",
		"127.0.0.1",
		"169.254.1.1",
		"172.16.0.1",
		"172.31.255.255",
		"192.168.1.1"
	]) {
		assert.equal(await isPublicDestination(`http://${address}`), false, address);
	}
	assert.equal(await isPublicDestination("https://172.0.0.1"), true);
	assert.equal(await isPublicDestination("https://8.8.8.8"), true);
});

test("local and private IPv6 destinations are blocked", async () => {
	for (const address of ["::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1"]) {
		assert.equal(await isPublicDestination(`http://[${address}]`), false, address);
	}
	assert.equal(await isPublicDestination("https://[2606:4700:4700::1111]"), true);
});

test("local hostnames and hostnames resolving to private addresses are blocked", async () => {
	assert.equal(isLocalHostname("localhost"), true);
	assert.equal(isLocalHostname("service.localhost"), true);
	assert.equal(isLocalHostname("router.local"), true);
	assert.equal(await isPublicDestination("http://localhost"), false);
	assert.equal(await isPublicDestination("http://intranet"), false);

	const privateLookup = async () => [
		{ address: "203.0.113.4", family: 4 },
		{ address: "192.168.1.4", family: 4 }
	];
	assert.equal(await isPublicDestination("https://example.com", privateLookup), false);
});

test("public hostnames and non-network link schemes remain allowed", async () => {
	const publicLookup = async () => [
		{ address: "93.184.216.34", family: 4 },
		{ address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 }
	];
	assert.equal(await isPublicDestination("https://example.com", publicLookup), true);
	assert.equal(await isPublicDestination("ipfs://bafybeigdyrzt"), true);
	assert.equal(await isPublicDestination("magnet:?xt=urn:btih:example"), true);
	assert.equal(isBlockedAddress("192.168.1.1"), true);
});
