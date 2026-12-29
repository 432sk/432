exports.up = async function (knex) {
	await knex.schema.alterTable("users", table => {
		table.string("core_id").nullable().unique();
	});

	// The internal alias was the only link between app accounts and Better Auth.
	const binding = knex("corepass_profile as profile")
		.join("user as auth", "auth.id", "profile.userId")
		.where("auth.isCorePass", true)
		.where("auth.isAnonymous", false)
		.whereColumn("auth.email", "users.email")
		.select(knex.raw("upper(trim(??))", ["profile.coreId"]));
	await knex("users").update({ core_id: binding });
};

exports.down = async function (knex) {
	await knex.schema.alterTable("users", table => {
		table.dropUnique("core_id");
		table.dropColumn("core_id");
	});
};
