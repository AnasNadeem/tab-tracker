import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, truncate, formatTime } from '../utils.js';

test('page titles cannot add markup to the popup', () => {
	assert.equal(escapeHtml(`</div><img src="x" onerror='y'> & more`),
		'&lt;/div&gt;&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt; &amp; more');
	assert.equal(escapeHtml(undefined), '');
});

test('long titles are cut with an ellipsis', () => {
	assert.equal(truncate('abcdef', 4), 'abc…');
	assert.equal(truncate('abcd', 4), 'abcd');
});

test('durations read naturally', () => {
	assert.deepEqual([0, 59_000, 150_000, 660_000, 3_600_000, 5_400_000].map(formatTime),
		['0s', '59s', '2m 30s', '11m', '1h', '1h 30m']);
});
