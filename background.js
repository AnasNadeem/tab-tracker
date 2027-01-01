import { createTracker } from './tracker.js';

// Listeners must be registered as soon as the worker starts, or Chrome drops the event
// that woke it.
createTracker(chrome).listen();

// Totals dropped when tracking was fixed, so the popup explains that once.
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
	if (reason !== 'update' || parseInt(previousVersion) >= 4) return;
	chrome.storage.local.set({ whatsNew: true }).catch(() => {}); // storage is full: do without
});
