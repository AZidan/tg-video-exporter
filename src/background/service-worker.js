/**
 * Background service worker for TG Video Export
 * Handles chunk storage and manages video state
 */

import { initDB, saveVideoMeta, saveChunk, getAllVideos, getChunksForVideo, deleteVideo, clearAll, getStorageUsed } from '../lib/storage.js';

// Initialize database on startup
initDB().catch(console.error);

// Listen for messages from content script and popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse).catch(err => {
    console.error('[TG Export] Error handling message:', err);
    sendResponse({ error: err.message });
  });
  return true; // Indicates async response
});

async function handleMessage(message, sender) {
  switch (message.type) {
    case 'VIDEO_CHUNK':
      return handleVideoChunk(message);

    case 'MANUAL_FETCH':
      return manualFetchVideo(message.documentId);

    case 'GET_VIDEOS':
      return getAllVideos();

    case 'GET_VIDEO_DATA':
      return getVideoData(message.documentId);

    case 'DELETE_VIDEO':
      await deleteVideo(message.documentId);
      return { success: true };

    case 'CLEAR_ALL':
      await clearAll();
      return { success: true };

    case 'GET_STORAGE_USED':
      return { size: await getStorageUsed() };

    default:
      console.warn('[TG Export] Unknown message type:', message.type);
      return { error: 'Unknown message type' };
  }
}

/**
 * Manually fetch a video by document ID
 * Routes the request through the content script to use page cookies
 */
async function manualFetchVideo(documentId) {
  console.log('[TG Export] Manual fetch requested:', documentId);

  try {
    // Find the Telegram tab
    const tabs = await chrome.tabs.query({ url: 'https://web.telegram.org/*' });

    if (tabs.length === 0) {
      return { error: 'Please open Telegram Web first (web.telegram.org)' };
    }

    const tab = tabs[0];

    // Send message to content script to do the fetch
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(
        tab.id,
        { type: 'START_MANUAL_FETCH', documentId },
        (response) => {
          if (chrome.runtime.lastError) {
            console.error('[TG Export] Tab message error:', chrome.runtime.lastError);
            resolve({ error: 'Could not communicate with Telegram tab. Please refresh the page.' });
          } else {
            resolve(response || { error: 'No response from content script' });
          }
        }
      );
    });

  } catch (err) {
    console.error('[TG Export] Manual fetch error:', err);
    return { error: err.message };
  }
}

async function handleVideoChunk(message) {
  const { documentId, start, end, total, data } = message;

  // Skip the initial size-check chunk (data is just [0])
  if (data.length === 1 && start === 0 && end === 0) {
    await saveVideoMeta(documentId, total);
    return { success: true };
  }

  // Convert array back to Uint8Array
  const uint8Array = new Uint8Array(data);

  // Save video metadata (will create if not exists)
  await saveVideoMeta(documentId, total);

  // Save the chunk
  await saveChunk(documentId, start, end, uint8Array);

  // Notify popup of update (if open)
  try {
    chrome.runtime.sendMessage({ type: 'VIDEOS_UPDATED' });
  } catch (e) {
    // Popup not open, ignore
  }

  return { success: true };
}

async function getVideoData(documentId) {
  const chunks = await getChunksForVideo(documentId);

  if (chunks.length === 0) {
    return { error: 'No chunks found' };
  }

  // Get total size from first chunk's video meta or calculate from chunks
  const videos = await getAllVideos();
  const video = videos.find(v => v.documentId === documentId);

  if (!video) {
    return { error: 'Video not found' };
  }

  // Check if we have all the data
  const totalBytesDownloaded = chunks.reduce((sum, c) => sum + c.size, 0);

  if (totalBytesDownloaded < video.totalSize) {
    return {
      error: 'Video incomplete',
      downloaded: totalBytesDownloaded,
      total: video.totalSize
    };
  }

  // Merge chunks into single buffer
  const mergedBuffer = new Uint8Array(video.totalSize);
  for (const chunk of chunks) {
    mergedBuffer.set(chunk.data, chunk.start);
  }

  // Convert to array for message passing
  return {
    data: Array.from(mergedBuffer),
    size: video.totalSize,
    documentId
  };
}
