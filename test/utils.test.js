import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, formatTime, formatHour, formatAgo, plural } from '../utils.js';
import { html, formatChange } from '../ui.js';

test('formatTime', () => {
	const cases = [[0, '0s'], [undefined, '0s'], [-5000, '0s'], [999, '0s'], [59_999, '59s'], [60_000, '1m'], [95_000, '1m 35s'],
		[600_000, '10m'], [659_000, '10m'], [3_600_000, '1h 00m'], [3_900_000, '1h 05m'], [43_200_000, '12h 00m']];
	for (const [ms, text] of cases) assert.equal(formatTime(ms), text);
});

test('formatHour', () => {
	assert.deepEqual([0, 6, 12, 13, 24].map((hour) => formatHour(hour, true)), ['midnight', '6 am', 'noon', '1 pm', 'midnight']);
	assert.deepEqual([0, 6, 12, 13, 24].map((hour) => formatHour(hour, false)), ['00:00', '06:00', '12:00', '13:00', '24:00']);
});

test('formatAgo', () => {
	const cases = [[20_000, 'just now'], [5 * 60_000, '5m ago'], [3 * 3_600_000, '3h ago'], [30 * 3_600_000, '1 day ago'], [23 * 86_400_000, '23 days ago']];
	for (const [ms, text] of cases) assert.equal(formatAgo(ms), text);
});

test('formatChange rounds to minutes, as seconds would only be noise', () => {
	const cases = [[null, ''], [20_000, 'same'], [-20_000, 'same'], [158_000, '3m more'], [-3_900_000, '1h 05m less']];
	for (const [ms, text] of cases) assert.equal(formatChange(ms), text);
});

test('plural', () => {
	assert.deepEqual([plural(1, 'tab'), plural(2, 'tab'), plural(0, 'tab')], ['1 tab', '2 tabs', '0 tabs']);
});

test('escapeHtml makes page titles safe to insert', () => {
	assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
	assert.equal(escapeHtml(undefined), '');
});

test('html escapes everything put into it except other html', () => {
	const title = '<b>"x"</b>';
	assert.equal(String(html`<p title="${title}">${title}</p>`), '<p title="&lt;b&gt;&quot;x&quot;&lt;/b&gt;">&lt;b&gt;&quot;x&quot;&lt;/b&gt;</p>');
	assert.equal(String(html`<ul>${[1, 2].map((n) => html`<li>${n}</li>`)}</ul>`), '<ul><li>1</li><li>2</li></ul>');
	assert.equal(String(html`a${null}${false}${undefined}${0}b`), 'a0b');
});
