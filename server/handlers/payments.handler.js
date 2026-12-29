const admin = require("./admin.handler");
const ICAN = require("@blockchainhub/ican");

const query = require("../queries");
const utils = require("../utils");

function printCoreId(coreId) {
	if (!coreId) return "";
	try {
		return ICAN.printFormat(coreId.toLowerCase());
	} catch {
		return coreId;
	}
}

async function getAdmin(req, res) {
	const { limit, skip } = req.context;
	const params = {
		limit,
		skip,
		user: req.query.user,
		link: req.query.link,
		core_id: req.query.core_id
	};

	const [payments, total] = await Promise.all([
		query.payment.getAdmin(params),
		query.payment.totalAdmin(params)
	]);

	const data = payments.map(payment => {
		const shortLink = utils.getShortURL(
			payment.address,
			payment.domain || payment.domain_name
		);

		return {
			...payment,
			amount_formatted: utils.formatCurrency(payment.amount, payment.currency),
			created_at_formatted: new Date(payment.created_at).toLocaleString("en-US"),
			payment_core_id_print: printCoreId(payment.payment_core_id),
			link: shortLink
		};
	});

	if (req.isHTML) {
		return admin.results(req, res, "payments", data, total);
	}

	res.send({ total, limit, skip, data });
}

module.exports = {
	getAdmin
};
