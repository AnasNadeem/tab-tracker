import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { forgottenTabs, duplicateTabs } from '../tabs.js';

const DAY = 24 * 3600_000;
const NOW = new Date(2027, 0, 29, 15).getTime();
const tab = (id, daysAgo, rest = {}) => ({
	id, url: `https://site${id}.com/`, lastAccessed: NOW - daysAgo * DAY, active: false, pinned: false, audible: false, ...rest,
});
const ids = (tabs) => tabs.map(({ id }) => id);

describe('forgotten tabs', () => {
	test('are those not opened for a week, oldest first', () => {
		assert.deepEqual(ids(forgottenTabs([tab(1, 8), tab(2, 6.9), tab(3, 30)], NOW)), [3, 1]);
	});

	test('are never selected, pinned or playing sound', () => {
		const tabs = [tab(1, 9, { active: true }), tab(2, 9, { pinned: true }), tab(3, 9, { audible: true })];
		assert.deepEqual(forgottenTabs(tabs, NOW), []);
	});

	test('leave out local files, which an extension cannot reopen', () => {
		assert.deepEqual(forgottenTabs([tab(1, 9, { url: 'file:///report.pdf' })], NOW), []);
	});

	test('cannot be told apart before Chrome 121', () => {
		assert.deepEqual(forgottenTabs([tab(1, 9, { lastAccessed: undefined })], NOW), []);
	});
});

describe('duplicate tabs', () => {
	const same = { url: 'https://a.com/page' };

	test('keeps the copy used last', () => {
		assert.deepEqual(ids(duplicateTabs([tab(1, 3, same), tab(2, 1, same), tab(3, 2, same), tab(4, 1)])), [1, 3]);
	});

	test('keeps every copy that is selected, pinned or playing', () => {
		const tabs = [tab(1, 0, same), tab(2, 5, { ...same, active: true }), tab(3, 5, { ...same, pinned: true }), tab(4, 5, { ...same, audible: true })];
		assert.deepEqual(ids(duplicateTabs(tabs)), [1]);
	});

	test('addresses must match exactly, and browser pages do not count', () => {
		const tabs = [tab(1, 1, same), tab(2, 1, { url: `${same.url}#part` }), tab(3, 1, { url: 'chrome://newtab/' }), tab(4, 1, { url: 'chrome://newtab/' })];
		assert.deepEqual(duplicateTabs(tabs), []);
	});
});
