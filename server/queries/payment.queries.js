const { filterUser, filterLink } = require("./admin.queries");
const knex = require("../knex");

function baseQuery() {
	return knex("paid_link_payments")
		.join("links", "paid_link_payments.link_id", "links.id")
		.leftJoin("users", "links.user_id", "users.id")
		.leftJoin("domains", "links.domain_id", "domains.id");
}

function applyFilters(query, params = {}) {
	filterUser(query, params?.user, "users.id");
	filterLink(query, params.link);

	if (params.core_id) {
		const normalized = params.core_id.replace(/\s+/g, "");
		query[knex.compatibleILIKE]("links.payment_core_id", `%${normalized}%`);
	}

	return query;
}

function getAdmin(params) {
	const query = baseQuery().select(
		"paid_link_payments.transaction_id",
		"paid_link_payments.link_id",
		"paid_link_payments.amount",
		"paid_link_payments.currency",
		"paid_link_payments.created_at",
		"links.uuid as link_uuid",
		"links.address",
		"links.target",
		"links.description",
		"links.payment_core_id",
		"links.domain_name",
		"domains.address as domain",
		"users.id as user_id",
		"users.email"
	);

	applyFilters(query, params);

	return query
		.orderBy("paid_link_payments.created_at", "desc")
		.offset(params.skip)
		.limit(params.limit);
}

async function totalAdmin(params) {
	const query = baseQuery().count("paid_link_payments.transaction_id as total");
	applyFilters(query, params);
	const result = await query.first();
	return Number(result?.total) || 0;
}

module.exports = {
	getAdmin,
	totalAdmin
};
