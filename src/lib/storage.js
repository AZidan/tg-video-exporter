/**
 * IndexedDB storage layer for video chunks
 */

const DB_NAME = 'tg-video-export';
const DB_VERSION = 1;
const STORE_VIDEOS = 'videos';
const STORE_CHUNKS = 'chunks';

let db = null;

/**
 * Initialize the database
 */
export async function initDB() {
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

      // Store for video metadata
      if (!database.objectStoreNames.contains(STORE_VIDEOS)) {
        const videoStore = database.createObjectStore(STORE_VIDEOS, { keyPath: 'documentId' });
        videoStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      // Store for video chunks
      if (!database.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = database.createObjectStore(STORE_CHUNKS, { keyPath: ['documentId', 'start'] });
        chunkStore.createIndex('documentId', 'documentId', { unique: false });
      }
    };
  });
}

/**
 * Save or update video metadata
 */
export async function saveVideoMeta(documentId, totalSize) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS], 'readwrite');
    const store = tx.objectStore(STORE_VIDEOS);

    // Get existing or create new
    const getRequest = store.get(documentId);

    getRequest.onsuccess = () => {
      const existing = getRequest.result;
      const video = existing || {
        documentId,
        totalSize,
        createdAt: Date.now(),
        bytesDownloaded: 0
      };

      if (!existing) {
        video.totalSize = totalSize;
      }

      store.put(video);
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Save a video chunk
 */
export async function saveChunk(documentId, start, end, data) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readwrite');
    const chunkStore = tx.objectStore(STORE_CHUNKS);
    const videoStore = tx.objectStore(STORE_VIDEOS);

    // Save chunk
    chunkStore.put({
      documentId,
      start,
      end,
      data,
      size: end - start + 1
    });

    // Update video bytes downloaded
    const getRequest = videoStore.get(documentId);
    getRequest.onsuccess = () => {
      const video = getRequest.result;
      if (video) {
        // Recalculate total downloaded (we'll do this properly in getVideoProgress)
        videoStore.put(video);
      }
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Get all videos with their progress
 */
export async function getAllVideos() {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readonly');
    const videoStore = tx.objectStore(STORE_VIDEOS);
    const chunkStore = tx.objectStore(STORE_CHUNKS);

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
      // Calculate progress for each video
      for (const video of videos) {
        const chunks = await getChunksForVideo(video.documentId);
        video.bytesDownloaded = chunks.reduce((sum, c) => sum + c.size, 0);
        video.progress = video.totalSize > 0
          ? Math.round((video.bytesDownloaded / video.totalSize) * 100)
          : 0;
        video.chunkCount = chunks.length;
      }
      resolve(videos);
    };

    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Get all chunks for a video
 */
export async function getChunksForVideo(documentId) {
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
      // Sort by start position
      chunks.sort((a, b) => a.start - b.start);
      resolve(chunks);
    };

    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Delete a video and its chunks
 */
export async function deleteVideo(documentId) {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readwrite');
    const videoStore = tx.objectStore(STORE_VIDEOS);
    const chunkStore = tx.objectStore(STORE_CHUNKS);

    // Delete video metadata
    videoStore.delete(documentId);

    // Delete all chunks for this video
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

/**
 * Clear all data
 */
export async function clearAll() {
  await initDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_CHUNKS], 'readwrite');
    tx.objectStore(STORE_VIDEOS).clear();
    tx.objectStore(STORE_CHUNKS).clear();

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Get total storage used
 */
export async function getStorageUsed() {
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
