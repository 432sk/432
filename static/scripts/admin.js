(() => {
	const workspace = document.getElementById("admin-workspace");
	if (!workspace) return;
	const form = document.getElementById("admin-filters");
	const results = document.getElementById("admin-results");
	const dialog = document.getElementById("admin-table-dialog");
	const message = document.getElementById("admin-notice");
	const search = form.querySelector(".admin-search input");
	const toggle = form.querySelector(".admin-filter-toggle");
	const extra = form.querySelector("#admin-extra");
	const { skip, limit, sort, direction } = form.elements;
	let delay, noticeTimer, restoreFocus;

	function notify(text) {
		clearTimeout(noticeTimer);
		message.textContent = text;
		noticeTimer = setTimeout(() => { message.textContent = ""; }, 3000);
	}

	function updateFilters() {
		const filled = root => [...root.querySelectorAll("input[type=search], select")].filter(field => field.value).length;
		form.querySelector("[data-reset]").hidden = !filled(form);
		if (!toggle) return;
		const count = filled(extra);
		const badge = toggle.querySelector("span");
		badge.hidden = !count;
		badge.textContent = count;
	}

	function load(offset = 0) {
		clearTimeout(delay);
		skip.value = Math.max(0, offset);
		updateFilters();
		form.requestSubmit();
	}

	toggle?.addEventListener("click", () => {
		extra.hidden = !extra.hidden;
		toggle.setAttribute("aria-expanded", String(!extra.hidden));
	});

	form.addEventListener("input", event => {
		if (event.target.type !== "search" || event.isComposing) return;
		clearTimeout(delay);
		skip.value = 0;
		updateFilters();
		delay = setTimeout(load, 300);
	});
	form.addEventListener("submit", () => clearTimeout(delay));
	form.addEventListener("change", event => {
		if (event.target.matches("select")) load();
	});

	results.addEventListener("change", event => {
		const field = event.target;
		if (field.matches("[data-limit-select]")) {
			limit.value = field.value;
			restoreFocus = "[data-limit-select]";
		} else if (field.matches("[data-sort-mobile]")) {
			[sort.value, direction.value] = field.value ? field.value.split(":") : ["", ""];
			restoreFocus = "[data-sort-mobile]";
		} else return;
		load();
	});

	function closeMenus(except) {
		for (const menu of results.querySelectorAll(".admin-more[open]")) {
			if (!menu.contains(except)) menu.open = false;
		}
	}
	document.addEventListener("focusin", event => closeMenus(event.target));
	document.addEventListener("click", event => closeMenus(event.target));
	document.addEventListener("keydown", event => {
		if (dialog.open) return;
		if (event.key === "Escape") {
			const menu = results.querySelector(".admin-more[open]");
			if (menu) {
				menu.open = false;
				menu.querySelector("summary").focus();
			}
		}
		if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey ||
			event.target.closest("input, textarea, select, [contenteditable]")) return;
		event.preventDefault();
		search.focus();
		search.select();
	});
	results.addEventListener("toggle", event => {
		const menu = event.target;
		if (!menu.matches(".admin-more[open]")) return;
		const list = menu.querySelector(".admin-options");
		const rect = menu.getBoundingClientRect();
		menu.classList.toggle("opens-up", rect.bottom + list.offsetHeight + 16 > innerHeight && rect.top > list.offsetHeight);
	}, true);

	workspace.addEventListener("click", async event => {
		const button = event.target.closest("button");
		if (!button) return;
		if (button.hasAttribute("data-qr-url")) {
			dialog.setAttribute("aria-label", "QR code");
		} else if (button.hasAttribute("data-reset")) {
			for (const field of form.querySelectorAll("select, input[type=search]")) field.value = "";
			search.focus();
			load();
		} else if (button.hasAttribute("data-refresh")) {
			htmx.trigger(document.body, "reloadMainTable");
		} else if (button.dataset.step) {
			load(Number(skip.value) + Number(button.dataset.step) * Number(limit.value));
			workspace.querySelector(".admin-panel").scrollIntoView({ block: "start" });
		} else if (button.dataset.sort) {
			const key = button.dataset.sort;
			const first = ["earnings", "views", "created_at"].includes(key) ? "desc" : "asc";
			const second = first === "asc" ? "desc" : "asc";
			const next = sort.value !== key ? first : direction.value === first ? second : "";
			sort.value = next ? key : "";
			direction.value = next;
			restoreFocus = '[data-sort="' + key + '"]';
			load();
		} else if (button.dataset.copy) {
			try {
				await navigator.clipboard.writeText(button.dataset.copy);
				button.classList.add("is-copied");
				setTimeout(() => button.classList.remove("is-copied"), 1600);
				notify("Copied to clipboard");
			} catch {
				const text = button.previousElementSibling;
				if (text) window.getSelection().selectAllChildren(text);
				notify("Select and copy the highlighted text");
			}
		}
	});

	workspace.addEventListener("htmx:beforeRequest", ({ detail }) => {
		if (detail.elt === form) results.setAttribute("aria-busy", "true");
		if (!detail.elt.hasAttribute("data-dialog")) return;
		const menu = detail.elt.closest("details");
		if (menu) {
			menu.open = false;
			menu.querySelector("summary").focus();
		}
		dialog.querySelector(".content-wrapper").replaceChildren();
		dialog.setAttribute("aria-label", detail.elt.getAttribute("aria-label") || "Admin actions");
		openDialog(dialog.id);
	});
	workspace.addEventListener("htmx:afterSwap", ({ detail }) => {
		if (detail.target === results) {
			const pager = results.querySelector(".admin-pager");
			if (!pager) return;
			// A deletion can remove the last record on the current page.
			if (Number(pager.dataset.skip) >= Number(pager.dataset.total) && Number(pager.dataset.skip) > 0) {
				load((Math.ceil(Number(pager.dataset.total) / Number(limit.value)) - 1) * Number(limit.value));
				return;
			}
			const mobileSort = results.querySelector("[data-sort-mobile]");
			if (mobileSort && sort.value) {
				const key = sort.value + ":" + direction.value;
				mobileSort.value = key === "created_at:desc" ? "" : key;
				results.querySelector('[data-sort="' + sort.value + '"]')?.closest("th")
					.setAttribute("aria-sort", direction.value === "desc" ? "descending" : "ascending");
			}
			if (restoreFocus) results.querySelector(restoreFocus)?.focus({ preventScroll: true });
			restoreFocus = null;
		} else if (dialog.open && dialog.contains(detail.target)) {
			const heading = dialog.querySelector("h2");
			dialog.setAttribute("aria-label", heading?.textContent || "Admin actions");
			dialog.querySelector(".box").scrollTop = 0;
			dialog.querySelector("form input:not([type=hidden]), input[type=datetime-local]")?.focus({ preventScroll: true });
		}
	});
	workspace.addEventListener("htmx:afterRequest", ({ detail }) => {
		const { elt, target, failed, xhr } = detail;
		if (elt === form) results.setAttribute("aria-busy", "false");
		if (!failed && xhr.status === 204 && elt.closest(".admin-edit")) {
			closeDialog();
			notify("Link updated");
		}
		if (!failed) return;
		const response = new DOMParser().parseFromString(xhr.responseText || "", "text/html");
		const reason = response.querySelector("#dialog-error .error, p.error")?.textContent || "Couldn’t load the request. Try again.";
		if (dialog.open && dialog.contains(target)) {
			const area = dialog.querySelector("#dialog-error") || dialog.querySelector(".content-wrapper");
			area.textContent = reason;
			area.setAttribute("role", "alert");
			area.scrollIntoView({ block: "nearest" });
		} else if (elt === form) {
			results.replaceChildren();
			const retry = document.createElement("button");
			retry.type = "button";
			retry.dataset.refresh = "";
			retry.textContent = "Try again";
			const alert = document.createElement("div");
			alert.className = "admin-empty";
			alert.setAttribute("role", "alert");
			alert.append(reason, retry);
			results.append(alert);
		} else notify(reason);
	});
	updateFilters();
})();
