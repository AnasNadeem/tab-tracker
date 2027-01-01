import { openKey, dayKey, readHistory, siteOf } from './store.js';
import { plural, formatTime, formatSpan, formatAgo, formatHour, formatDate } from './utils.js';
import { dayTotal, topSites, recentDayKeys, comparedToUsual } from './insights.js';
import { forgottenTabs, duplicateTabs } from './tabs.js';
import { html, draw, findIcons, icon, siteRow, firstHour, hourAxis, enableReadouts, keepFresh } from './ui.js';

const REFRESH_MS = 10_000;
const FEW = 5; // forgotten tabs listed before "Show all"
const MIN_DIFF_MS = 5 * 60 * 1000; // closer to usual than this is "about the same"
const CLOSE_WAIT_MS = 1000;
const FULL_BAR_MS = 30 * 60 * 1000; // so that a quiet day does not look like a busy one

const { local } = chrome.storage;
const sections = Object.fromEntries([...document.querySelectorAll('section')].map((section) => [section.id, section]));
const details = document.getElementById('details');

let view = 'today';
let items = new Map(); // what the open list shows, by the data-id of its rows
let forgotten = []; // the tabs the buttons below the list act on
let duplicates = [];
const unchecked = new Set(); // forgotten tabs to leave alone
let showAll = false;
const closings = []; // tabs closed from here, a list for each time, for Undo
let notice = null; // what the last button did

const svg = (paths, size = 16) => html`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
	stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const NEXT = svg(html`<path d="m9 6 6 6-6 6"/>`);
const BACK = svg(html`<path d="m15 6-6 6 6 6"/>`);
const COPY = svg(html`<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>`);
const DONE = svg(html`<path d="m5 12 5 5 9-10"/>`);
const CUP = svg(html`<path d="M4 9h13v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM17 10h1a3 3 0 0 1 0 6h-1M8 2v3M13 2v3"/>`, 18);

// --- Today

async function drawToday(isLatest) {
	const now = Date.now();
	const stored = await local.get([...recentDayKeys(now), 'whatsNew']);
	const today = stored[dayKey(now)];
	const { top, others } = topSites(today?.sites, 5);

	const show = () => isLatest() && draw(sections.today, html`
		${stored.whatsNew && html`
			<div class="note">
				<p>Your totals may be lower than before. Time now counts only while you are using a tab. Earlier versions also counted time you were away.</p>
				<button data-do="dismissNote">Got it</button>
			</div>`}
		<div class="summary">
			<h1 class="total">${formatTime(dayTotal(today))}</h1>
			<p class="sub">${describeToday(stored, now)}</p>
		</div>
		${hoursChart(today?.hours ?? [])}
		<ul class="sites">${top.map((entry) => siteRow(entry, top[0].ms))}</ul>
		${others.count > 0 && html`<p class="others sub">${formatTime(others.ms)} on ${plural(others.count, 'other site')}</p>`}
		<footer>
			<p class="sub">${habits(today)}</p>
			<a class="coffee" href="https://buymeacoffee.com/whoareyouanas" target="_blank" rel="noopener noreferrer"
				title="Buy me a coffee" aria-label="Buy me a coffee">${CUP}</a>
		</footer>`);

	show();
	await findIcons(top.map(({ site }) => site));
	show();
}

function describeToday(days, now) {
	if (!dayTotal(days[dayKey(now)])) return 'on websites today';
	const compared = comparedToUsual(days, now);
	if (!compared) return 'on websites today. Comparisons start after a few days.';
	const { diff, usual } = compared;
	if (Math.abs(diff) < MIN_DIFF_MS) return `About the same as a usual ${usual} by now`;
	return `${formatTime(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than a usual ${usual} by now`;
}

function hoursChart(hours) {
	const first = firstHour(hours);
	const full = Math.max(FULL_BAR_MS, ...hours);
	const busiest = hours.indexOf(Math.max(...hours));
	const bars = Array.from({ length: 24 - first }, (_, i) => first + i).map((hour) => {
		const ms = hours[hour] ?? 0;
		const tip = `${ms ? formatTime(ms) : 'Nothing'}, ${formatHour(hour)} to ${formatHour(hour + 1)}`;
		return html`<span data-tip="${tip}">${ms > 0 && html`<i style="height: ${Math.max(3, (ms / full) * 100).toFixed(1)}%"></i>`}</span>`;
	});
	const label = hours[busiest] > 0 ? `Time per hour today, most from ${formatHour(busiest)} to ${formatHour(busiest + 1)}` : 'Nothing recorded yet today';
	return html`
		<div class="chart">
			<div class="hours" role="img" aria-label="${label}">${bars}</div>
			<div class="scale">${hourAxis(first)}</div>
			<div class="readout"></div>
		</div>`;
}

function habits(today) {
	const { longest, switches = 0 } = today ?? {};
	const every = Math.round(dayTotal(today) / switches / 60_000);
	return html`
		${longest?.ms >= 60_000 ? html`<span class="strong">${formatTime(longest.ms)}</span> longest stretch, on ${longest.site}<br>` : 'Time counts while you are using a website.'}
		${switches > 0 && html`<span class="strong">${switches}</span> tab ${switches === 1 ? 'switch' : 'switches'}${every < 60 && `, about ${every < 2 ? 'one a minute' : `one every ${every} minutes`}`}`}`;
}

// --- Open tabs

const isChecked = (tab) => !unchecked.has(tab.id);
const domain = (url) => siteOf(url) ?? 'Browser page';
const chosen = () => forgotten.filter(isChecked);

async function drawTabs(isLatest) {
	const now = Date.now();
	const tabs = (await chrome.tabs.query({})).filter((tab) => !tab.incognito);
	const stored = await local.get(tabs.map((tab) => openKey(tab.id)));
	if (!isLatest()) return;
	items = new Map(tabs.map((tab) => [String(tab.id), { tab, title: tab.title, record: stored[openKey(tab.id)] }]));
	forgotten = forgottenTabs(tabs, now);
	duplicates = duplicateTabs(tabs);

	const spent = (tab) => stored[openKey(tab.id)]?.ms ?? 0;
	const others = tabs.filter((tab) => !forgotten.includes(tab)).sort((a, b) => spent(b) - spent(a));
	const canTell = tabs.some((tab) => tab.lastAccessed); // since Chrome 121
	const listed = showAll ? forgotten : forgotten.slice(0, FEW);

	draw(sections.tabs, html`
		${forgotten.length > 0 ? html`
			<div class="heading">
				<h1>${plural(forgotten.length, 'tab')} you have left behind</h1>
				<p class="sub">Not opened for over a week. Suspending frees their memory and keeps them in place.</p>
			</div>
			<ul>${listed.map((tab) => forgottenRow(tab, now))}</ul>
			${listed.length < forgotten.length && html`<button class="wide" data-do="showAll">Show all ${forgotten.length}</button>`}`
		: html`
			<div class="heading">
				<h1>${plural(tabs.length, 'tab')} open</h1>
				${canTell && html`<p class="sub">Nothing left behind.</p>`}
			</div>`}
		${duplicates.length > 0 && html`
			<div class="duplicates">
				<div>
					<p>${plural(duplicates.length, 'duplicate tab')}</p>
					<p class="sub clip" title="${duplicates.map((tab) => tab.title).join('\n')}">${duplicates.map((tab) => tab.title).join(', ')}</p>
				</div>
				<button class="button" data-do="closeDuplicates">Close ${duplicates.length === 1 ? 'it' : 'them'}</button>
			</div>`}
		${(forgotten.length > 0 || duplicates.length > 0) && html`<h2 class="subheading">${forgotten.length > 0 ? `${plural(others.length, 'other tab')}` : 'All tabs'}</h2>`}
		<ul>${others.map((tab) => openRow(tab, spent(tab)))}</ul>
		<div class="spacer"></div>
		${actions()}`);
}

const more = (id, title) => html`<button class="more" data-do="showDetails" data-id="${id}" title="Time on each page"
	aria-label="Time on each page: ${title}">${NEXT}</button>`;

const forgottenRow = (tab, now) => html`
	<li class="row" data-key="${tab.id}">
		<label class="row-main">
			<input type="checkbox" data-do="toggle" data-id="${tab.id}" ${isChecked(tab) && html`checked`}>
			<span class="row-text">
				<span class="clip" title="${tab.title}">${tab.title}</span>
				<span class="sub clip">${domain(tab.url)}${tab.discarded && ', suspended'}</span>
			</span>
			<span class="sub">${formatAgo(now - tab.lastAccessed)}</span>
		</label>
		${more(tab.id, tab.title)}
	</li>`;

const openRow = (tab, ms) => html`
	<li class="row" data-key="${tab.id}" ${tab.active && html`aria-current="true"`}>
		<button class="row-main" data-do="goToTab" data-id="${tab.id}">
			${icon(tab.url)}
			<span class="row-text">
				<span class="clip" title="${tab.title}">${tab.title || 'Untitled'}</span>
				<span class="sub clip">${domain(tab.url)}${tab.discarded && ', suspended'}${tab.audible && ', playing sound'}</span>
			</span>
			<span class="time">${formatTime(ms)}</span>
		</button>
		${more(tab.id, tab.title)}
	</li>`;

function actions() {
	if (!notice && !closings.length && !forgotten.length) return '';
	const awake = chosen().filter((tab) => !tab.discarded).length;
	return html`<div class="actions">
		${(notice || closings.length > 0) && html`<div class="result">
			<p role="status">${notice ?? `${plural(closings.at(-1).length, 'tab')} closed`}</p>
			${closings.length > 0 && html`<button class="button" data-do="undo">Undo close</button>`}
		</div>`}
		${forgotten.length > 0 && html`<div class="choices">
			<button class="button main" data-do="suspend" ${!awake && html`disabled`}>Suspend ${awake || ''}</button>
			<button class="button" data-do="closeForgotten" ${!chosen().length && html`disabled`}>Close ${chosen().length || ''}</button>
		</div>`}
	</div>`;
}

async function suspend() {
	const asked = chosen().filter((tab) => !tab.discarded);
	const results = await Promise.allSettled(asked.map((tab) => chrome.tabs.discard(tab.id)));
	const done = results.filter(({ value }) => value?.discarded).length;
	notice = !done ? 'Chrome did not suspend these tabs.'
		: `${countOf(done, asked.length)} suspended. ${done === 1 ? 'It reloads' : 'They reload'} when you open ${done === 1 ? 'it' : 'them'}.`;
}

async function closeTabs(asked) {
	// A page can ask before it closes, and Chrome does not answer until it has. So do not
	// wait for long, and see which ones really closed.
	const closing = Promise.allSettled(asked.map((tab) => chrome.tabs.remove(tab.id)));
	await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, CLOSE_WAIT_MS))]);
	const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
	const closed = asked.filter((tab) => !open.has(tab.id));
	if (closed.length) closings.push(closed);
	notice = `${countOf(closed.length, asked.length)} closed`;
}

const countOf = (done, asked) => (done === asked ? plural(done, 'tab') : `${done} of ${plural(asked, 'tab')}`);

async function undo() {
	const asked = closings.pop().sort((a, b) => a.windowId - b.windowId || a.index - b.index); // so each lands where it was
	const failed = [];
	for (const closedTab of asked) {
		const { url, windowId, index, groupId } = closedTab;
		const tab = await chrome.tabs.create({ url, windowId, index, active: false })
			.catch(() => chrome.tabs.create({ url, active: false })) // its window is gone
			.catch(() => null);
		if (!tab) failed.push(closedTab);
		if (tab && groupId > -1) await chrome.tabs.group({ groupId, tabIds: tab.id }).catch(() => {}); // so is its group
	}
	if (failed.length) closings.unshift(failed); // to try again, after any others
	notice = `${countOf(asked.length - failed.length, asked.length)} reopened`;
}

// --- History

async function drawHistory(isLatest) {
	const now = Date.now();
	const history = (await readHistory(local)).sort(([, a], [, b]) => b.end - a.end);
	if (!isLatest()) return;
	items = new Map(history.map(([key, record]) => [key, { title: record.pages.at(-1)?.title, url: record.pages.at(-1)?.url, record }]));

	// "Clear all" also deletes daily totals, so it is here even when no tab was closed.
	draw(sections.history, html`
		<div class="heading with-button">
			<div><h1>Closed tabs</h1><p class="sub">${history.length ? 'Kept for 7 days. Click one to reopen it.' : 'Tabs you close appear here for 7 days.'}</p></div>
			<button class="button" data-do="clearHistory">Clear all</button>
		</div>
		<ul>${[...items].map(([key, item]) => closedRow(key, item, now))}</ul>`);
}

const closedRow = (key, { title, url, record }, now) => html`
	<li class="row" data-key="${key}">
		<button class="row-main" data-do="reopen" data-id="${key}" ${!siteOf(url) && html`disabled`}>
			${icon(url)}
			<span class="row-text">
				<span class="clip" title="${title}">${title || 'Untitled'}</span>
				<span class="sub clip">${domain(url)}, ${formatAgo(now - record.end)}</span>
			</span>
			<span class="time">${formatTime(record.ms)}</span>
		</button>
		${more(key, title)}
	</li>`;

async function clearHistory() {
	if (!confirm('Delete all closed tabs and daily totals? This cannot be undone.')) return;
	// The background worker does this, so it cannot clash with time being saved
	const cleared = await chrome.runtime.sendMessage({ type: 'clear-history' });
	if (!cleared) alert('History could not be deleted. Please try again.');
}

// --- Details of one tab

function showDetails(id) {
	const { tab, title, record } = items.get(id);
	const open = (record?.end ?? Date.now()) - (record?.start ?? Date.now());
	draw(details, html`
		<button class="back" data-do="closeDetails">${BACK} Back</button>
		<div class="heading with-button">
			<div>
				<h1 id="detailsTitle">${title || 'Untitled'}</h1>
				<p class="sub">${formatTime(record?.ms)} in use${open >= 60_000 && `, ${tab ? 'open for' : 'was open for'} ${formatSpan(open)}`}</p>
			</div>
			${tab && html`<button class="button" data-do="goToTab" data-id="${id}">Go to tab</button>`}
		</div>
		<ul>${[...(record?.pages ?? [])].reverse().map(pageRow)}</ul>
		<div class="spacer"></div>`);
	details.showModal();
	details.scrollTop = 0;
}

function pageRow({ url, title, start, ms }) {
	const link = siteOf(url) ? html`href="${url}" target="_blank" rel="noopener noreferrer"` : ''; // only websites can be opened from here
	return html`
		<li class="page">
			<span class="row-text">
				<a class="page-title clip" title="${url}" ${link}>${title || url}</a>
				<span class="sub clip">${domain(url)}, ${formatDate(start, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
			</span>
			<span class="time">${formatTime(ms)}</span>
			<button class="more" data-do="copy" data-id="${url}" title="Copy address" aria-label="Copy address">${COPY}</button>
		</li>`;
}

// --- Everything that can be clicked, by its data-do

const handlers = {
	dismissNote: () => local.remove('whatsNew'),
	showAll: () => { showAll = true; },
	toggle(id) {
		if (!unchecked.delete(Number(id))) unchecked.add(Number(id));
	},
	suspend,
	closeForgotten: () => closeTabs(chosen()),
	closeDuplicates: () => closeTabs(duplicates),
	undo,
	async goToTab(id) {
		const { tab } = items.get(id);
		await chrome.tabs.update(tab.id, { active: true });
		await chrome.windows.update(tab.windowId, { focused: true });
	},
	reopen: (id) => chrome.tabs.create({ url: items.get(id).url }),
	clearHistory,
	showDetails,
	closeDetails: () => details.close(),
	async copy(url, button) {
		await navigator.clipboard.writeText(url);
		draw(button, DONE);
		setTimeout(() => draw(button, COPY), 2000);
	},
};

let busy = false;

document.addEventListener('click', async ({ target }) => {
	const button = target.closest('[data-do]');
	if (!button) return;
	const isToggle = button.dataset.do === 'toggle'; // quick, and often several in a row
	if (busy && !isToggle) return; // a double click must not do it twice
	busy ||= !isToggle;
	try {
		await handlers[button.dataset.do](button.dataset.id, button);
	} catch (error) {
		console.error('Tab Tracker:', error);
	}
	if (!details.open) await refresh();
	if (!isToggle) busy = false;
});

// --- Moving around

const views = { today: drawToday, tabs: drawTabs, history: drawHistory };

let latest = 0;

// The background worker does all the writing, so ask it to save first and every figure
// here is up to date.
async function refresh() {
	const turn = ++latest;
	try {
		await chrome.runtime.sendMessage({ type: 'save' }).catch(() => {}); // still show what is stored
		await views[view](() => turn === latest); // a slower, older refresh must not draw over this one
	} catch (error) {
		console.error('Tab Tracker:', error);
	}
}

async function switchView(name) {
	view = name;
	notice = null;
	for (const button of document.querySelectorAll('[data-view]')) {
		if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
		else button.removeAttribute('aria-current');
	}
	await refresh();
	for (const section of Object.values(sections)) section.hidden = section.id !== view;
}

// Goes to the week page if it is already open, rather than adding another tab.
async function openWeek() {
	const url = chrome.runtime.getURL('week.html');
	const open = (await chrome.tabs.query({})).find((tab) => tab.url === url);
	if (!open) return chrome.tabs.create({ url });
	await chrome.tabs.update(open.id, { active: true });
	return chrome.windows.update(open.windowId, { focused: true });
}

document.querySelector('nav').addEventListener('click', ({ target }) => {
	if (target.dataset.view) switchView(target.dataset.view);
	if (target.id === 'openWeek') openWeek();
});

const keys = { 1: 'today', 2: 'tabs', a: 'tabs', 3: 'history', h: 'history' };

document.addEventListener('keydown', (e) => {
	if (details.open || e.ctrlKey || e.metaKey || e.altKey) return;
	const name = keys[e.key.toLowerCase()];
	if (name) switchView(name);
	if (e.key === '4' || e.key.toLowerCase() === 'w') openWeek();
	if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
	const rows = [...sections[view].querySelectorAll('.row-main:enabled, .row-main input')];
	if (!rows.length) return;
	e.preventDefault();
	const current = rows.findIndex((row) => row.closest('.row').contains(document.activeElement));
	const next = e.key === 'ArrowDown' ? current + 1 : (current === -1 ? 0 : current) - 1;
	rows.at(next % rows.length).focus();
});

enableReadouts();
// History does not change while the popup is open, and there can be a lot of it.
keepFresh(() => { if (view !== 'history' || !sections.history.firstChild) refresh(); }, REFRESH_MS);
