/**
 * Content script running in MAIN world (page context)
 * Intercepts fetch requests for video chunks and handles manual fetching
 */

(function() {
  const PROGRESSIVE_URL_PATTERN = /\/a\/progressive\/document(\d+)/;
  const STREAM_URL_PATTERN = /\/k\/stream\/(.+)$/;
  const CHUNK_SIZE = 512 * 1024; // 512KB chunks (smaller to avoid message limits)

  // Extract document ID from URL (supports both patterns)
  function extractDocIdFromUrl(url) {
    // Pattern 1: /a/progressive/document{ID}
    const progressiveMatch = url.match(PROGRESSIVE_URL_PATTERN);
    if (progressiveMatch) {
      return progressiveMatch[1];
    }

    // Pattern 2: /k/stream/{JSON}
    const streamMatch = url.match(STREAM_URL_PATTERN);
    if (streamMatch) {
      try {
        const params = JSON.parse(decodeURIComponent(streamMatch[1]));
        if (params.location && params.location.id) {
          return params.location.id;
        }
      } catch (e) {
        console.debug('[TG Export] Failed to parse stream URL');
      }
    }

    return null;
  }

  // Intercept fetch to capture video responses
  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);

    try {
      const url = args[0]?.url || args[0];
      if (typeof url === 'string') {
        const documentId = extractDocIdFromUrl(url);
        if (documentId) {
          console.log('[TG Export] Intercepted fetch:', url.slice(0, 100));
          const clone = response.clone();
          processVideoResponse(documentId, clone);
        }
      }
    } catch (e) {
      console.debug('[TG Export] Error processing fetch:', e);
    }

    return response;
  };

  // Also intercept XMLHttpRequest for video requests
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._tgUrl = url;
    this._tgDocId = extractDocIdFromUrl(url);
    if (this._tgDocId) {
      console.log('[TG Export] XHR open:', url.slice(0, 100));
    }
    return originalXHROpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function(...args) {
    if (this._tgDocId) {
      this.addEventListener('load', () => {
        try {
          const contentRange = this.getResponseHeader('content-range');
          if (contentRange && this.response) {
            const rangeMatch = contentRange.match(/bytes (\d+)-(\d+)\/(\d+)/);
            if (rangeMatch) {
              const start = parseInt(rangeMatch[1], 10);
              const end = parseInt(rangeMatch[2], 10);
              const total = parseInt(rangeMatch[3], 10);

              console.log('[TG Export] XHR captured chunk:', this._tgDocId, `${start}-${end}/${total}`);

              // Convert response to ArrayBuffer
              let arrayBuffer;
              if (this.response instanceof ArrayBuffer) {
                arrayBuffer = this.response;
              } else if (this.response instanceof Blob) {
                this.response.arrayBuffer().then(ab => {
                  window.postMessage({
                    type: 'TG_VIDEO_CHUNK',
                    documentId: this._tgDocId,
                    start,
                    end,
                    total,
                    data: ab
                  }, '*', [ab]);
                });
                return;
              } else {
                console.log('[TG Export] XHR response type:', typeof this.response, this.responseType);
                return;
              }

              window.postMessage({
                type: 'TG_VIDEO_CHUNK',
                documentId: this._tgDocId,
                start,
                end,
                total,
                data: arrayBuffer
              }, '*', [arrayBuffer]);
            }
          }
        } catch (e) {
          console.debug('[TG Export] XHR processing error:', e);
        }
      });
    }
    return originalXHRSend.apply(this, args);
  };

  async function processVideoResponse(documentId, response) {
    const contentRange = response.headers.get('content-range');

    if (!contentRange) return;

    const rangeMatch = contentRange.match(/bytes (\d+)-(\d+)\/(\d+)/);
    if (!rangeMatch) return;

    const start = parseInt(rangeMatch[1], 10);
    const end = parseInt(rangeMatch[2], 10);
    const total = parseInt(rangeMatch[3], 10);

    console.log('[TG Export] Captured chunk:', documentId, `${start}-${end}/${total}`);

    const arrayBuffer = await response.arrayBuffer();

    // Send chunk via postMessage to bridge (uses structured clone, more efficient)
    window.postMessage({
      type: 'TG_VIDEO_CHUNK',
      documentId,
      start,
      end,
      total,
      data: arrayBuffer
    }, '*', [arrayBuffer]);
  }

  // Listen for manual fetch requests from the bridge
  window.addEventListener('tg-manual-fetch', async (event) => {
    const { documentId, streamParams, requestId } = event.detail;
    console.log('[TG Export] Manual fetch requested:', documentId, streamParams ? '(with stream params)' : '');

    // Use stream URL if we have full params, otherwise fall back to progressive
    const baseUrl = streamParams
      ? `https://web.telegram.org/k/stream/${encodeURIComponent(JSON.stringify(streamParams))}`
      : `https://web.telegram.org/a/progressive/document${documentId}`;

    console.log('[TG Export] Base URL:', baseUrl);

    try {
      // First request to get total size
      console.log('[TG Export] Making initial range request...');
      const headResponse = await originalFetch(baseUrl, {
        headers: { 'Range': 'bytes=0-0' },
        credentials: 'include'
      });
      console.log('[TG Export] Initial response status:', headResponse.status);

      if (!headResponse.ok && headResponse.status !== 206) {
        window.dispatchEvent(new CustomEvent('tg-fetch-result', {
          detail: { requestId, error: `Request failed: ${headResponse.status}` }
        }));
        return;
      }

      const contentRange = headResponse.headers.get('content-range');
      if (!contentRange) {
        window.dispatchEvent(new CustomEvent('tg-fetch-result', {
          detail: { requestId, error: 'No Content-Range header' }
        }));
        return;
      }

      const rangeMatch = contentRange.match(/bytes \d+-\d+\/(\d+)/);
      if (!rangeMatch) {
        window.dispatchEvent(new CustomEvent('tg-fetch-result', {
          detail: { requestId, error: 'Could not parse Content-Range' }
        }));
        return;
      }

      const totalSize = parseInt(rangeMatch[1], 10);
      console.log('[TG Export] Total size:', totalSize);

      // Notify about video metadata
      window.postMessage({
        type: 'TG_VIDEO_META',
        documentId,
        totalSize
      }, '*');

      // Download in chunks
      let downloaded = 0;
      while (downloaded < totalSize) {
        const start = downloaded;
        const end = Math.min(downloaded + CHUNK_SIZE - 1, totalSize - 1);

        console.log('[TG Export] Fetching:', `${start}-${end}/${totalSize}`);

        const response = await originalFetch(baseUrl, {
          headers: { 'Range': `bytes=${start}-${end}` },
          credentials: 'include'
        });

        if (!response.ok && response.status !== 206) {
          window.dispatchEvent(new CustomEvent('tg-fetch-result', {
            detail: { requestId, error: `Chunk failed: ${response.status}` }
          }));
          return;
        }

        const arrayBuffer = await response.arrayBuffer();
        const chunkSize = arrayBuffer.byteLength; // Capture size BEFORE transfer
        const actualEnd = start + chunkSize - 1;

        // Send chunk via postMessage (uses transferable, avoids copying)
        // Note: arrayBuffer becomes detached after this, so we captured size above
        window.postMessage({
          type: 'TG_VIDEO_CHUNK',
          documentId,
          start,
          end: actualEnd,
          total: totalSize,
          data: arrayBuffer
        }, '*', [arrayBuffer]);

        downloaded += chunkSize; // Use captured size, not arrayBuffer.byteLength

        // Small delay to let UI update
        await new Promise(r => setTimeout(r, 10));
      }

      // Done
      window.dispatchEvent(new CustomEvent('tg-fetch-result', {
        detail: { requestId, success: true, size: totalSize }
      }));

    } catch (err) {
      console.error('[TG Export] Fetch error:', err);
      console.error('[TG Export] Error name:', err.name);
      console.error('[TG Export] Error stack:', err.stack);
      console.error('[TG Export] URL attempted:', baseUrl);
      window.dispatchEvent(new CustomEvent('tg-fetch-result', {
        detail: { requestId, error: `${err.name}: ${err.message}` }
      }));
    }
  });

  // Monitor video elements for blob URLs (Telegram creates blob: URLs for videos)
  function observeVideoElements() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeName === 'VIDEO') {
            monitorVideo(node);
          } else if (node.querySelectorAll) {
            node.querySelectorAll('video').forEach(monitorVideo);
          }
        }
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true
    });

    // Also check existing videos
    document.querySelectorAll('video').forEach(monitorVideo);
  }

  const monitoredVideos = new WeakSet();

  // Track videos we've already started fetching
  const fetchingVideos = new Set();

  function monitorVideo(video) {
    if (monitoredVideos.has(video)) return;
    monitoredVideos.add(video);

    const src = video.src || '';
    console.log('[TG Export] Found video element:', src || '(no src yet)');

    // Try to extract document ID and start fetch
    if (src) {
      tryAutoFetch(src);
    }

    // Watch for src changes
    const srcObserver = new MutationObserver(() => {
      if (video.src) {
        console.log('[TG Export] Video src changed:', video.src.slice(0, 100));
        tryAutoFetch(video.src);
      }
    });
    srcObserver.observe(video, { attributes: true, attributeFilter: ['src'] });

    // Also listen for when video starts playing
    video.addEventListener('loadstart', () => {
      const videoSrc = video.src || video.currentSrc || '';
      console.log('[TG Export] Video loadstart:', videoSrc.slice(0, 100));
      if (videoSrc) {
        tryAutoFetch(videoSrc);
      }
    });
  }

  function tryAutoFetch(url) {
    // Extract document ID - check both progressive and stream URL patterns
    let documentId = null;
    let streamParams = null;

    // Pattern 1: /a/progressive/document{ID}
    const progressiveMatch = url.match(PROGRESSIVE_URL_PATTERN);
    if (progressiveMatch) {
      documentId = progressiveMatch[1];
    }

    // Pattern 2: /k/stream/{JSON}
    if (!documentId) {
      const streamMatch = url.match(STREAM_URL_PATTERN);
      if (streamMatch) {
        try {
          const params = JSON.parse(decodeURIComponent(streamMatch[1]));
          if (params.location && params.location.id) {
            documentId = params.location.id;
            streamParams = params;
            console.log('[TG Export] Detected stream URL with params:', params.fileName || documentId);
          }
        } catch (e) {
          console.debug('[TG Export] Failed to parse stream URL');
        }
      }
    }

    if (!documentId) return;

    // Don't fetch the same video twice
    if (fetchingVideos.has(documentId)) {
      console.log('[TG Export] Already fetching:', documentId);
      return;
    }

    console.log('[TG Export] Auto-fetch triggered for:', documentId, streamParams ? '(with stream params)' : '');
    fetchingVideos.add(documentId);

    // Dispatch event to trigger the fetch (same as manual fetch)
    const requestId = 'auto-' + Date.now().toString();
    window.dispatchEvent(new CustomEvent('tg-manual-fetch', {
      detail: {
        documentId,
        streamParams,
        requestId
      }
    }));
  }

  // Start observing when DOM is ready
  if (document.body) {
    observeVideoElements();
  } else {
    document.addEventListener('DOMContentLoaded', observeVideoElements);
  }

  console.log('[TG Export] Content script loaded in MAIN world');
})();
