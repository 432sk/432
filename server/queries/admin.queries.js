const knex = require("../knex");
const env = require("../env");
const { ROLES } = require("../consts");
const { getAdminCoreIds } = require("../utils");

// Match isAdmin for both positive and negated filters, including legacy accounts.
function adminUser(query) {
	query.where(legacy => legacy.whereNull("users.core_id").where("users.role", ROLES.ADMIN))
		.orWhere(corepass => corepass.whereNotNull("users.core_id").whereIn("users.core_id", getAdminCoreIds()));
}

// One round trip for the unfiltered counts in the admin navigation.
async function totals() {
	const [counts] = await knex.select({
		links: knex("links").count("*"),
		users: knex("users").count("*"),
		domains: knex("domains").count("*"),
		payments: knex("paid_link_payments").join("links", "links.id", "paid_link_payments.link_id").count("*"),
		refunds: knex("refund_requests").count("*")
	});
	return counts;
}

// CorePass aliases can start with digits. Only an entire numeric search is an ID.
function filterUser(query, value, idColumn) {
	if (!value) return;
	if (/^\d+$/.test(value)) {
		query.andWhere(idColumn, value);
	} else {
		query[knex.compatibleILIKE]("users.email", "%" + value + "%");
	}
}

// Match a pasted short URL as well as an address, destination or description.
function filterLink(query, value) {
	if (!value) return;
	const shortURL = "concat_ws('/', coalesce(domains.address, links.domain_name, ?), links.address)";
	query[knex.compatibleILIKE](
		knex.raw("concat_ws(' ', " + shortURL + ", links.target, links.description)", [env.DEFAULT_DOMAIN]),
		"%" + String(value).trim().replace(/^https?:\/\/(?=.)/i, "") + "%"
	);
}

module.exports = { totals, filterUser, filterLink, adminUser };
