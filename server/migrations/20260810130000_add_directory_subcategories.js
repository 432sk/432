const SUBCATEGORIES = {
	Books: [
		"Biography & Memoir", "Business & Economics", "Children & Young Adult",
		"Comics & Graphic Novels", "Cookbooks & Food", "Education & Reference", "Fiction",
		"Health & Wellness", "History", "Mystery & Thriller", "Nonfiction", "Poetry",
		"Religion & Spirituality", "Romance", "Science Fiction & Fantasy", "Self-Help", "Travel"
	],
	Videos: [
		"Action", "Animation", "Comedy", "Documentary", "Drama", "Family", "Fantasy",
		"Horror", "Romance", "Science Fiction", "Thriller", "Adult"
	],
	Music: [
		"Blues", "Classical", "Country", "Electronic", "Folk", "Hip-Hop", "Jazz",
		"Metal", "Pop", "R&B", "Reggae", "Rock", "Soundtracks"
	],
	Images: [
		"Aerial & Drone", "Architecture", "Astrophotography", "Black & White",
		"Documentary", "Events", "Fashion", "Film Photography", "Fine Art", "Food",
		"Landscape", "Macro", "Nature & Wildlife", "Portrait", "Sports", "Street", "Travel", "Adult"
	],
	Podcasts: [
		"Arts", "Business", "Comedy", "Education", "Fiction", "Government",
		"Health & Fitness", "History", "Kids & Family", "Leisure", "Music", "News",
		"Religion & Spirituality", "Science", "Society & Culture", "Sports",
		"Technology", "True Crime", "TV & Film"
	]
};

exports.up = async function(knex) {
	let videos = await knex("directory_categories").where({ name: "Videos" }).first();
	if (!videos) {
		videos = await knex("directory_categories").where({ name: "Movies" }).first();
		if (videos) {
			await knex("directory_categories").where({ id: videos.id }).update({ name: "Videos" });
			videos.name = "Videos";
		} else {
			const [created] = await knex("directory_categories").insert({ name: "Videos", active: true }, "*");
			videos = typeof created === "number"
				? await knex("directory_categories").where({ id: created }).first()
				: created;
		}
	}

	await knex.schema.createTable("directory_subcategories", table => {
		table.increments("id").primary();
		table.integer("category_id").unsigned().notNullable()
			.references("id").inTable("directory_categories").onDelete("CASCADE").index();
		table.string("name", 100).notNullable();
		table.boolean("adult").notNullable().defaultTo(false).index();
		table.boolean("active").notNullable().defaultTo(true);
		table.timestamps(false, true);
		table.unique(["category_id", "name"]);
	});

	await knex.schema.createTable("link_directory_subcategories", table => {
		table.integer("link_id").unsigned().notNullable()
			.references("id").inTable("links").onDelete("CASCADE").index();
		table.integer("subcategory_id").unsigned().notNullable()
			.references("id").inTable("directory_subcategories").onDelete("CASCADE").index();
		table.primary(["link_id", "subcategory_id"]);
	});

	const categories = await knex("directory_categories").whereIn("name", Object.keys(SUBCATEGORIES));
	const rows = categories.flatMap(category => SUBCATEGORIES[category.name].map(name => ({
		category_id: category.id,
		name,
		adult: ["Videos", "Images"].includes(category.name) && name === "Adult"
	})));
	await knex("directory_subcategories").insert(rows);
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists("link_directory_subcategories");
	await knex.schema.dropTableIfExists("directory_subcategories");
};
