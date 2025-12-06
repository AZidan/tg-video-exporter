/**
 * Bridge script running in ISOLATED world
 * Stores video chunks directly to IndexedDB to avoid message size limits
 */

const DB_NAME = 'tg-video-export';
const DB_VERSION = 1;
const STORE_VIDEOS = 'videos';
const STORE_CHUNKS = 'chunks';

let db = null;

// Initialize IndexedDB
async function initDB() {
  if (db) return db;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      resolve(db);
    };

    request.onupgradeneeded = (event) => {
      const database = event.target.result;

      if (!database.objectStoreNames.contains(STORE_VIDEOS)) {
        const videoStore = database.createObjectStore(STORE_VIDEOS, { keyPath: 'documentId' });
        videoStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!database.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = database.createObjectStore(STORE_CHUNKS, { keyPath: ['documentId', 'start'] });
        chunkStore.createIndex('documentId', 'documentId', { unique: false });
      }
    };
  });
}

// Video status enum
const VideoStatus = {
  DETECTED: 'detected',
  DOWNLOADING: 'downloading',
  COMPLETE: 'complete'
};

// Save video metadata (for detected videos, before downloading starts)
async function saveVideoMeta(documentId, totalSize, options = {}) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS], 'readwrite');
    const store = tx.objectStore(STORE_VIDEOS);

    const getRequest = store.get(documentId);
    getRequest.onsuccess = () => {
      const existing = getRequest.result;
      const video = existing || {
        documentId,
        totalSize: totalSize || 0,
        status: VideoStatus.DETECTED,
        createdAt: Date.now()
      };

      // Update totalSize if provided and not already set
      if (totalSize && (!existing || !existing.totalSize)) {
        video.totalSize = totalSize;
      }

      // Update status if provided
      if (options.status) {
        video.status = options.status;
      }

      // Store stream params if provided
      if (options.streamParams) {
        video.streamParams = options.streamParams;
      }

      // Store URL if provided
      if (options.url) {
        video.url = options.url;
      }

      store.put(video);
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Save a chunk
async function saveChunk(documentId, start, end, data) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_CHUNKS], 'readwrite');
    const store = tx.objectStore(STORE_CHUNKS);

    store.put({
      documentId,
      start,
      end,
      data: new Uint8Array(data),
      size: end - start + 1
    });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Get all videos with progress and computed status
async function getAllVideos() {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readonly');
    const videoStore = tx.objectStore(STORE_VIDEOS);

    const videos = [];
    const videoRequest = videoStore.openCursor();

    videoRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        videos.push(cursor.value);
        cursor.continue();
      }
    };

    tx.oncomplete = async () => {
      for (const video of videos) {
        const chunks = await getChunksForVideo(video.documentId);
        video.bytesDownloaded = chunks.reduce((sum, c) => sum + c.size, 0);
        video.progress = video.totalSize > 0
          ? Math.round((video.bytesDownloaded / video.totalSize) * 100)
          : 0;

        // Compute effective status based on progress
        if (video.progress >= 100) {
          video.status = VideoStatus.COMPLETE;
        } else if (video.bytesDownloaded > 0 || video.status === VideoStatus.DOWNLOADING) {
          video.status = VideoStatus.DOWNLOADING;
        } else {
          video.status = video.status || VideoStatus.DETECTED;
        }
      }
      resolve(videos);
    };

    tx.onerror = () => reject(tx.error);
  });
}

// Get chunks for a video
async function getChunksForVideo(documentId) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_CHUNKS], 'readonly');
    const store = tx.objectStore(STORE_CHUNKS);
    const index = store.index('documentId');

    const chunks = [];
    const request = index.openCursor(IDBKeyRange.only(documentId));

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        chunks.push(cursor.value);
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      chunks.sort((a, b) => a.start - b.start);
      resolve(chunks);
    };

    tx.onerror = () => reject(tx.error);
  });
}

// Export video - creates blob and triggers download directly
async function exportVideo(documentId) {
  try {
    await initDB();

    const videos = await getAllVideos();
    const video = videos.find(v => v.documentId === documentId);

    if (!video) {
      return { error: 'Video not found' };
    }

    const chunks = await getChunksForVideo(documentId);
    if (chunks.length === 0) {
      return { error: 'No chunks found' };
    }

    const totalBytesDownloaded = chunks.reduce((sum, c) => sum + c.size, 0);
    if (totalBytesDownloaded < video.totalSize) {
      return { error: 'Video incomplete' };
    }

    console.log('[TG Export] Merging', chunks.length, 'chunks, total size:', video.totalSize);

    // Merge chunks
    const mergedBuffer = new Uint8Array(video.totalSize);
    for (const chunk of chunks) {
      // Ensure data is Uint8Array (IndexedDB may return different typed array views)
      const chunkData = chunk.data instanceof Uint8Array
        ? chunk.data
        : new Uint8Array(chunk.data.buffer || chunk.data);
      mergedBuffer.set(chunkData, chunk.start);
    }

    console.log('[TG Export] Creating blob...');

    // Create blob and trigger download
    const blob = new Blob([mergedBuffer], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    console.log('[TG Export] Triggering download...');

    const a = document.createElement('a');
    a.href = url;
    a.download = `telegram-video-${documentId.slice(0, 8)}.mp4`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // Cleanup after a short delay
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return { success: true, size: video.totalSize };
  } catch (err) {
    console.error('[TG Export] Export error:', err);
    return { error: err.message || 'Export failed' };
  }
}

// Delete a video
async function deleteVideo(documentId) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readwrite');
    const videoStore = tx.objectStore(STORE_VIDEOS);
    const chunkStore = tx.objectStore(STORE_CHUNKS);

    videoStore.delete(documentId);

    const index = chunkStore.index('documentId');
    const request = index.openCursor(IDBKeyRange.only(documentId));

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Clear all
async function clearAll() {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readwrite');
    tx.objectStore(STORE_VIDEOS).clear();
    tx.objectStore(STORE_CHUNKS).clear();

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Get storage used
async function getStorageUsed() {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_CHUNKS], 'readonly');
    const store = tx.objectStore(STORE_CHUNKS);

    let totalSize = 0;
    const request = store.openCursor();

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        totalSize += cursor.value.size;
        cursor.continue();
      }
    };

    tx.oncomplete = () => resolve(totalSize);
    tx.onerror = () => reject(tx.error);
  });
}

// Listen for messages from MAIN world via postMessage
window.addEventListener('message', async (event) => {
  if (event.source !== window) return;

  const { type, documentId, start, end, total, totalSize, data, streamParams, url } = event.data;

  // Handle detected video (just save metadata, don't start downloading)
  if (type === 'TG_VIDEO_DETECTED') {
    try {
      // Check if video already exists and is complete or downloading
      const existingVideos = await getAllVideos();
      const existing = existingVideos.find(v => v.documentId === documentId);

      if (existing && existing.status === VideoStatus.COMPLETE) {
        console.log('[TG Export Bridge] Video already complete, skipping:', documentId);
        return;
      }

      if (existing && existing.status === VideoStatus.DOWNLOADING) {
        console.log('[TG Export Bridge] Video already downloading, skipping:', documentId);
        return;
      }

      console.log('[TG Export Bridge] Video detected:', documentId);
      await saveVideoMeta(documentId, null, {
        status: VideoStatus.DETECTED,
        streamParams,
        url
      });
    } catch (err) {
      console.error('[TG Export Bridge] Error saving detected video:', err);
    }
  }

  if (type === 'TG_VIDEO_META') {
    try {
      await saveVideoMeta(documentId, totalSize, { status: VideoStatus.DOWNLOADING });
    } catch (err) {
      console.error('[TG Export Bridge] Error saving meta:', err);
    }
  }

  if (type === 'TG_VIDEO_CHUNK') {
    try {
      await saveVideoMeta(documentId, total, { status: VideoStatus.DOWNLOADING });
      await saveChunk(documentId, start, end, data);
      console.log('[TG Export Bridge] Saved chunk:', documentId, `${start}-${end}`);
    } catch (err) {
      console.error('[TG Export Bridge] Error saving chunk:', err);
    }
  }
});

// Track pending fetch requests
const pendingFetches = new Map();

// Listen for messages from background/popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'START_MANUAL_FETCH') {
    const requestId = Date.now().toString();
    pendingFetches.set(requestId, sendResponse);

    window.dispatchEvent(new CustomEvent('tg-manual-fetch', {
      detail: {
        documentId: message.documentId,
        streamParams: message.streamParams,
        requestId
      }
    }));

    return true;
  }

  if (message.type === 'BRIDGE_GET_VIDEOS') {
    getAllVideos().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'BRIDGE_EXPORT_VIDEO') {
    exportVideo(message.documentId).then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'BRIDGE_DELETE_VIDEO') {
    deleteVideo(message.documentId).then(() => sendResponse({ success: true })).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'BRIDGE_CLEAR_ALL') {
    clearAll().then(() => sendResponse({ success: true })).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'BRIDGE_GET_STORAGE_USED') {
    getStorageUsed().then(size => sendResponse({ size })).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  // Start downloading a detected video
  if (message.type === 'BRIDGE_START_DOWNLOAD') {
    const { documentId } = message;
    console.log('[TG Export Bridge] Starting download for:', documentId);

    // Get video info to retrieve streamParams
    getAllVideos().then(videos => {
      const video = videos.find(v => v.documentId === documentId);
      if (!video) {
        sendResponse({ error: 'Video not found' });
        return;
      }

      if (video.status === VideoStatus.COMPLETE) {
        sendResponse({ error: 'Video already downloaded' });
        return;
      }

      // Trigger fetch via content script
      const requestId = 'download-' + Date.now().toString();
      pendingFetches.set(requestId, sendResponse);

      window.dispatchEvent(new CustomEvent('tg-manual-fetch', {
        detail: {
          documentId,
          streamParams: video.streamParams,
          requestId
        }
      }));
    }).catch(err => sendResponse({ error: err.message }));

    return true;
  }

  // Handle auto-detected video from webRequest API (no longer used, but keep for compatibility)
  if (message.type === 'VIDEO_DETECTED') {
    console.log('[TG Export Bridge] Video detected via webRequest:', message.documentId);

    // Check if we already have this video
    getAllVideos().then(videos => {
      const existing = videos.find(v => v.documentId === message.documentId);
      if (existing && existing.progress === 100) {
        console.log('[TG Export Bridge] Video already complete, skipping');
        return;
      }

      // Trigger automatic fetch via content script
      const requestId = 'auto-' + Date.now().toString();
      window.dispatchEvent(new CustomEvent('tg-manual-fetch', {
        detail: {
          documentId: message.documentId,
          streamParams: message.streamParams,
          requestId
        }
      }));
    });

    sendResponse({ success: true });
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

// Initialize DB on load
initDB().then(() => {
  console.log('[TG Export] Bridge script loaded with IndexedDB');
}).catch(err => {
  console.error('[TG Export] Failed to init DB:', err);
});
