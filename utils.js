const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Page titles and URLs come from websites, so escape them before building HTML.
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

export const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function formatTime(ms) {
	const total = Math.max(0, Math.floor((ms || 0) / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;

	if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
	if (minutes >= 10) return `${minutes}m`;
	if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
	return `${seconds}s`;
}

// A rough length of time: "5m", "3h", "23 days".
export function formatSpan(ms) {
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
	return plural(Math.floor(minutes / (24 * 60)), 'day');
}

export const formatAgo = (ms) => (ms < 60_000 ? 'just now' : `${formatSpan(ms)} ago`);

// The extension is in English, but dates and clocks follow what the person is used to.
const locale = /^en/.test(globalThis.navigator?.language ?? '') ? navigator.language : 'en-GB';
const usesAmPm = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12;

export const formatDate = (time, options) =>
	new Intl.DateTimeFormat(locale, { hourCycle: usesAmPm ? 'h12' : 'h23', ...options }).format(time);

export function formatHour(hour, amPm = usesAmPm) {
	if (!amPm) return `${String(hour).padStart(2, '0')}:00`;
	if (hour % 24 === 0) return 'midnight';
	if (hour === 12) return 'noon';
	return `${hour % 12} ${hour < 12 ? 'am' : 'pm'}`;
}
