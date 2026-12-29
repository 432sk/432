const DEFAULT_CATEGORIES = [
	"Art", "Artificial Intelligence", "Books", "Business", "Cars", "Community",
	"Crypto", "Culture", "Design", "Do-It-Yourself (DIY)", "Education", "Hardware", "Environment",
	"Fashion", "Finance", "Food", "Gaming", "Government", "Health", "History",
	"Home", "Jobs", "Lifestyle", "Videos", "Music", "News", "Nonprofits",
	"Open Source", "Other", "Images", "Podcasts", "Politics", "Science",
	"Shopping", "Society", "Software", "Sports", "Technology", "Travel"
];

exports.up = async function(knex) {
	await knex.schema.createTable("directory_categories", table => {
		table.increments("id").primary();
		table.string("name", 100).notNullable().unique();
		table.boolean("active").notNullable().defaultTo(true);
		table.timestamps(false, true);
	});

	await knex("directory_categories").insert(DEFAULT_CATEGORIES.map(name => ({ name })));

	const linkColumns = [
		["fresh", table => table.boolean("fresh").notNullable().defaultTo(false).index()],
		["directory_category_id", table => table.integer("directory_category_id").unsigned().nullable()
			.references("id").inTable("directory_categories").onDelete("SET NULL").index()],
		["paid", table => table.boolean("paid").notNullable().defaultTo(false).index()],
		["payment_core_id", table => table.string("payment_core_id", 128).nullable()],
		["payment_amount", table => table.decimal("payment_amount", 18, 2).nullable()]
	];

	for (const [column, addColumn] of linkColumns) {
		if (!await knex.schema.hasColumn("links", column)) {
			await knex.schema.alterTable("links", addColumn);
		}
	}

	await knex.schema.createTable("paid_link_payments", table => {
		table.string("transaction_id").primary();
		table.integer("link_id").unsigned().notNullable()
			.references("id").inTable("links").onDelete("CASCADE").index();
		table.decimal("amount", 18, 2).notNullable();
		table.string("currency", 16).notNullable();
		table.timestamp("created_at").notNullable().defaultTo(knex.fn.now());
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists("paid_link_payments");
	await knex.schema.alterTable("links", table => {
		table.dropColumn("payment_amount");
		table.dropColumn("payment_core_id");
		table.dropColumn("paid");
		table.dropColumn("directory_category_id");
		table.dropColumn("fresh");
	});
	await knex.schema.dropTableIfExists("directory_categories");
};
