const admin = require("./admin.handler");
const URL = require("node:url");

const env = require("../env");
const mail = require("../mail");
const query = require("../queries");
const utils = require("../utils");

const CustomError = utils.CustomError;

function formLocals(req, res, next) {
	res.locals.link_value = String(req.body.link || "").replace(/^https?:\/\//i, "");
	res.locals.description_value = req.body.description;
	res.locals.transaction_id_value = req.body.transaction_id;
	next();
}

async function findEligibleLink(value) {
	const parsed = parseShortLink(value);
	if (!parsed) return null;
	return query.refund.findSellerLink(parsed);
}

function parseShortLink(value) {
	const raw = String(value || "").trim();
	if (!raw) return null;

	if (!raw.includes("/") && !raw.includes(":")) {
		return { address: raw, host: null };
	}

	try {
		const normalized = /^(?:https?:)?\/\//i.test(raw) ? raw : `https://${raw}`;
		const parsed = new URL.URL(normalized);
		const parts = parsed.pathname.split("/").filter(Boolean);
		if (parts.length !== 1) return null;
		return {
			address: decodeURIComponent(parts[0]).replace(/\+$/, ""),
			host: utils.removeWww(parsed.host).toLowerCase()
		};
	} catch {
		return null;
	}
}

async function create(req, res) {
	const link = await findEligibleLink(req.body.link);
	if (!link) {
		throw new CustomError("We could not find an eligible paid link or its seller.", 404);
	}

	const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name);
	const refund = await query.refund.create({
		link_id: link.id,
		requester_user_id: req.user.id,
		link: shortURL.url,
		sender_email: req.user.email,
		seller_email: link.seller_email,
		description: req.body.description,
		transaction_id: req.body.transaction_id || null,
		status: "pending"
	});

	try {
		await mail.sendRefundRequestEmail(refund);
		await query.refund.update(refund.id, {
			status: "sent",
			sent_at: utils.dateToUTC(new Date()),
			delivery_error: null
		});
	} catch (error) {
		await query.refund.update(refund.id, {
			status: "failed",
			delivery_error: error.message
		});
		throw error;
	}

	if (req.isHTML) {
		res.render("partials/refunds/form", {
			message: "Your refund request was sent to the seller. They should respond within 7 days."
		});
		return;
	}

	res.status(201).send({
		message: "Refund request sent successfully.",
		id: refund.id
	});
}

async function lookup(req, res) {
	const link = await findEligibleLink(req.query.link);
	if (req.isHTML) {
		res.render("partials/refunds/link_status", {
			verified: !!link,
			message: link
				? "Paid link found. You can send your refund request."
				: "We could not find an eligible paid link or its seller."
		});
		return;
	}

	if (!link) {
		throw new CustomError("We could not find an eligible paid link or its seller.", 404);
	}

	const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name);
	res.send({ valid: true, link: shortURL.link });
}

async function getAdmin(req, res) {
	const { limit, skip } = req.context;
	const { search, status } = req.query;
	if (status && !["sent", "pending", "failed"].includes(status)) {
		throw new CustomError("Invalid delivery status.", 400);
	}
	const [data, total] = await Promise.all([
		query.refund.getAdmin({ limit, skip, search, status }),
		query.refund.totalAdmin({ search, status })
	]);

	const refunds = data.map(refund => ({
		...refund,
		created_at_formatted: new Date(refund.created_at).toLocaleString("en-US"),
		sent_at_formatted: refund.sent_at
			? new Date(refund.sent_at).toLocaleString("en-US")
			: null
	}));

	if (req.isHTML) {
		return admin.results(req, res, "refunds", refunds, total);
	}

	res.send({ total, limit, skip, data: refunds });
}

async function getAdminDetail(req, res) {
	const refund = await query.refund.findAdmin(req.params.id);
	if (!refund) throw new CustomError("Refund request not found.", 404);

	if (req.isHTML) {
		res.render("partials/admin/refunds/detail", {
			...refund,
			submitted: admin.timestamp(refund.created_at),
			sent: refund.sent_at && admin.timestamp(refund.sent_at)
		});
		return;
	}

	res.send(refund);
}

module.exports = {
	create,
	formLocals,
	getAdmin,
	getAdminDetail,
	lookup,
	__testing: { parseShortLink }
};
