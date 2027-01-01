import { createTracker } from './tracker.js';

// Listeners must be registered as soon as the worker starts, or Chrome drops the event
// that woke it.
createTracker(chrome).listen();

// Totals dropped when tracking was fixed in 3.1, so the popup explains that once.
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
	if (reason !== 'update' || parseFloat(previousVersion) >= 3.1) return;
	chrome.storage.local.set({ whatsNew: true }).catch(() => {}); // storage is full: do without
});
