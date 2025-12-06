/**
 * Popup UI controller
 */

const videoListEl = document.getElementById('video-list');
const storageInfoEl = document.getElementById('storage-info');
const clearAllBtn = document.getElementById('clear-all');
const statusDot = document.getElementById('status-dot');
const urlInput = document.getElementById('url-input');
const fetchBtn = document.getElementById('fetch-btn');
const fetchStatus = document.getElementById('fetch-status');

// Polling interval for progress updates
let pollInterval = null;

// Format bytes to human readable
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Get action button based on video status
function getActionButton(video) {
  const status = video.status || 'detected';
  const progress = video.progress || 0;

  switch (status) {
    case 'detected':
      return `<button class="btn-primary download-btn">Download</button>`;
    case 'downloading':
      return `<button class="btn-secondary" disabled>${progress}%</button>`;
    case 'complete':
      return `<button class="btn-primary export-btn">Export</button>`;
    default:
      return `<button class="btn-primary download-btn">Download</button>`;
  }
}

// Get status label
function getStatusLabel(video) {
  const status = video.status || 'detected';
  switch (status) {
    case 'detected':
      return '<span class="status-label status-detected">Ready</span>';
    case 'downloading':
      return '<span class="status-label status-downloading">Downloading</span>';
    case 'complete':
      return '<span class="status-label status-complete">Complete</span>';
    default:
      return '';
  }
}

// Render the video list
function renderVideos(videos) {
  if (!videos || videos.length === 0) {
    videoListEl.innerHTML = '<p class="empty-state">No videos detected yet. Play a video in Telegram to detect it.</p>';
    statusDot.classList.add('hidden');
    return;
  }

  // Show status dot if any video is downloading
  const hasDownloading = videos.some(v => v.status === 'downloading');
  statusDot.classList.toggle('hidden', !hasDownloading);

  const html = `
    <ul class="video-list">
      ${videos.map(video => `
        <li class="video-item ${video.status || 'detected'}" data-id="${video.documentId}">
          <div class="video-info">
            <span class="video-id">${video.documentId.slice(0, 8)}...</span>
            ${getStatusLabel(video)}
          </div>
          <div class="video-meta">
            <span class="video-size">${video.totalSize ? formatBytes(video.totalSize) : 'Unknown size'}</span>
            ${video.status === 'downloading' ? `<span class="video-progress">${video.progress || 0}%</span>` : ''}
          </div>
          ${video.status === 'downloading' ? `
            <div class="progress-bar">
              <div class="progress-fill" style="width: ${video.progress || 0}%"></div>
            </div>
          ` : ''}
          <div class="video-actions">
            <button class="btn-danger delete-btn" title="Delete">✕</button>
            ${getActionButton(video)}
          </div>
        </li>
      `).join('')}
    </ul>
  `;

  videoListEl.innerHTML = html;

  // Add event listeners for export buttons
  videoListEl.querySelectorAll('.export-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const item = e.target.closest('.video-item');
      exportVideo(item.dataset.id);
    });
  });

  // Add event listeners for download buttons
  videoListEl.querySelectorAll('.download-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const item = e.target.closest('.video-item');
      startDownload(item.dataset.id);
    });
  });

  // Add event listeners for delete buttons
  videoListEl.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const item = e.target.closest('.video-item');
      deleteVideo(item.dataset.id);
    });
  });
}

// Update storage info
async function updateStorageInfo() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_STORAGE_USED' });
  if (response && response.size !== undefined) {
    storageInfoEl.textContent = `${formatBytes(response.size)} used`;
  }
}

// Load and render videos
async function loadVideos() {
  try {
    const videos = await chrome.runtime.sendMessage({ type: 'GET_VIDEOS' });
    renderVideos(videos || []);
    updateStorageInfo();

    // Auto-start polling if there are incomplete videos
    const hasIncomplete = videos && videos.some(v => (v.progress || 0) < 100);
    if (hasIncomplete && !pollInterval) {
      startPolling();
    } else if (!hasIncomplete && pollInterval) {
      stopPolling();
    }
  } catch (err) {
    console.error('Error loading videos:', err);
  }
}

// Start polling for updates
function startPolling() {
  if (pollInterval) return;
  pollInterval = setInterval(loadVideos, 500); // Poll every 500ms
}

// Stop polling
function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

// Start downloading a detected video
async function startDownload(documentId) {
  const btn = videoListEl.querySelector(`[data-id="${documentId}"] .download-btn`);
  if (btn) {
    btn.textContent = 'Starting...';
    btn.disabled = true;
  }

  // Start polling for progress
  startPolling();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'START_DOWNLOAD',
      documentId
    });

    if (response.error) {
      alert(`Download failed: ${response.error}`);
      if (btn) {
        btn.textContent = 'Download';
        btn.disabled = false;
      }
    }
    // Polling will update the UI as download progresses

  } catch (err) {
    console.error('Download error:', err);
    alert('Download failed: ' + err.message);
    if (btn) {
      btn.textContent = 'Download';
      btn.disabled = false;
    }
  }
}

// Export a video - triggers download from the Telegram tab
async function exportVideo(documentId) {
  const btn = videoListEl.querySelector(`[data-id="${documentId}"] .export-btn`);
  const originalText = btn.textContent;
  btn.textContent = 'Exporting...';
  btn.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'EXPORT_VIDEO',
      documentId
    });

    if (response.error) {
      alert(`Export failed: ${response.error}`);
    }
    // Download is triggered from the Telegram tab, so no need to handle blob here

  } catch (err) {
    console.error('Export error:', err);
    alert('Export failed: ' + err.message);
  } finally {
    btn.textContent = originalText;
    btn.disabled = false;
  }
}

// Delete a video
async function deleteVideo(documentId) {
  await chrome.runtime.sendMessage({
    type: 'DELETE_VIDEO',
    documentId
  });
  loadVideos();
}

// Parse input - returns { documentId, streamParams? } or null
function parseInput(input) {
  input = input.trim();

  // Pattern 1: /a/progressive/document{ID}
  const progressiveMatch = input.match(/\/document(\d+)/);
  if (progressiveMatch) {
    return { documentId: progressiveMatch[1] };
  }

  // Pattern 2: /k/stream/{JSON} - full stream URL with auth
  const streamMatch = input.match(/\/k\/stream\/(.+)$/);
  if (streamMatch) {
    try {
      const jsonStr = decodeURIComponent(streamMatch[1]);
      const params = JSON.parse(jsonStr);
      if (params.location && params.location.id) {
        return {
          documentId: params.location.id,
          streamParams: params
        };
      }
    } catch (e) {
      console.error('Failed to parse stream URL:', e);
    }
  }

  // Pattern 3: Raw document ID
  if (/^\d+$/.test(input)) {
    return { documentId: input };
  }

  return null;
}

// Manual fetch
async function manualFetch() {
  const input = urlInput.value.trim();
  if (!input) {
    setFetchStatus('Please enter a URL or document ID', 'error');
    return;
  }

  const parsed = parseInput(input);
  if (!parsed) {
    setFetchStatus('Invalid URL or document ID', 'error');
    return;
  }

  const { documentId, streamParams } = parsed;

  fetchBtn.disabled = true;
  fetchBtn.textContent = 'Fetching...';

  const displayName = streamParams?.fileName || `${documentId.slice(0, 8)}...`;
  setFetchStatus(`Fetching ${displayName}`, '');

  // Start polling for progress updates
  startPolling();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'MANUAL_FETCH',
      documentId,
      streamParams // Pass full stream params if available
    });

    if (response.error) {
      setFetchStatus(response.error, 'error');
    } else {
      setFetchStatus(`Downloaded ${formatBytes(response.size)}`, 'success');
      urlInput.value = '';
    }
  } catch (err) {
    console.error('Fetch error:', err);
    setFetchStatus('Fetch failed: ' + err.message, 'error');
  } finally {
    fetchBtn.disabled = false;
    fetchBtn.textContent = 'Fetch';
    // Stop polling and do final refresh
    stopPolling();
    loadVideos();
  }
}

function setFetchStatus(text, type) {
  fetchStatus.textContent = text;
  fetchStatus.className = 'fetch-status' + (type ? ' ' + type : '');
}

// Event listeners
fetchBtn.addEventListener('click', manualFetch);
urlInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    manualFetch();
  }
});

clearAllBtn.addEventListener('click', async () => {
  if (confirm('Delete all captured videos?')) {
    await chrome.runtime.sendMessage({ type: 'CLEAR_ALL' });
    loadVideos();
  }
});

// Listen for updates from background
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'VIDEOS_UPDATED') {
    loadVideos();
  }
});

// Cleanup on popup close
window.addEventListener('unload', stopPolling);

// Initial load
loadVideos();
