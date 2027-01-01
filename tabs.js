// Picks out tabs worth letting go. Takes what chrome.tabs.query returns.
import { siteOf } from './store.js';

export const FORGOTTEN_MS = 7 * 24 * 60 * 60 * 1000;

const inUse = (tab) => tab.active || tab.pinned || tab.audible;

// Not opened for a week, oldest first. Chrome says when a tab was last used since 121.
// Leaves out local files: an extension cannot reopen them, so closing one could not be undone.
export const forgottenTabs = (tabs, now) => tabs
	.filter((tab) => !inUse(tab) && now - tab.lastAccessed > FORGOTTEN_MS && !tab.url?.startsWith('file:'))
	.sort((a, b) => a.lastAccessed - b.lastAccessed);

// Extra copies of pages open more than once, leaving those in use or else the one used last.
export function duplicateTabs(tabs) {
	const byUrl = new Map();
	for (const tab of tabs) if (siteOf(tab.url)) byUrl.set(tab.url, [...(byUrl.get(tab.url) ?? []), tab]);
	return [...byUrl.values()].flatMap((copies) => {
		const spare = copies.filter((tab) => !inUse(tab));
		if (spare.length < copies.length) return spare;
		const keep = spare.reduce((a, b) => (b.lastAccessed > a.lastAccessed ? b : a));
		return spare.filter((tab) => tab !== keep);
	});
}
