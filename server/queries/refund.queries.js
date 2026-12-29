const knex = require("../knex");
const env = require("../env");
const utils = require("../utils");

function findSellerLink({ address, host }) {
	const query = knex("links")
		.select(
			"links.id",
			"links.uuid",
			"links.address",
			"links.target",
			"links.domain_name",
			"domains.address as domain",
			"users.id as seller_user_id",
			"users.email as seller_email"
		)
		.join("users", "links.user_id", "users.id")
		.leftJoin("domains", "links.domain_id", "domains.id")
		.where("links.address", address)
		.where("links.paid", true)
		.whereNotNull("users.email");

	const requestedHost = (host || env.DEFAULT_DOMAIN).toLowerCase();
	if (requestedHost) {
		query.where(builder => {
			builder
				.where("domains.address", requestedHost)
				.orWhere("links.domain_name", requestedHost);
			if (requestedHost === env.DEFAULT_DOMAIN.toLowerCase()) {
				builder.orWhere(defaultDomain => {
					defaultDomain
						.whereNull("links.domain_id")
						.whereNull("links.domain_name");
				});
			}
		});
	}

	return query.first();
}

async function create(data) {
	const [created] = await knex("refund_requests").insert(data, "*");
	const id = typeof created === "number" ? created : created.id;
	return knex("refund_requests").where({ id }).first();
}

function update(id, data) {
	return knex("refund_requests")
		.where({ id })
		.update({ ...data, updated_at: utils.dateToUTC(new Date()) });
}

function adminBase(search, status) {
	const query = knex("refund_requests")
		.leftJoin("links", "refund_requests.link_id", "links.id");

	if (status) query.where("refund_requests.status", status);
	if (search) {
		query[knex.compatibleILIKE](
			knex.raw("concat_ws(' ', refund_requests.link, refund_requests.sender_email, refund_requests.seller_email, refund_requests.description, refund_requests.transaction_id, refund_requests.status)"),
			`%${search}%`
		);
	}

	return query;
}

function getAdmin({ limit, skip, search, status }) {
	return adminBase(search, status)
		.select(
			"refund_requests.*",
			"links.uuid as link_uuid",
			"links.address as current_address",
			"links.domain_name",
		)
		.orderBy("refund_requests.created_at", "desc")
		.offset(skip)
		.limit(limit);
}

async function totalAdmin({ search, status }) {
	const result = await adminBase(search, status)
		.count("refund_requests.id as total")
		.first();
	return Number(result?.total) || 0;
}

function findAdmin(id) {
	return knex("refund_requests")
		.where({ id })
		.first();
}

module.exports = {
	create,
	findAdmin,
	findSellerLink,
	getAdmin,
	totalAdmin,
	update
};
