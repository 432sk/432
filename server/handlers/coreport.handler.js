const env = require("../env");
const coreport = require("../coreport");
const query = require("../queries");
const mail = require("../mail");
const utils = require("../utils");

async function verifyCorePortSignature(req, options = {}) {
	const signatureHeader = req.get("X-JWS-Signature");
	if (!signatureHeader) {
		const error = new Error("Missing CorePort webhook signature.");
		error.statusCode = 401;
		throw error;
	}

	const signatureParts = signatureHeader.split(".");
	if (signatureParts.length !== 3 || signatureParts[1] !== "") {
		const error = new Error("Invalid CorePort webhook signature format.");
		error.statusCode = 401;
		throw error;
	}

	const key = await coreport.getPublicKey(options);
	const { flattenedVerify } = await import("jose");
	const { protectedHeader } = await flattenedVerify({
		protected: signatureParts[0],
		payload: req.rawBody,
		signature: signatureParts[2]
	}, key, {
		algorithms: ["ES256"],
		crit: { b64: false }
	});
	if (protectedHeader.b64 !== false || !protectedHeader.crit?.includes("b64")) throw new Error("Invalid CorePort JWS.");
}

async function pro(req, res) {
	if (utils.isAdmin(req.user)) throw new utils.CustomError("Pro is included with your admin account.", 400);
	const returnURL = new URL("/pro", env.BETTER_AUTH_URL || "https://" + env.DEFAULT_DOMAIN);
	return coreport.start(res, {
		user: req.user, plan: req.body?.plan, amount: req.body?.amount,
		quotedPrice: req.body?.quoted_price, returnURL
	});
}

function getWebhookCustomData(body) {
	let data = body.customData;
	if (typeof data === "string") {
		try { data = JSON.parse(data); } catch { return null; }
	}
	return data && typeof data === "object" ? data : null;
}

function getExtensionMilliseconds(amount, options = {}) {
	const monthlyPrice = Number(options.monthlyPrice ?? env.PRO_PRICE);
	const receivedAmount = Number(amount);
	if (!Number.isFinite(monthlyPrice) || monthlyPrice <= 0) return null;
	if (!Number.isFinite(receivedAmount) || receivedAmount <= 0) return null;

	const days = options.termDays ?? (receivedAmount / monthlyPrice * coreport.MONTH_DAYS);
	return days * 86_400_000;
}

// Compare token amounts before rounding to the two decimals shown in reports.
function units(value) {
	if (!["number", "string"].includes(typeof value) || !/^\d{1,12}(?:\.\d{1,18})?$/.test(String(value))) return null;
	const [whole, fraction = ""] = String(value).split(".");
	return BigInt(whole + fraction.padEnd(18, "0"));
}

function matches(value, expected) {
	return typeof value === "string" && value.toLowerCase() === expected.toLowerCase();
}

function verifiedPayout(body, order) {
	const price = units(order.amount);
	const amount = units(body.amount);
	if (!price || !amount || amount < price || order.currency !== coreport.CURRENCY) return null;
	if (!matches(body.receiverCoreId, order.receiver) || !matches(body.currency, order.currency)) return null;
	if (body.amountStatus != null && !["full", "overpaid"].includes(body.amountStatus)) return null;
	if (body.paidOut === false || body.minterError || body.minterSuccess === false) return null;
	if (order.signed && (body.merchantVerified !== true || units(body.linkAmount) !== price ||
		!matches(body.linkCurrency, "USD"))) return null;

	// PayTo reports the sweep separately from the requested recipient and coin.
	// CorePay uses paymentId and pays the receiver directly. Card payouts mint.
	const corePay = !!body.paymentId && !body.transactionId;
	if (corePay) {
		if (!matches(body.addressTo, order.receiver) || !matches(body.expectedCurrency, order.currency) ||
			units(body.expectedAmount) !== price) return null;
	} else if (body.paymentIntentId) {
		if (body.minterSuccess !== true) return null;
	} else if (body.paidOut !== true || !matches(body.receiverAddress, order.receiver) ||
		!matches(body.paidCurrency, order.currency)) return null;

	const net = units(corePay ? body.amount : body.netAmount);
	if (!net || net > amount) return null;
	if (order.collector) {
		const splits = body.splits;
		if (!Array.isArray(splits) || splits.length !== 1 || !matches(splits[0]?.coreId, order.collector)) return null;
		const paidFee = units(splits[0].amount);
		const fee = price * units(order.fee_percent) / units(100);
		// CorePort rounds individual payout legs to token precision. Only
		// accept a rounding difference when the full quoted price arrived.
		const micro = units("0.000001");
		if (!paidFee || paidFee + net < price || paidFee + micro < fee || net + micro < price - fee) return null;
	} else if (net < price) return null;

	return Number((net + units("0.005")) / units("0.01")) / 100;
}

async function webhook(req, res) {
	try {
		await verifyCorePortSignature(req);
	} catch (err) {
		const statusCode = err.statusCode || 401;
		res.status(statusCode).json({ error: "Invalid CorePort webhook signature." });
		return;
	}

	const body = req.body;
	if (body.status !== "completed") return res.status(202).json({ ok: true, ignored: true });

	const transactionId = body.transactionId ?? body.paymentId;
	if (typeof transactionId !== "string" || !transactionId.trim() || transactionId.length > 255) {
		return res.status(400).json({ error: "Missing CorePort transaction ID." });
	}
	const order = await query.checkout.find(getWebhookCustomData(body)?.checkoutId);
	if (!order) return res.status(404).json({ error: "Unknown CorePort checkout." });
	const payout = verifiedPayout(body, order);
	if (payout === null) return res.status(400).json({ error: "Payment does not match the USDX checkout." });
	if (order.transaction_id) return res.json({ ok: true, duplicate: true });

	if (order.link_id) {
		const inserted = await query.link.recordPaidLinkPayment({
			checkoutId: order.id,
			transactionId,
			linkId: order.link_id,
			amount: payout,
			currency: order.currency
		});
		return res.json({ ok: true, duplicate: !inserted });
	}

	const userId = order.user_id;
	// Only the server's saved quote can award a fixed term, including the annual bonus.
	const extensionMilliseconds = getExtensionMilliseconds(order.amount, {
		monthlyPrice: order.monthly_price,
		termDays: order.pro_term_days
	});
	if (!Number.isFinite(extensionMilliseconds) || extensionMilliseconds <= 0) {
		return res.status(400).json({ error: "Invalid Pro checkout term." });
	}
	const result = await query.user.extendProFromCorePortPayment({
		checkoutId: order.id,
		transactionId,
		userId,
		extensionMilliseconds
	});

	if (result.notFound) {
		res.status(404).json({ error: "User not found." });
		return;
	}

	if (!result.duplicate && result.stillInGrace && env.CLOUDFLARE_EMAIL_ENABLED) {
		try {
			await mail.sendProGracePaymentEmail(result.updatedUser);
			await query.user.markProGraceNotified({ ...result.updatedUser, pro_expires_at: utils.dateToUTC(result.proExpiresAt) });
		} catch (error) {
			// The pending notification is retried by the grace-period job.
			console.error(`Pro grace payment email failed for user ${userId}:`, error.message);
		}
	}

	res.json({
		ok: true,
		still_in_grace: result.stillInGrace,
		duplicate: result.duplicate,
		pro_status: result.proExpiresAt ? "pro" : undefined,
		pro_expires_at: result.proExpiresAt?.toISOString() || null
	});
}

module.exports = {
	pro,
	webhook,
	__testing: {
		getExtensionMilliseconds,
		verifiedPayout,
		getWebhookCustomData,
		verifyCorePortSignature
	}
};
