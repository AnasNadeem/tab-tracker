# Tab Time Tracker

See where your browsing time goes, and which tabs you can let go.

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/nmopfbobjebfhkhnlkemgpjkncbenihj)](https://chrome.google.com/webstore/detail/tab-time-tracker/nmopfbobjebfhkhnlkemgpjkncbenihj)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## Install

[**Download from Chrome Web Store**](https://chrome.google.com/webstore/detail/tab-time-tracker/nmopfbobjebfhkhnlkemgpjkncbenihj)

## Features

- **Today at a glance:** your time next to what is usual for you, hour by hour, with your top sites
- **Tabs you left behind:** find tabs you have not opened for over a week, then suspend them to free memory, or close them, with undo
- **Duplicates:** close the extra copies of a page in one click
- **Your week:** a full page with time per day, when you browse, and what changed since the week before
- **Every tab and page:** time in use for each open and recently closed tab, and for each page visited in it
- **Counts only real use:** time stops when you lock the screen, step away or switch apps
- **Private:** everything stays on your device, and the extension contacts no servers
- Light and dark, following your system

Keyboard: `1` Today, `2` Open tabs, `3` History, `4` Week, `T` theme, arrow keys to move through a list.

## Screenshots

![Today: time so far, hours of the day and top sites](screenshots/v4/1-today.png)

![Open tabs: tabs left behind, to suspend or close](screenshots/v4/2-open-tabs.png)

![Week: time per day, hour by hour, and top sites](screenshots/v4/3-week.png)

![Today in dark mode](screenshots/v4/4-dark.png)

## Development

```bash
git clone https://github.com/AnasNadeem/tab-tracker.git
cd tab-tracker
npm install
```

Load the extension in Chrome:

1. Go to `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the project directory

Run the tests:

```bash
npm test
```

Build for distribution:

```bash
npm run build
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

[MIT](LICENSE)
