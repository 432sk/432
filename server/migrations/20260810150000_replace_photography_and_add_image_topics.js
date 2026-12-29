const IMAGE_TOPICS = [
	"Aerial & Drone", "Architecture", "Astrophotography", "Black & White",
	"Documentary", "Events", "Fashion", "Film Photography", "Fine Art", "Food",
	"Landscape", "Macro", "Nature & Wildlife", "Portrait", "Sports", "Street", "Travel", "Adult"
];

exports.up = async function(knex) {
	const photography = await knex("directory_categories").where({ name: "Photography" }).first();
	let images = await knex("directory_categories").where({ name: "Images" }).first();

	if (photography && !images) {
		await knex("directory_categories").where({ id: photography.id }).update({ name: "Images" });
		images = { ...photography, name: "Images" };
	} else if (photography && images) {
		await knex("links").where({ directory_category_id: photography.id }).update({ directory_category_id: images.id });
		await knex("directory_categories").where({ id: photography.id }).delete();
	}

	if (!images) return;
	const existing = await knex("directory_subcategories").where({ category_id: images.id }).select("name");
	const existingNames = new Set(existing.map(item => item.name));
	const missing = IMAGE_TOPICS.filter(name => !existingNames.has(name)).map(name => ({
		category_id: images.id,
		name,
		adult: name === "Adult",
		active: true
	}));
	if (missing.length) await knex("directory_subcategories").insert(missing);
};

exports.down = async function(knex) {
	const images = await knex("directory_categories").where({ name: "Images" }).first();
	if (!images) return;
	await knex("directory_subcategories").where({ category_id: images.id }).whereIn("name", IMAGE_TOPICS).delete();
	const photography = await knex("directory_categories").where({ name: "Photography" }).first();
	if (!photography) await knex("directory_categories").where({ id: images.id }).update({ name: "Photography" });
};
