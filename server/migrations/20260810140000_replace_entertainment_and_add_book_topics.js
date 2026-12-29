const BOOK_TOPICS = [
	"Biography & Memoir", "Business & Economics", "Children & Young Adult",
	"Comics & Graphic Novels", "Cookbooks & Food", "Education & Reference", "Fiction",
	"Health & Wellness", "History", "Mystery & Thriller", "Nonfiction", "Poetry",
	"Religion & Spirituality", "Romance", "Science Fiction & Fantasy", "Self-Help", "Travel"
];

exports.up = async function(knex) {
	const entertainment = await knex("directory_categories").where({ name: "Entertainment" }).first();
	const hardware = await knex("directory_categories").where({ name: "Hardware" }).first();
	if (entertainment && !hardware) {
		await knex("directory_categories").where({ id: entertainment.id }).update({ name: "Hardware" });
	} else if (entertainment && hardware) {
		await knex("links").where({ directory_category_id: entertainment.id }).update({ directory_category_id: hardware.id });
		await knex("directory_categories").where({ id: entertainment.id }).delete();
	}

	const books = await knex("directory_categories").where({ name: "Books" }).first();
	if (!books) return;
	const existing = await knex("directory_subcategories").where({ category_id: books.id }).select("name");
	const existingNames = new Set(existing.map(item => item.name));
	const missing = BOOK_TOPICS.filter(name => !existingNames.has(name)).map(name => ({
		category_id: books.id,
		name,
		adult: false,
		active: true
	}));
	if (missing.length) await knex("directory_subcategories").insert(missing);
};

exports.down = async function(knex) {
	const books = await knex("directory_categories").where({ name: "Books" }).first();
	if (books) {
		await knex("directory_subcategories").where({ category_id: books.id }).whereIn("name", BOOK_TOPICS).delete();
	}
};
