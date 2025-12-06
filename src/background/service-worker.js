/**
 * Background service worker for TG Video Export
 * Routes all data requests through the content script bridge
 * Monitors network requests for video URLs using webRequest API
 */

// Log immediately on load
console.log('[TG Export] Service worker script executing...');

const PROGRESSIVE_URL_PATTERN = /\/a\/progressive\/document(\d+)/;
const STREAM_URL_PATTERN = /\/k\/stream\/(.+)$/;

// Extract document ID and stream params from URL
function extractDocIdFromUrl(url) {
  const progressiveMatch = url.match(PROGRESSIVE_URL_PATTERN);
  if (progressiveMatch) {
    return { documentId: progressiveMatch[1], streamParams: null };
  }

  const streamMatch = url.match(STREAM_URL_PATTERN);
  if (streamMatch) {
    try {
      const params = JSON.parse(decodeURIComponent(streamMatch[1]));
      if (params.location && params.location.id) {
        return { documentId: params.location.id, streamParams: params };
      }
    } catch (e) {
      console.debug('[TG Export] Failed to parse stream URL');
    }
  }

  return null;
}

// Track detected videos to avoid duplicate notifications
const detectedVideos = new Map();

// Debug: log ALL requests to see what's happening
chrome.webRequest.onCompleted.addListener(
  (details) => {
    // Log video-related URLs for debugging
    if (details.url.includes('progressive') || details.url.includes('stream') || details.url.includes('document')) {
      console.log('[TG Export] DEBUG request:', details.url.slice(0, 120));
    }
  },
  { urls: ['https://web.telegram.org/*'] }
);

// Listen for video requests using webRequest API
chrome.webRequest.onCompleted.addListener(
  (details) => {
    const result = extractDocIdFromUrl(details.url);
    if (result) {
      const { documentId, streamParams } = result;

      // Check if we've seen this video recently (within 5 seconds)
      const now = Date.now();
      const lastSeen = detectedVideos.get(documentId);
      if (lastSeen && now - lastSeen < 5000) {
        return; // Skip duplicate notification
      }
      detectedVideos.set(documentId, now);

      console.log('[TG Export] Detected video request:', documentId, details.url.slice(0, 80));

      // Notify the bridge to start capturing this video
      chrome.tabs.query({ url: 'https://web.telegram.org/*' }, (tabs) => {
        if (tabs.length > 0) {
          console.log('[TG Export] Sending VIDEO_DETECTED to tab', tabs[0].id);
          chrome.tabs.sendMessage(tabs[0].id, {
            type: 'VIDEO_DETECTED',
            documentId,
            streamParams,
            url: details.url
          }, (response) => {
            if (chrome.runtime.lastError) {
              console.error('[TG Export] Failed to send to tab:', chrome.runtime.lastError.message);
            } else {
              console.log('[TG Export] Tab response:', response);
            }
          });
        } else {
          console.log('[TG Export] No Telegram tabs found');
        }
      });
    }
  },
  { urls: ['https://web.telegram.org/*'] },
  ['responseHeaders']
);

// Clean up old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [id, time] of detectedVideos) {
    if (now - time > 60000) {
      detectedVideos.delete(id);
    }
  }
}, 60000);

// Helper to send message to Telegram tab's bridge
async function sendToBridge(type, data = {}) {
  const tabs = await chrome.tabs.query({ url: 'https://web.telegram.org/*' });

  if (tabs.length === 0) {
    return { error: 'Please open Telegram Web first (web.telegram.org)' };
  }

  return new Promise((resolve) => {
    chrome.tabs.sendMessage(
      tabs[0].id,
      { type, ...data },
      (response) => {
        if (chrome.runtime.lastError) {
          console.error('[TG Export] Bridge error:', chrome.runtime.lastError);
          resolve({ error: 'Could not communicate with Telegram tab. Please refresh the page.' });
        } else {
          resolve(response || {});
        }
      }
    );
  });
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch(err => {
    console.error('[TG Export] Error:', err);
    sendResponse({ error: err.message });
  });
  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case 'MANUAL_FETCH':
      return sendToBridge('START_MANUAL_FETCH', {
        documentId: message.documentId,
        streamParams: message.streamParams
      });

    case 'GET_VIDEOS':
      return sendToBridge('BRIDGE_GET_VIDEOS');

    case 'START_DOWNLOAD':
      return sendToBridge('BRIDGE_START_DOWNLOAD', { documentId: message.documentId });

    case 'EXPORT_VIDEO':
      return sendToBridge('BRIDGE_EXPORT_VIDEO', { documentId: message.documentId });

    case 'DELETE_VIDEO':
      return sendToBridge('BRIDGE_DELETE_VIDEO', { documentId: message.documentId });

    case 'CLEAR_ALL':
      return sendToBridge('BRIDGE_CLEAR_ALL');

    case 'GET_STORAGE_USED':
      return sendToBridge('BRIDGE_GET_STORAGE_USED');

    default:
      return { success: true };
  }
}

console.log('[TG Export] Service worker loaded, webRequest listener active');
