exports.up = async function(knex) {
	await knex.schema.alterTable("links", table => {
		table.string("payment_note", 500).nullable();
	});
};

exports.down = async function(knex) {
	await knex.schema.alterTable("links", table => {
		table.dropColumn("payment_note");
	});
};
