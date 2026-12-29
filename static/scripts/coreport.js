// A provider return can beat its webhook. Refresh only while the server
// reports a pending checkout, including a return via browser Back.
window.addEventListener("pageshow", event => {
	if (event.persisted) return window.location.reload();
	const forms = document.querySelectorAll('form[action^="/api/coreport/"]');
	for (const form of forms) {
		form.addEventListener("submit", () => {
			for (const checkout of forms) checkout.querySelector('button[type="submit"]').disabled = true;
		});
	}
	const pending = document.querySelector("[data-coreport-pending]");
	if (!pending) return;
	const url = new URL(location.href);
	pending.querySelector("[data-coreport-refresh]").href = url.href;
	for (const name of ["tx_hash", "request_id", "transaction_id", "asset", "amount", "action", "status"]) {
		url.searchParams.delete(name);
	}
	url.searchParams.set("coreport", "restart");
	pending.querySelector("[data-coreport-restart]").href = url.href;
	const retries = Number(history.state?.coreportRetries) || 0;
	if (retries < 10) {
		history.replaceState({ ...history.state, coreportRetries: retries + 1 }, "");
		setTimeout(() => location.reload(), 3000);
	}
});
