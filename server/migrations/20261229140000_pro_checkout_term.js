exports.up = async function (knex) {
	await knex.schema.alterTable("coreport_checkouts", table => {
		// Existing and custom checkouts use the original amount and monthly_price.
		table.integer("pro_term_days").unsigned().nullable();
	});
};

exports.down = async function (knex) {
	await knex.schema.alterTable("coreport_checkouts", table => {
		table.dropColumn("pro_term_days");
	});
};
