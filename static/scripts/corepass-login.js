(() => {
	const root = document.querySelector("[data-corepass]");
	if (!root) return;
	const find = selector => root.querySelector(selector);
	const button = name => find(`[data-action="${name}"]`);
	const title = find("#login-title");
	const error = find("[data-error]");
	const status = find("[data-status]");
	const qr = find("[data-qr]");
	const open = find("[data-open]");
	const cancel = find("[data-cancel-prompt]");
	const titles = {
		choices: title.textContent,
		register: "Create your account",
		waiting: "Finish in CorePass",
		recover: "Recover your account",
		scan: "Approve in CorePass",
		replace: "Add a new passkey",
	};
	const destination = ["/links", "/settings", "/admin", "/pro", "/refunds", "/report"].includes(root.dataset.returnTo) ? root.dataset.returnTo : "/";
	const storageKey = "corepass.recovery";
	const timeout = 180_000;
	const sessionHelp = "We couldn’t confirm your sign-in. Allow cookies for this site and try again.";
	const expiredHelp = "This request expired. Go back and start a new one.";
	let step = "choices";
	let busy = false;
	let polling = false;
	let challenge;
	let waitStarted;
	let generation = 0;
	let pendingPrompt;

	function notice(element, message = "") {
		element.textContent = message;
		element.hidden = !message;
		if (message && element === error) element.scrollIntoView({ block: "nearest" });
	}

	function lock(value) {
		busy = value;
		for (const action of root.querySelectorAll("[data-action]")) action.disabled = value;
	}

	function show(next) {
		generation++;
		step = next;
		for (const panel of root.querySelectorAll("[data-step]")) panel.hidden = panel.dataset.step !== next;
		button("back").hidden = next === "choices";
		title.textContent = titles[next];
		title.focus({ preventScroll: true });
		notice(error);
		notice(status);
		if (next === "waiting") waitStarted = Date.now();
		if (next !== "scan") {
			qr.replaceChildren();
			open.removeAttribute("href");
			challenge = null;
			try { sessionStorage.removeItem(storageKey); } catch {}
		}
	}

	function failure(cause) {
		const name = cause.cause?.name || cause.name;
		const code = cause.code;
		if (cause.status === 429) return "Too many attempts. Wait a minute and try again.";
		if (code === "CHALLENGE_NOT_FOUND" || code === "RESTORE_CHALLENGE_EXPIRED") return expiredHelp;
		if (code === "RESTORE_OTHER_BROWSER") return "Return to the browser where you started recovery or start again here.";
		if (code === "SESSION_NOT_FOUND" || code === "SESSION_EXISTS" || code === "REGISTRATION_REQUIRED") return sessionHelp;
		if (code === "AAGUID_NOT_ALLOWED") return "Choose CorePass as the passkey provider when you save your passkey.";
		if (code === "ERROR_CEREMONY_ABORTED" || name === "AbortError") return "The passkey request was closed. Try again when you’re ready.";
		if (name === "NotSupportedError" || code === "UNSUPPORTED") return "This browser cannot use passkeys. Open the site in Safari or Chrome and enable CorePass in device settings.";
		if (name === "SecurityError" || ["ERROR_INVALID_DOMAIN", "ERROR_INVALID_RP_ID"].includes(code)) return "Open the site at its secure address to use passkeys.";
		if (name === "InvalidStateError" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return "This passkey is already registered. Try signing in or recovering your account.";
		if (code === "ERROR_AUTHENTICATOR_GENERAL_ERROR" || name === "UnknownError") return "CorePass returned no passkey. Check your fingerprint or Face ID settings and select CorePass as your passkey provider.";
		if (["PASSKEY_NOT_FOUND", "AUTH_CANCELLED"].includes(code) || ["NotAllowedError", "NotFoundError"].includes(name)) {
			return step === "choices"
				? "No passkey was returned. Choose your saved Core ID, create an account if you’re new, or recover an existing account."
				: "The passkey request didn’t finish. Choose CorePass in the device prompt and approve the request.";
		}
		if (name === "TimeoutError" || name === "TypeError") return "Couldn’t reach the site. Check your connection and try again.";
		return "CorePass couldn’t finish the request. Please try again.";
	}

	async function request(path, body) {
		const response = await fetch(path, {
			method: body ? "POST" : "GET",
			credentials: "same-origin", cache: "no-store",
			headers: body ? { "Content-Type": "application/json" } : {},
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout?.(20000),
		});
		const result = await response.json().catch(() => null);
		if (!response.ok || !result) throw Object.assign(new Error(), { status: response.status, code: result?.code });
		return result;
	}

	const current = () => request("/api/corepass/status");
	function proceed(state) {
		if (state.expired) {
			if (step !== "waiting") show("waiting");
			notice(error, state.recovering ? expiredHelp : "Your shared CorePass data expired. Go back and recover your account to confirm your Core ID again.");
		} else if (state.recovering) show("replace");
		else if (state.registered && state.hasPasskey) window.location.assign(destination);
		else if (state.hasPasskey && step !== "waiting") show("waiting");
	}

	async function confirm(sessionId) {
		notice(status, "Checking your sign-in…");
		for (const delay of [0, 350, 1000]) {
			if (delay) await new Promise(resolve => setTimeout(resolve, delay));
			const state = await current().catch(() => null);
			if (state?.hasPasskey && state.sessionId === sessionId) {
				proceed(state);
				return;
			}
		}
		throw Object.assign(new Error(), { code: "SESSION_NOT_FOUND" });
	}

	// Some mobile providers leave the browser promise pending after returning
	// to the tab. Stop waiting on cancel or expiry even if the device ignores abort.
	async function prompt(start, options) {
		let timer;
		const interrupted = new Promise((resolve, reject) => {
			pendingPrompt = {
				until: Date.now() + timeout,
				stop(expired) {
					reject(Object.assign(new Error(), { code: expired ? "CHALLENGE_NOT_FOUND" : "ERROR_CEREMONY_ABORTED" }));
					SimpleWebAuthnBrowser.WebAuthnAbortService.cancelCeremony();
				},
			};
			timer = setTimeout(() => pendingPrompt.stop(true), timeout);
		});
		cancel.hidden = false;
		try {
			return await Promise.race([start({ optionsJSON: { ...options, timeout } }), interrupted]);
		} finally {
			clearTimeout(timer);
			cancel.hidden = true;
			pendingPrompt = null;
		}
	}
	cancel.addEventListener("click", () => pendingPrompt?.stop(false));

	async function ceremony(register) {
		if (!window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn()) throw Object.assign(new Error(), { code: "UNSUPPORTED" });
		// Start the uncached options request directly from a tap. Safari requires
		// user activation. Leave time within the five-minute server challenge
		// for Android to switch to CorePass, unlock, approve and switch back.
		const path = "/api/auth/passkey/";
		const options = await request(path + (register ? "generate-register-options?name=CorePass" : "generate-authenticate-options"));
		const start = register ? SimpleWebAuthnBrowser.startRegistration : SimpleWebAuthnBrowser.startAuthentication;
		const { clientExtensionResults, ...response } = await prompt(start, options);
		notice(status, "Verifying your passkey…");
		const result = await request(path + (register ? "verify-registration" : "verify-authentication"),
			register ? { response, name: "CorePass" } : { response });
		if (!register) {
			if (!result.session?.id) throw Object.assign(new Error(), { code: "SESSION_NOT_FOUND" });
			return confirm(result.session.id);
		}
		show("waiting");
		await checkRegistration();
	}

	async function checkRegistration() {
		const state = await current();
		if (step !== "waiting") return;
		if (!state.hasSession || !state.hasPasskey) {
			show("choices");
			notice(error, "Registration wasn’t confirmed. If you already have an account, sign in or recover it.");
		} else {
			if (!state.expired) notice(status);
			proceed(state);
			if (step === "waiting" && !state.expired && Date.now() - waitStarted > 90_000) {
				notice(error, "Still waiting for your Core ID. Check CorePass for an approval request or return to sign in.");
			}
		}
	}

	function displayChallenge(value) {
		if (!value?.restoreId || !Number.isFinite(value.expiresAt) || value.expiresAt * 1000 <= Date.now()) {
			show("recover");
			notice(error, expiredHelp);
			return;
		}
		const params = new URLSearchParams({
			restoreId: value.restoreId, url: window.location.origin + "/webauthn/restore",
			signaturePath: value.signaturePath,
		});
		const uri = "corepass://passkey-restore?" + params;
		show("scan");
		challenge = value;
		// Only the public challenge survives a tab reload. The plugin also
		// requires the initiating browser's signed HttpOnly recovery cookie.
		try { sessionStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
		open.href = uri;
		qr.replaceChildren();
		new QRCode(qr, { text: uri, width: 224, height: 224, correctLevel: QRCode.CorrectLevel.M });
		qr.removeAttribute("title");
		notice(status, "Waiting for CorePass approval…");
	}

	async function poll() {
		if (polling || busy || document.hidden || !["waiting", "scan"].includes(step)) return;
		polling = true;
		const active = challenge;
		try {
			if (step === "waiting") await checkRegistration();
			else if (Date.now() >= active.expiresAt * 1000) {
				show("recover");
				notice(error, expiredHelp);
			} else {
				const result = await request("/webauthn/restore/complete", { restoreId: active.restoreId });
				if (active === challenge && result.ok && result.status === "completed") show("replace");
			}
		} catch (cause) {
			if (active && active === challenge && cause.status && cause.status < 500 && cause.code !== "RESTORE_INVALID_STATE") {
				show("recover");
				notice(error, failure(cause));
			} else if (["waiting", "scan"].includes(step)) notice(status, "Checking again when the connection returns…");
		} finally { polling = false; }
	}

	const actions = {
		login: () => ceremony(false),
		async register() {
			const state = await current();
			if (state.registered || state.recovering || state.hasPasskey) return proceed(state);
			// A browser may still hold a session from a retired sign-in method.
			if (state.otherSession) await request("/api/auth/sign-out", {});
			if (!state.hasSession) await request("/api/auth/sign-in/anonymous", {});
			show("register");
		},
		create: () => ceremony(true),
		check: checkRegistration,
		recover: () => show("recover"),
		start: async () => displayChallenge(await request("/webauthn/restore/init", {})),
		replace: () => ceremony(true),
		async back() {
			if (step === "register" || step === "waiting" || step === "replace") await request("/api/auth/sign-out", {});
			show("choices");
		},
	};

	for (const [action, handler] of Object.entries(actions)) {
		button(action).addEventListener("click", async () => {
			if (busy) return;
			generation++;
			lock(true);
			notice(error);
			notice(status, ["login", "create", "replace"].includes(action) ? "Waiting for your passkey…" : "");
			try { await handler(); }
			catch (cause) { notice(error, failure(cause)); }
			finally {
				lock(false);
				if (step !== "scan") notice(status);
			}
		});
	}

	const dialog = find("dialog");
	for (const link of root.querySelectorAll("[data-guide]")) {
		link.addEventListener("click", () => {
			const platform = link.dataset.guide;
			const name = platform === "ios" ? "iOS" : "Android";
			find("#guide-name").textContent = name + " passkey setup";
			const image = find("dialog img");
			image.alt = "Choosing CorePass as the passkey provider on " + name;
			image.src = "/images/passkey-guides/" + platform + ".gif?replay=" + Date.now();
			dialog.showModal();
		});
	}
	dialog.addEventListener("close", () => find("dialog img").removeAttribute("src"));
	dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });

	async function resume() {
		if (document.hidden) return;
		if (pendingPrompt) {
			if (Date.now() >= pendingPrompt.until) pendingPrompt.stop(true);
			else notice(status, "Waiting for your device to return the passkey. If you already approved and the prompt closed, cancel here and try again.");
			return;
		}
		if (busy) return;
		if (step === "waiting" || step === "scan") return poll();
		if (step !== "choices" && step !== "register") return;
		const check = generation;
		const state = await current().catch(() => null);
		if (!state || busy || check !== generation) return;
		if (state.registered || state.recovering || state.hasPasskey) proceed(state);
		else if (step === "choices") {
			try {
				const pending = JSON.parse(sessionStorage.getItem(storageKey));
				if (pending) displayChallenge(pending);
			} catch {}
		}
	}
	if (root.dataset.origin !== window.location.origin || !window.isSecureContext) {
		notice(error, "Use " + root.dataset.origin + " in a secure browser to sign in with CorePass.");
		return;
	}
	lock(false);
	document.addEventListener("visibilitychange", resume);
	window.addEventListener("pageshow", resume);
	if (document.readyState === "complete") void resume();
	window.setInterval(poll, 2500);
})();
