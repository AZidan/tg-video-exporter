# TG Video Export

A Chrome extension to export videos from Telegram Web with one click.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Chrome](https://img.shields.io/badge/chrome-extension-green.svg)
![Manifest](https://img.shields.io/badge/manifest-v3-orange.svg)

## Features

- **Auto-Detect Videos** - Videos are automatically detected when you play them on Telegram Web
- **One-Click Download** - Click the Download button to fetch the complete video with real-time progress
- **Export as MP4** - Save completed videos as standard MP4 files
- **Privacy First** - All processing happens locally in your browser. No servers, no uploads, no tracking

## Installation

### From GitHub (Manual)

1. Download the latest release from [GitHub Releases](https://github.com/AZidan/tg-video-exporter/releases)
2. Extract the zip file to a folder on your computer
3. Open Chrome and go to `chrome://extensions`
4. Enable **Developer mode** (toggle in top-right corner)
5. Click **Load unpacked** and select the extracted folder
6. The extension icon should appear in your toolbar

### From Source

```bash
git clone https://github.com/AZidan/tg-video-exporter.git
cd tg-video-exporter
```

Then load the extension folder in Chrome as described above.

## Usage

1. Open [web.telegram.org](https://web.telegram.org) in your browser
2. Play any video in a chat
3. Click the extension icon to open the popup
4. Click **Download** to fetch the video
5. Once complete, click **Export** to save as MP4

## How It Works

The extension monitors video elements on Telegram Web and intercepts video stream URLs. When you click Download, it fetches the complete video in chunks (just like the web player does) and stores them temporarily in your browser's IndexedDB. The Export button combines all chunks into a single MP4 file for download.

## Browser Support

- Google Chrome
- Microsoft Edge
- Brave
- Arc
- Any Chromium-based browser supporting Manifest V3

## Privacy

- No data is sent to any external server
- Videos are stored temporarily in your browser's IndexedDB
- Data is cleared when you delete videos from the list
- The extension only activates on `web.telegram.org`

## Development

### Project Structure

```
tg-video-exporter/
├── manifest.json          # Extension configuration
├── src/
│   ├── background/
│   │   └── service-worker.js
│   ├── content/
│   │   ├── content.js     # Main world script (video detection)
│   │   └── bridge.js      # Isolated world script (IndexedDB, messaging)
│   └── popup/
│       ├── popup.html
│       ├── popup.js
│       └── popup.css
├── icons/                 # Extension icons
└── docs/                  # Landing page for GitHub Pages
```

### Key Technologies

- Chrome Extension Manifest V3
- IndexedDB for chunk storage
- HTTP Range Requests for video fetching
- MutationObserver for video element detection

## Support

If this extension saved you time, consider supporting the project:

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support-ff5e5b?logo=ko-fi&logoColor=white)](https://ko-fi.com/aztoolbox)

## License

MIT License - see [LICENSE](LICENSE) for details.

## Disclaimer

This project is not affiliated with Telegram. It is an independent open-source tool for personal use. Please respect content creators' rights when using this extension.
