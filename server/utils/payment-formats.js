const CustomError = require("./utils").CustomError;

async function getFormats(target) {
	if (typeof target !== "string" || target.length > 2040 || !/^payto:\/\//i.test(target)) return ["payto"];
	const { default: Payto } = await import("payto-rl");
	try {
		return new Payto(target).formats || ["payto"];
	} catch {
		return ["payto"];
	}
}

async function resolve(target, useGateway, requested, isPro, previous = "payto") {
	if (requested !== undefined && (typeof requested !== "string" || !requested)) {
		throw new CustomError("Invalid payment QR format.", 400);
	}
	if (requested && requested !== "payto" && !isPro) {
		throw new CustomError("Payment QR formats are available with Pro.", 403);
	}
	const enabled = useGateway && /^payto:\/\//i.test(target);
	const formats = enabled ? await getFormats(target) : ["payto"];
	if (requested && !formats.includes(requested)) {
		throw new CustomError("Payment QR format is not supported by this PayTo gateway target.", 400);
	}
	return requested || (formats.includes(previous) ? previous : "payto");
}

function gatewayTarget(target, format) {
	const gateway = target.replace(/^payto:\/\//i, "https://payto.money/://");
	// Older links retain their embedded presentation settings until edited.
	if (!format) return gateway;
	const url = new URL(gateway);
	url.searchParams.set("format", format);
	return url.href;
}

module.exports = { getFormats, resolve, gatewayTarget };
