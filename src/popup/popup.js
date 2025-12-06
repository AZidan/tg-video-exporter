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

// Format bytes to human readable
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Render the video list
function renderVideos(videos) {
  if (!videos || videos.length === 0) {
    videoListEl.innerHTML = '<p class="empty-state">No videos captured yet</p>';
    statusDot.classList.add('hidden');
    return;
  }

  // Show status dot if any video is incomplete
  const hasIncomplete = videos.some(v => v.progress < 100);
  statusDot.classList.toggle('hidden', !hasIncomplete);

  const html = `
    <ul class="video-list">
      ${videos.map(video => `
        <li class="video-item" data-id="${video.documentId}">
          <div class="video-info">
            <span class="video-id">${video.documentId.slice(0, 8)}...</span>
            <span class="video-size">${formatBytes(video.totalSize)}</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill" style="width: ${video.progress}%"></div>
          </div>
          <div class="video-actions">
            <button class="btn-danger delete-btn" title="Delete">✕</button>
            <button class="btn-primary export-btn" ${video.progress < 100 ? 'disabled' : ''}>
              Export
            </button>
          </div>
        </li>
      `).join('')}
    </ul>
  `;

  videoListEl.innerHTML = html;

  // Add event listeners
  videoListEl.querySelectorAll('.export-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const item = e.target.closest('.video-item');
      exportVideo(item.dataset.id);
    });
  });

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
  const videos = await chrome.runtime.sendMessage({ type: 'GET_VIDEOS' });
  renderVideos(videos);
  updateStorageInfo();
}

// Export a video
async function exportVideo(documentId) {
  const btn = videoListEl.querySelector(`[data-id="${documentId}"] .export-btn`);
  const originalText = btn.textContent;
  btn.textContent = 'Exporting...';
  btn.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_VIDEO_DATA',
      documentId
    });

    if (response.error) {
      alert(`Export failed: ${response.error}`);
      return;
    }

    // Create blob and download
    const uint8Array = new Uint8Array(response.data);
    const blob = new Blob([uint8Array], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `telegram-video-${documentId.slice(0, 8)}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

  } catch (err) {
    console.error('Export error:', err);
    alert('Export failed. Check console for details.');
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

// Extract document ID from URL or raw ID
function extractDocumentId(input) {
  input = input.trim();

  // Check if it's a full URL
  const urlMatch = input.match(/\/document(\d+)/);
  if (urlMatch) {
    return urlMatch[1];
  }

  // Check if it's just a number
  if (/^\d+$/.test(input)) {
    return input;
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

  const documentId = extractDocumentId(input);
  if (!documentId) {
    setFetchStatus('Invalid URL or document ID', 'error');
    return;
  }

  fetchBtn.disabled = true;
  fetchBtn.textContent = 'Fetching...';
  setFetchStatus(`Fetching document ${documentId.slice(0, 8)}...`, '');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'MANUAL_FETCH',
      documentId
    });

    if (response.error) {
      setFetchStatus(response.error, 'error');
    } else {
      setFetchStatus(`Downloaded ${formatBytes(response.size)}`, 'success');
      urlInput.value = '';
      loadVideos();
    }
  } catch (err) {
    console.error('Fetch error:', err);
    setFetchStatus('Fetch failed: ' + err.message, 'error');
  } finally {
    fetchBtn.disabled = false;
    fetchBtn.textContent = 'Fetch';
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

// Initial load
loadVideos();
