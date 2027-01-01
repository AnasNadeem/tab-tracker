const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Page titles and URLs come from websites, so escape them before building HTML.
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

export const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function formatTime(ms) {
    const total = Math.max(0, Math.floor((ms || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;

    if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    if (minutes >= 10) return `${minutes}m`;
    if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
    return `${seconds}s`;
}
