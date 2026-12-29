const dns = require("node:dns");
const net = require("node:net");

const blockedAddresses = new net.BlockList();

[
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4]
].forEach(([address, prefix]) => blockedAddresses.addSubnet(address, prefix, "ipv4"));

[
	["::", 128],
	["::1", 128],
	["64:ff9b:1::", 48],
	["100::", 64],
	["2001:db8::", 32],
	["fc00::", 7],
	["fe80::", 10],
	["ff00::", 8],
	["::ffff:0:0", 104],
	["::ffff:a00:0", 104],
	["::ffff:6440:0", 106],
	["::ffff:7f00:0", 104],
	["::ffff:a9fe:0", 112],
	["::ffff:ac10:0", 108],
	["::ffff:c000:0", 120],
	["::ffff:c000:200", 120],
	["::ffff:c0a8:0", 112],
	["::ffff:c612:0", 111],
	["::ffff:c633:6400", 120],
	["::ffff:cb00:7100", 120],
	["::ffff:e000:0", 100],
	["::ffff:f000:0", 100]
].forEach(([address, prefix]) => blockedAddresses.addSubnet(address, prefix, "ipv6"));

function isLocalHostname(hostname) {
	const normalized = String(hostname || "").toLowerCase().replace(/\.$/, "");
	if (!normalized) return false;
	if (!normalized.includes(".")) return true;
	return normalized === "localhost"
		|| normalized.endsWith(".localhost")
		|| normalized.endsWith(".local")
		|| normalized.endsWith(".internal")
		|| normalized.endsWith(".home")
		|| normalized.endsWith(".lan");
}

function isBlockedAddress(address, family = net.isIP(address)) {
	if (!family) return false;
	return blockedAddresses.check(address, family === 6 ? "ipv6" : "ipv4");
}

async function isPublicDestination(value, lookup = dns.promises.lookup) {
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		return true;
	}

	if (!["http:", "https:", "ftp:"].includes(parsed.protocol)) return true;

	const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
	if (net.isIP(hostname)) return !isBlockedAddress(hostname);
	if (isLocalHostname(hostname)) return false;

	try {
		const addresses = await lookup(hostname, { all: true, verbatim: true });
		return addresses.length > 0 && addresses.every(({ address, family }) => !isBlockedAddress(address, family));
	} catch {
		return true;
	}
}

module.exports = {
	isBlockedAddress,
	isLocalHostname,
	isPublicDestination
};
