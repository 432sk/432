exports.up = async function(knex) {
	const images = await knex("directory_categories").where({ name: "Images" }).first();
	if (!images) return;
	const adult = await knex("directory_subcategories")
		.where({ category_id: images.id, name: "Adult" })
		.first();
	if (adult) {
		await knex("directory_subcategories").where({ id: adult.id }).update({ adult: true, active: true });
		return;
	}
	await knex("directory_subcategories").insert({
		category_id: images.id,
		name: "Adult",
		adult: true,
		active: true
	});
};

exports.down = async function(knex) {
	const images = await knex("directory_categories").where({ name: "Images" }).first();
	if (images) {
		await knex("directory_subcategories").where({ category_id: images.id, name: "Adult" }).delete();
	}
};
