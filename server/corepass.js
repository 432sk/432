const { createHash } = require("node:crypto");
const knex = require("./knex");
const env = require("./env");

// A verified Core ID gets a permanent, non-deliverable alias in Kutt's email-based tables.
// The plugin treats .invalid addresses as reclaimable unfinished accounts.
function accountAlias(coreId) {
	return createHash("sha256").update(coreId.toUpperCase()).digest("hex") + "@corepass.example";
}

async function state(session) {
	const { user, session: record } = session || {};
	if (!user || (!user.isAnonymous && !user.isCorePass)) {
		return { hasSession: false, hasPasskey: false, registered: false, ...(user && { otherSession: true }) };
	}
	const userId = user.id;
	const [passkey, profile, restore] = await Promise.all([
		knex("passkey").where({ userId }).first("id"),
		knex("corepass_profile").where({ userId }).first("coreId", "providedTill"),
		record?.corepassRestoreId && knex("restore_challenge")
			.where({ id: record.corepassRestoreId, userId }).first("status", "expiresAt"),
	]);
	const now = Math.floor(Date.now() / 1000);
	const recovering = Boolean(record?.corepassRestoreId && restore?.status !== "finalized");
	const expired = recovering
		? !restore || restore.status !== "completed" || restore.expiresAt < now
		: profile?.providedTill != null && profile.providedTill < now;
	const registered = Boolean(user.isCorePass && !user.isAnonymous && passkey && profile?.coreId
		&& user.email === accountAlias(profile.coreId) && !recovering && !expired);
	return {
		hasSession: true, sessionId: record?.id, hasPasskey: Boolean(passkey),
		registered, recovering, expired, coreId: registered ? profile.coreId : undefined,
	};
}

// The plugin normally writes a shared email before onEnriched runs. That can
// collide with a retired account. Keep the signed payload intact for verification,
// but leave email assignment to onEnriched, which uses only the verified Core ID.
function profileAdapter(adapter) {
	return {
		...adapter,
		update(args) {
			if (args.model !== "user" || !args.update.email) return adapter.update(args);
			const { email, ...update } = args.update;
			return adapter.update({ ...args, update });
		},
	};
}

async function options(baseURL) {
	const { anonymous } = await import("better-auth/plugins");
	const { APIError, createAuthMiddleware, getSessionFromCtx } = await import("better-auth/api");
	const { passkey } = await import("@better-auth/passkey");
	const { corepassPasskey } = await import("better-auth-corepass-passkey");
	const { origin, hostname } = new URL(baseURL);
	const supportedAlgorithmIDs = [-7, -257];

	return {
		user: { additionalFields: {
			isCorePass: { type: "boolean", input: false, required: false, defaultValue: false },
		} },
		session: { additionalFields: {
			corepassRestoreId: { type: "string", input: false, required: false },
		} },
		disabledPaths: [
			"/sign-in/email", "/sign-up/email", "/sign-in/social", "/link-social", "/callback/google",
			"/passkey/delete-passkey", "/delete-anonymous-user",
		],
		hooks: {
			before: createAuthMiddleware(async ctx => {
				const path = ctx.path?.replace(/\/+$/, "");
				if (path === "/webauthn/data") {
					const adapter = profileAdapter(ctx.context.adapter);
					return { context: { context: { adapter } } };
				}
				// The plugin's restart flow removes a pre-passkey user. Never run it
				// over an existing session or registration.
				if (path === "/sign-in/anonymous") {
					if (ctx.body?.email || await getSessionFromCtx(ctx, { disableRefresh: true })) {
						throw new APIError("BAD_REQUEST", { code: "SESSION_EXISTS", message: "Finish your current sign-in or sign out first." });
					}
				}
				if (path !== "/passkey/generate-register-options" && path !== "/passkey/verify-registration") return;
				const session = await getSessionFromCtx(ctx, { disableRefresh: true });
				const current = await state(session);
				const registering = session?.user.isAnonymous && !current.hasPasskey;
				if (ctx.body?.createSession || (!registering && !(current.recovering && !current.expired))) {
					throw new APIError("FORBIDDEN", { code: "REGISTRATION_REQUIRED", message: "Start registration or recovery first." });
				}
			}),
		},
		plugins: [
			anonymous(),
			passkey({
				rpID: hostname,
				rpName: env.SITE_NAME,
				origin,
				authenticatorSelection: { residentKey: "required" },
				registration: { supportedAlgorithmIDs },
			}),
			corepassPasskey({
				supportedAlgorithmIDs,
				finalize: "after",
				publicKeyMismatch: "reject",
				deleteAccountWithoutPasskeyAfterMs: 0,
				allowRoutesBeforePasskey: ["/webauthn/data"],
				async onEnriched({ userId, coreId }) {
					await knex.transaction(async trx => {
						// Account access only needs the binding and its expiry.
						await trx("corepass_profile").where({ userId }).update({
							kycDoc: null, kyc: 0, o18y: 0, o21y: 0, backedUp: null,
						});
						await trx("user").where({ id: userId }).update({
							isAnonymous: false, isCorePass: true, emailVerified: false,
							email: accountAlias(coreId), updatedAt: trx.fn.now(),
						});
					});
				},
			}),
		],
	};
}

// The plugin issues a session before the replacement credential exists.
// Tie that session to its own challenge until the registration hook finalizes it.
async function bindRecovery(session, ctx) {
	if (ctx?.path?.replace(/\/+$/, "") === "/webauthn/restore/complete") {
		// If a previous attempt was abandoned after approval, only this
		// challenge may be selected by the plugin's replacement hook.
		await knex("restore_challenge").where({ userId: session.userId, status: "completed" })
			.whereNot("id", ctx.body.restoreId).update({ status: "superseded" });
		return { data: { ...session, corepassRestoreId: ctx.body.restoreId } };
	}
}

module.exports = { options, state, bindRecovery };
