import { openKey, dayKey, readHistory, siteOf } from './store.js';
import { escapeHtml, truncate, formatTime } from './utils.js';

const REFRESH_MS = 10_000;

const sum = (values) => values.reduce((total, value) => total + value, 0);

class TabTracker {
    constructor() {
        this.activeTabList = document.getElementById('activeTabList');
        this.closedTabList = document.getElementById('closedTabList');
        this.modal = document.getElementById('detailModal');
        this.modalBody = document.getElementById('modalBody');
        this.modalTitle = document.getElementById('modalTitle');

        this.currentTheme = localStorage.getItem('tab-tracker-theme') || 'light';
        this.view = 'active';
        this.items = new Map(); // list element -> its items, by key
        this.drawn = new Map(); // list element -> what it last showed

        this.initializeTheme();
        this.setupEventListeners();
        this.refresh();
    }

    initializeTheme() {
        document.documentElement.setAttribute('data-theme', this.currentTheme);
    }

    setupEventListeners() {
        // Theme toggle
        const themeToggle = document.getElementById('themeToggle');
        themeToggle.addEventListener('click', () => this.toggleTheme());

        // Navigation
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', () => this.switchView(btn.dataset.tab));
        });

        // Clear history
        const clearBtn = document.getElementById('clearHistoryBtn');
        clearBtn.addEventListener('click', () => this.clearHistory());

        // One listener per list, so redrawing items never adds more
        [this.activeTabList, this.closedTabList].forEach(list => {
            list.addEventListener('click', (e) => {
                const item = this.items.get(list)?.get(e.target.closest('.tab-item')?.dataset.key);
                if (!item) return;
                if (e.target.closest('.detail-btn')) {
                    this.showTabDetails(item);
                } else if (item.tab) {
                    this.switchToTab(item.tab);
                }
            });
        });

        // Modal events
        const modalClose = document.getElementById('modalClose');
        const modalBackdrop = document.querySelector('.modal-backdrop');

        modalClose.addEventListener('click', () => this.closeModal());
        modalBackdrop.addEventListener('click', () => this.closeModal());

        // Copy URL functionality
        this.modalBody.addEventListener('click', (e) => {
            const button = e.target.closest('.copy-url-btn');
            if (button) this.copyToClipboard(button.dataset.url, button);
        });

        // Close modal on escape key and keyboard navigation
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.modal.classList.contains('show')) {
                this.closeModal();
            }

            // Global keyboard navigation
            this.handleKeyboardNavigation(e);
        });
    }

    toggleTheme() {
        this.currentTheme = this.currentTheme === 'light' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', this.currentTheme);
        localStorage.setItem('tab-tracker-theme', this.currentTheme);
    }

    switchView(viewType) {
        this.view = viewType;

        // Update navigation
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === viewType);
        });

        // Update views
        document.querySelectorAll('.tab-view').forEach(view => {
            view.classList.toggle('active', view.id === `${viewType}View`);
        });

        this.refresh();
    }

    // Reads only what the current view shows. The background worker does all the writing,
    // so ask it to save first and every figure here is up to date.
    async refresh() {
        try {
            await chrome.runtime.sendMessage({ type: 'save' }).catch(() => {}); // still show what is stored
            await Promise.all([this.loadToday(), this.view === 'active' ? this.loadActiveTabs() : this.loadClosedTabs()]);
        } catch (error) {
            console.error('Error loading tabs:', error);
        }
    }

    async loadToday() {
        const today = dayKey(Date.now());
        const { [today]: day } = await chrome.storage.local.get(today);
        document.getElementById('todayTime').textContent = `${formatTime(sum(day?.hours ?? []))} today`;
    }

    async loadActiveTabs() {
        const now = Date.now();
        const tabs = (await chrome.tabs.query({})).filter(tab => !tab.incognito);
        const stored = await chrome.storage.local.get(tabs.map(tab => openKey(tab.id)));

        const items = tabs.map(tab => {
            const key = openKey(tab.id);
            const record = stored[key] ?? { id: tab.id, start: now, ms: 0, pages: [] };
            return {
                key,
                tab,
                title: tab.title,
                url: tab.url,
                pages: record.pages,
                spent: record.ms,
                total: now - record.start
            };
        });

        this.renderList(this.activeTabList, items, () => this.getEmptyState(
            'No active tabs tracked yet',
            'Start browsing to see your tab time tracking here. The extension automatically tracks time spent on each tab.',
            'active'
        ));

        document.getElementById('activeTabs').textContent = items.length;
        document.getElementById('totalTime').textContent = formatTime(sum(items.map(item => item.spent)));
    }

    async loadClosedTabs() {
        const items = (await readHistory(chrome.storage.local))
            .sort(([, a], [, b]) => b.end - a.end)
            .map(([key, record]) => ({
                key,
                title: record.pages.at(-1)?.title,
                url: record.pages.at(-1)?.url,
                pages: record.pages,
                spent: record.ms,
                total: record.end - record.start
            }));

        this.renderList(this.closedTabList, items, () => this.getEmptyState(
            'No browsing history yet',
            'Your closed tab history will appear here. Close some tabs to see your browsing patterns and time spent.',
            'history'
        ));
    }

    // Redraws only when the tabs themselves change; otherwise just updates the times, which
    // keeps scroll position, focus and clicks in progress.
    renderList(list, items, getEmptyHtml) {
        this.items.set(list, new Map(items.map(item => [item.key, item])));
        const content = JSON.stringify(items.map(({ key, title, url, tab, pages }) => [key, title, url, tab?.active, pages.length > 0]));

        if (this.drawn.get(list) !== content) {
            const focusedKey = document.activeElement?.closest('.tab-item')?.dataset.key;
            list.innerHTML = items.length ? items.map(item => this.createTabItem(item)).join('') : getEmptyHtml();
            this.drawn.set(list, content);
            if (focusedKey) list.querySelector(`[data-key="${focusedKey}"]`)?.focus({ preventScroll: true });
            return;
        }

        list.querySelectorAll('.tab-item').forEach((element, index) => {
            const [spent, total] = element.querySelectorAll('.time-value');
            spent.textContent = formatTime(items[index].spent);
            total.textContent = formatTime(items[index].total);
        });
    }

    createTabItem({ key, title, url, tab, pages, spent, total }) {
        return `
            <div class="tab-item ${tab?.active ? 'active-tab' : ''}" data-key="${key}" tabindex="0">
                <div class="tab-header">
                    <div class="tab-title" title="${escapeHtml(title)}">
                        ${escapeHtml(truncate(title || 'Untitled Tab', 35))}
                    </div>
                    ${tab ? `<span class="tab-status ${tab.active ? 'active' : 'inactive'}">${tab.active ? 'active' : 'inactive'}</span>` : ''}
                </div>

                <div class="tab-url" title="${escapeHtml(url)}">
                    ${escapeHtml(this.getDomain(url))}
                </div>

                <div class="tab-stats">
                    <div class="time-stats">
                        <div class="time-stat">
                            <span class="time-value">${formatTime(spent)}</span>
                            <span class="time-label">Spent</span>
                        </div>
                        <div class="time-stat" title="Since the tab was first opened">
                            <span class="time-value">${formatTime(total)}</span>
                            <span class="time-label">Total</span>
                        </div>
                    </div>

                    ${pages.length > 0 ? `
                        <button class="detail-btn">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="3"></circle>
                                <path d="M12 1v6m0 6v6"></path>
                                <path d="M1 12h6m6 0h6"></path>
                            </svg>
                            Details
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }

    getDomain(url) {
        try {
            return new URL(url).hostname;
        } catch {
            return 'Unknown';
        }
    }

    async switchToTab(tab) {
        try {
            await chrome.tabs.update(tab.id, { active: true });
            await chrome.windows.update(tab.windowId, { focused: true });
        } catch (error) {
            console.error('Error switching to tab:', error);
        }
    }

    showTabDetails({ title, pages }) {
        this.modalTitle.textContent = truncate(title || 'Tab Details', 30);
        this.modalBody.innerHTML = pages.map(page => this.createUrlItem(page)).join('');
        this.openModal();
    }

    createUrlItem({ url, title, start, end, ms }) {
        const safeUrl = escapeHtml(url);
        // Only websites can be opened from here
        const isLink = siteOf(url) !== null;
        const href = isLink ? `href="${safeUrl}" target="_blank"` : '';
        const hint = isLink ? ' - Click to open' : '';

        return `
            <div class="url-item">
                <div class="url-header">
                    <a ${href} class="url-title-link" title="${escapeHtml(title)}${hint}">
                        <div class="url-title">
                            ${escapeHtml(truncate(title || 'Untitled Page', 40))}
                        </div>
                    </a>
                </div>

                <div class="url-actions">
                    <a ${href} class="url-link-clickable" title="${safeUrl}${hint}">
                        <div class="url-link">
                            ${escapeHtml(this.getDomain(url))}
                            ${isLink ? `<svg class="external-link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                <polyline points="15,3 21,3 21,9"></polyline>
                                <line x1="10" y1="14" x2="21" y2="3"></line>
                            </svg>` : ''}
                        </div>
                    </a>
                    <button class="copy-url-btn" data-url="${safeUrl}" title="Copy URL to clipboard">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                        </svg>
                    </button>
                </div>

                <div class="url-times">
                    <span class="url-time-spent">
                        ${formatTime(ms)} spent
                    </span>
                    <span class="url-time-total">
                        ${formatTime((end ?? Date.now()) - start)} total ${end ? '' : '(current)'}
                    </span>
                </div>
            </div>
        `;
    }

    getEmptyState(title, description, type = 'default') {
        const icons = {
            active: `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <rect x="2" y="4" width="20" height="16" rx="2"></rect>
                    <circle cx="8" cy="12" r="1"></circle>
                    <path d="M12 12h8"></path>
                </svg>
            `,
            history: `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                    <path d="M3 3v5h5"></path>
                    <path d="M12 7v5l4 2"></path>
                </svg>
            `,
            default: `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <rect x="2" y="4" width="20" height="16" rx="2"></rect>
                    <path d="M7 15h0M7 11h0M11 11h4M11 15h6"></path>
                </svg>
            `
        };

        const tips = {
            active: [
                '💡 Tip: Click on any tab to switch to it instantly',
                '⏱️ Time counts only while you are using the tab',
                '🔍 Click "Details" to see URL-specific time breakdown',
                '⌨️ Use arrow keys to navigate, Enter to select'
            ],
            history: [
                '📊 Tip: Closed tabs stay here for 7 days',
                '🗑️ Use "Clear All" to remove browsing history',
                '📈 Track your productivity patterns over time',
                '⌨️ Press 1/A for Active, 2/H for History, T for theme'
            ]
        };

        const currentTips = tips[type] || [];
        const randomTip = currentTips[Math.floor(Math.random() * currentTips.length)] || '';

        return `
            <div class="empty-state">
                ${icons[type] || icons.default}
                <h3>${title}</h3>
                <p>${description}</p>
                ${randomTip ? `<div class="empty-tip">${randomTip}</div>` : ''}
            </div>
        `;
    }

    openModal() {
        this.modal.classList.add('show');
        this.modal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    }

    closeModal() {
        this.modal.classList.remove('show');
        setTimeout(() => {
            this.modal.style.display = 'none';
            document.body.style.overflow = '';
        }, 200);
    }

    async clearHistory() {
        if (!confirm('Clear all closed tabs and daily totals? This action cannot be undone.')) {
            return;
        }

        try {
            // The background worker does this, so it cannot clash with time being saved
            const cleared = await chrome.runtime.sendMessage({ type: 'clear-history' });
            if (!cleared) alert('History could not be cleared. Please try again.');
            await this.refresh();
        } catch (error) {
            console.error('Error clearing history:', error);
        }
    }

    async copyToClipboard(text, button) {
        try {
            await navigator.clipboard.writeText(text);

            // Visual feedback
            const originalHTML = button.innerHTML;
            button.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="20,6 9,17 4,12"></polyline>
                </svg>
            `;
            button.classList.add('copied');

            // Reset after 2 seconds
            setTimeout(() => {
                button.innerHTML = originalHTML;
                button.classList.remove('copied');
            }, 2000);

        } catch (error) {
            console.error('Failed to copy URL:', error);

            // Fallback for older browsers
            const textArea = document.createElement('textarea');
            textArea.value = text;
            document.body.appendChild(textArea);
            textArea.select();
            document.execCommand('copy');
            document.body.removeChild(textArea);

            // Visual feedback for fallback
            button.style.background = 'var(--success)';
            setTimeout(() => {
                button.style.background = '';
            }, 1000);
        }
    }

    handleKeyboardNavigation(e) {
        // Don't interfere with modal interactions
        if (this.modal.classList.contains('show')) return;

        // Handle keyboard shortcuts
        switch (e.key) {
            case '1':
            case 'a':
            case 'A':
                e.preventDefault();
                this.switchView('active');
                document.getElementById('activeBtn').focus();
                break;

            case '2':
            case 'h':
            case 'H':
                e.preventDefault();
                this.switchView('closed');
                document.getElementById('closedBtn').focus();
                break;

            case 't':
            case 'T':
                if (!e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    document.getElementById('themeToggle').click();
                }
                break;

            case 'ArrowUp':
            case 'ArrowDown':
                e.preventDefault();
                this.navigateTabItems(e.key === 'ArrowUp' ? -1 : 1);
                break;

            case 'Enter':
                const focused = document.activeElement;
                if (focused && focused.classList.contains('tab-item')) {
                    e.preventDefault();
                    focused.click();
                }
                break;

            case ' ':
                const focusedSpace = document.activeElement;
                if (focusedSpace && focusedSpace.classList.contains('tab-item')) {
                    e.preventDefault();
                    const detailBtn = focusedSpace.querySelector('.detail-btn');
                    if (detailBtn) detailBtn.click();
                }
                break;
        }
    }

    navigateTabItems(direction) {
        const activeView = document.querySelector('.tab-view.active');
        const tabItems = activeView.querySelectorAll('.tab-item');

        if (tabItems.length === 0) return;

        const currentFocused = document.activeElement;
        let currentIndex = Array.from(tabItems).findIndex(item => item === currentFocused);

        if (currentIndex === -1) {
            // No tab item focused, focus first one
            currentIndex = direction > 0 ? 0 : tabItems.length - 1;
        } else {
            currentIndex += direction;
            if (currentIndex < 0) currentIndex = tabItems.length - 1;
            if (currentIndex >= tabItems.length) currentIndex = 0;
        }

        tabItems[currentIndex].focus();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const tabTracker = new TabTracker();
    const refreshIfVisible = () => { if (!document.hidden) tabTracker.refresh(); };
    setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
});
