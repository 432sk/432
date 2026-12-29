const UTM_COLUMNS = [
	"utm_campaigns",
	"utm_sources",
	"utm_mediums",
	"utm_contents",
	"utm_terms"
];

async function up(knex) {
	const existing = await Promise.all(
		UTM_COLUMNS.map(column => knex.schema.hasColumn("visits", column))
	);

	if (existing.every(Boolean)) return;

	await knex.schema.alterTable("visits", table => {
		UTM_COLUMNS.forEach((column, index) => {
			if (!existing[index]) table.jsonb(column).nullable();
		});
	});
}

async function down(knex) {
	const existing = await Promise.all(
		UTM_COLUMNS.map(column => knex.schema.hasColumn("visits", column))
	);

	if (!existing.some(Boolean)) return;

	await knex.schema.alterTable("visits", table => {
		UTM_COLUMNS.forEach((column, index) => {
			if (existing[index]) table.dropColumn(column);
		});
	});
}

module.exports = {
	up,
	down
};
