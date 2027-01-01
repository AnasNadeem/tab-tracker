// What the popup and the week page share: building HTML safely, drawing it, and site rows.
import { escapeHtml, formatHour, formatTime } from './utils.js';
import { openKey, isClosedKey, siteOf, storedKeys } from './store.js';

class Html {
	constructor(text) { this.text = text; }
	toString() { return this.text; }
}

function toHtml(value) {
	if (value instanceof Html) return value.text;
	if (Array.isArray(value)) return value.map(toHtml).join('');
	return value === false ? '' : escapeHtml(value);
}

// html`<p>${title}</p>` escapes everything put into it, except other html.
export const html = (strings, ...values) => new Html(String.raw({ raw: strings }, ...values.map(toHtml)));

// Changes only what differs, which keeps scroll position, focus and clicks in progress.
export function draw(element, markup) {
	const next = element.cloneNode(false);
	next.innerHTML = markup;
	const focused = document.activeElement;
	updateChildren(element, next);
	if (focused !== document.activeElement && element.contains(focused)) focused.focus({ preventScroll: true }); // it was moved
	const pointedAt = element.querySelector('[data-tip]:hover');
	if (pointedAt) showReadout(pointedAt);
}

// Rows are matched by data-key, wherever they are now, and everything else by position.
function updateChildren(from, to) {
	const keyOf = (node) => node.dataset?.key;
	const byKey = new Map([...from.children].map((child) => [keyOf(child), child]));
	let next = from.firstChild;
	for (const wanted of [...to.childNodes]) {
		const inPlace = next && !keyOf(next) ? next : null;
		const match = keyOf(wanted) ? byKey.get(keyOf(wanted)) : inPlace;
		if (!match) {
			from.insertBefore(wanted, next);
			continue;
		}
		if (match === next) next = next.nextSibling;
		else from.insertBefore(match, next);
		if (match.nodeName === wanted.nodeName) updateNode(match, wanted);
		else match.replaceWith(wanted);
	}
	while (next) {
		const extra = next;
		next = next.nextSibling;
		extra.remove();
	}
}

function updateNode(from, to) {
	if (from.nodeType === Node.TEXT_NODE) {
		if (from.data !== to.data) from.data = to.data;
		return;
	}
	for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
	for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
	if ('checked' in from) from.checked = to.checked;
	updateChildren(from, to);
}

// Site icons come from Chrome's own cache, never the network. Chrome finds them only by the
// exact address of a page, so this remembers one per site, or null if there is none.
const iconPages = new Map();
const CLOSED_BATCH = 50;

export async function findIcons(sites) {
	const missing = () => sites.some((site) => !iconPages.has(site));
	const learn = (url) => {
		const site = siteOf(url);
		if (site && !iconPages.get(site)) iconPages.set(site, url);
	};
	if (!missing()) return;
	const tabs = (await chrome.tabs.query({})).filter((tab) => !tab.incognito);
	tabs.forEach((tab) => learn(tab.url));
	if (!missing()) return;
	const { local } = chrome.storage;
	const learnFrom = async (keys) => {
		for (const record of Object.values(await local.get(keys)).flat()) record?.pages.forEach((page) => learn(page.url));
	};
	await learnFrom(['prev', ...tabs.map((tab) => openKey(tab.id))]);
	// Most recent first, and only as far back as needed.
	const closed = missing() ? (await storedKeys(local)).filter(isClosedKey).sort().reverse() : [];
	while (closed.length && missing()) await learnFrom(closed.splice(0, CLOSED_BATCH));
	for (const site of sites) if (!iconPages.has(site)) iconPages.set(site, null);
}

export function icon(url, site = siteOf(url)) {
	if (!url) return html`<span class="icon" aria-hidden="true">${site?.[0]?.toUpperCase()}</span>`;
	const image = `background-image: url("/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32")`;
	return html`<span class="icon picture" aria-hidden="true" style="${image}"></span>`;
}

// A site with a bar showing its time next to the longest one.
export const siteRow = ({ site, ms, change }, longest) => html`
	<li class="site" data-key="${site}">
		${icon(iconPages.get(site), site)}
		<span class="site-name"><span class="clip" title="${site}">${site}</span>${bar(ms, longest)}</span>
		<span class="time">${formatTime(ms)}</span>
		${change !== undefined && html`<span class="change">${formatChange(change)}</span>`}
	</li>`;

export const bar = (ms, longest) =>
	html`<span class="bar" aria-hidden="true" style="width: ${Math.max(1, (ms / longest) * 100).toFixed(1)}%"></span>`;

export const formatChange = (ms) => {
	if (ms === null) return '';
	const rounded = Math.round(Math.abs(ms) / 60_000) * 60_000;
	return rounded ? `${formatTime(rounded)} ${ms > 0 ? 'more' : 'less'}` : 'same';
};

// Charts start at 6 am, or earlier if there is anything to show before that.
export function firstHour(hours) {
	const first = hours.findIndex((ms) => ms > 0);
	return first === -1 ? 6 : Math.min(6, first);
}

// Labels at 6 am, noon and 6 pm, placed along a chart that runs from `first` to midnight.
export const hourAxis = (first) => html`
	<div class="axis" aria-hidden="true">${[0, 6, 12, 18].filter((hour) => hour >= first).map((hour) =>
		html`<span style="left: ${(((hour - first) / (24 - first)) * 100).toFixed(2)}%">${formatHour(hour)}</span>`)}
	</div>`;

// Pointing at part of a chart shows its data-tip in the chart's .readout line.
function showReadout(part) {
	const chart = part?.closest('.chart');
	for (const other of document.querySelectorAll('.chart.reading')) if (other !== chart) other.classList.remove('reading');
	if (!chart) return;
	chart.classList.add('reading');
	chart.querySelector('.readout').textContent = part.dataset.tip;
}

export function enableReadouts() {
	document.addEventListener('mouseover', ({ target }) => showReadout(target.closest('[data-tip]')));
	document.addEventListener('mouseleave', () => showReadout(null));
}

// Keeps figures current while the page can be seen.
export function keepFresh(refresh, everyMs) {
	const refreshIfVisible = () => { if (!document.hidden) refresh(); };
	setInterval(refreshIfVisible, everyMs);
	document.addEventListener('visibilitychange', refreshIfVisible);
	refresh();
}
