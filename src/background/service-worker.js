/**
 * Background service worker for TG Video Export
 * Routes all data requests through the content script bridge
 */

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
