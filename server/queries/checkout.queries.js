const knex = require("../knex");
const utils = require("../utils");

function create(checkout) {
	return knex("coreport_checkouts").insert(checkout);
}

async function find(id, scope = {}) {
	if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
	return knex("coreport_checkouts").where({ id, ...scope }).first();
}

// Run inside the same transaction as the grant. A second delivery or a
// second payment of the same checkout cannot grant another entitlement.
async function confirm(trx, id, transactionId) {
	const updated = await trx("coreport_checkouts")
		.where({ id }).whereNull("transaction_id")
		.update({ transaction_id: transactionId, paid_at: trx.fn.now() });
	return updated === 1;
}

function removeAbandoned() {
	const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
	return knex("coreport_checkouts").whereNull("transaction_id")
		.where("created_at", "<", utils.dateToUTC(cutoff)).del();
}

module.exports = { create, find, confirm, removeAbandoned };
