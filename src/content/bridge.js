/**
 * Bridge script running in ISOLATED world
 * Listens for events from MAIN world and forwards to background
 */

// Forward video chunks to background
window.addEventListener('tg-video-chunk', (event) => {
  const { documentId, start, end, total, data } = event.detail;

  chrome.runtime.sendMessage({
    type: 'VIDEO_CHUNK',
    documentId,
    start,
    end,
    total,
    data
  }).catch(err => {
    console.debug('[TG Export Bridge] Error sending message:', err);
  });
});

// Track pending fetch requests
const pendingFetches = new Map();

// Listen for manual fetch requests from background/popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_MANUAL_FETCH') {
    const requestId = Date.now().toString();

    // Store the callback
    pendingFetches.set(requestId, sendResponse);

    // Dispatch to MAIN world content script
    window.dispatchEvent(new CustomEvent('tg-manual-fetch', {
      detail: { documentId: message.documentId, requestId }
    }));

    // Return true to indicate async response
    return true;
  }
});

// Listen for fetch results from MAIN world
window.addEventListener('tg-fetch-result', (event) => {
  const { requestId, success, error, size } = event.detail;

  const sendResponse = pendingFetches.get(requestId);
  if (sendResponse) {
    pendingFetches.delete(requestId);
    if (error) {
      sendResponse({ error });
    } else {
      sendResponse({ success, size });
    }
  }
});

console.log('[TG Export] Bridge script loaded');
