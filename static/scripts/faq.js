const faq = document.getElementById("faq");
const search = faq.querySelector('input[type="search"]');
const results = faq.querySelector(".faq-results");
const topics = [...faq.querySelectorAll("section")].map(section => ({
	section,
	questions: [...section.querySelectorAll("details")].map(item => ({
		item,
		text: (section.querySelector("h2").textContent + " " + item.textContent).toLowerCase()
	}))
}));

function filterQuestions() {
	const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
	let count = 0;
	for (const { section, questions } of topics) {
		for (const { item, text } of questions) {
			item.hidden = !terms.every(term => text.includes(term));
			if (!item.hidden) count++;
		}
		section.hidden = questions.every(({ item }) => item.hidden);
	}
	results.hidden = !terms.length;
	results.querySelector('[role="status"]').textContent = count
		? `${count} matching ${count === 1 ? "question" : "questions"}`
		: "No matches. Try another word.";
}

function clearSearch() {
	search.value = "";
	filterQuestions();
}

faq.querySelector(".faq-search").hidden = false;
search.addEventListener("input", filterQuestions);
results.querySelector("button").addEventListener("click", () => {
	clearSearch();
	search.focus();
});
// Reveal the destination before the browser follows a topic link.
faq.addEventListener("click", event => {
	if (search.value && event.target.closest('a[href^="#"]')) clearSearch();
});

function markTopic() {
	for (const link of faq.querySelectorAll('nav a[href^="#"]')) {
		if (link.hash === location.hash) link.setAttribute("aria-current", "location");
		else link.removeAttribute("aria-current");
	}
}

window.addEventListener("hashchange", markTopic);
markTopic();
