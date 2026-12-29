exports.up = async function(knex) {
	const existing = await knex("directory_categories")
		.where("name", "Do-It-Yourself (DIY)")
		.first();

	if (!existing) {
		await knex("directory_categories").insert({
			name: "Do-It-Yourself (DIY)",
			active: true
		});
	}
};

exports.down = async function(knex) {
	await knex("directory_categories")
		.where("name", "Do-It-Yourself (DIY)")
		.delete();
};
