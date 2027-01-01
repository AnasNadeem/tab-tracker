// What is stored and how to read it. Shared by the background worker and the popup.
//
// chrome.storage.local
//   tab:<tabId>              an open tab:   { id, start, end: null, ms, pages }
//   closed:<endedAt>:<tabId> a closed tab:  same shape, with `end` set
//   day:<YYYY-MM-DD>         daily totals:  { sites: { host: ms }, hours: [24 x ms], switches, longest }
//   prev                     tabs Chrome closed on quitting, waiting to see if they are reopened
//   alive                    last time anything was recorded
// chrome.storage.session
//   live                     what is being counted right now, see tracker.js
//
// A page is { url, title, start, end, ms }. Times are epoch milliseconds, `ms` is time in use.
// An entry can be null for a moment while it is being moved.

const CLOSED = 'closed:';
const DAY = 'day:';
const KEEP_CLOSED_DAYS = 7;
const KEEP_TOTALS_DAYS = 90;

export const openKey = (tabId) => `tab:${tabId}`;
export const closedKey = (endedAt, tabId) => `${CLOSED}${endedAt}:${tabId}`;

export function dayKey(time) {
	const date = new Date(time);
	const pad = (n) => String(n).padStart(2, '0');
	return `${DAY}${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const isOpenKey = (key) => key.startsWith('tab:');
export const isClosedKey = (key) => key.startsWith(CLOSED);
export const isHistoryKey = (key) => key.startsWith(CLOSED) || key.startsWith(DAY) || key === 'prev';

export function isExpired(key, now) {
	const daysAgo = (days) => new Date(now).setDate(new Date(now).getDate() - days);
	if (key.startsWith(CLOSED)) return Number(key.split(':')[1]) < daysAgo(KEEP_CLOSED_DAYS);
	return key.startsWith(DAY) && key < dayKey(daysAgo(KEEP_TOTALS_DAYS));
}

// Lists keys without loading their values where Chrome supports it (130+).
export const storedKeys = async (area) => (area.getKeys ? area.getKeys() : Object.keys(await area.get(null)));

// The site a URL belongs to, or null for browser pages such as chrome://newtab.
export function siteOf(url) {
	try {
		const { protocol, hostname } = new URL(url);
		return protocol === 'http:' || protocol === 'https:' ? hostname.replace(/^www\./, '') : null;
	} catch {
		return null;
	}
}
