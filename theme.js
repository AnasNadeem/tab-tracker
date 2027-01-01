// Runs before the page is drawn, so it never flashes in the wrong colours.
// Follows the system unless light or dark was chosen.
(() => {
	const KEY = 'tab-tracker-theme'; // holds 'light' or 'dark', as in earlier versions
	const systemDark = matchMedia('(prefers-color-scheme: dark)');
	const chosen = () => localStorage.getItem(KEY) ?? 'system';
	const root = document.documentElement;

	function apply() {
		const choice = chosen();
		root.dataset.theme = choice === 'system' ? (systemDark.matches ? 'dark' : 'light') : choice;
		for (const input of document.querySelectorAll('[name="theme"]')) input.checked = input.value === choice;
	}

	function choose(choice) {
		if (choice === 'system') localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, choice);
		apply();
	}

	apply();
	document.addEventListener('DOMContentLoaded', apply);
	systemDark.addEventListener('change', apply);
	addEventListener('storage', apply); // changed on another page
	document.addEventListener('change', ({ target }) => { if (target.name === 'theme') choose(target.value); });
	document.addEventListener('keydown', (e) => {
		if (e.key.toLowerCase() !== 't' || e.ctrlKey || e.metaKey || e.altKey) return;
		choose(root.dataset.theme === 'dark' ? 'light' : 'dark');
	});
})();
