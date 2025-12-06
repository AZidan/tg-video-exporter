/**
 * Content script running in MAIN world (page context)
 * Intercepts fetch requests for video chunks and handles manual fetching
 */

(function() {
  const PROGRESSIVE_URL_PATTERN = /\/a\/progressive\/document(\d+)/;
  const CHUNK_SIZE = 512 * 1024; // 512KB chunks (smaller to avoid message limits)

  // Intercept fetch to capture video responses
  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);

    try {
      const url = args[0]?.url || args[0];
      if (typeof url === 'string' && PROGRESSIVE_URL_PATTERN.test(url)) {
        const clone = response.clone();
        processVideoResponse(url, clone);
      }
    } catch (e) {
      console.debug('[TG Export] Error processing fetch:', e);
    }

    return response;
  };

  async function processVideoResponse(url, response) {
    const match = url.match(PROGRESSIVE_URL_PATTERN);
    if (!match) return;

    const documentId = match[1];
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
    const { documentId, requestId } = event.detail;
    console.log('[TG Export] Manual fetch requested:', documentId);

    const baseUrl = `https://web.telegram.org/a/progressive/document${documentId}`;

    try {
      // First request to get total size
      const headResponse = await originalFetch(baseUrl, {
        headers: { 'Range': 'bytes=0-0' },
        credentials: 'include'
      });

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
        const actualEnd = start + arrayBuffer.byteLength - 1;

        // Send chunk via postMessage (uses transferable, avoids copying)
        window.postMessage({
          type: 'TG_VIDEO_CHUNK',
          documentId,
          start,
          end: actualEnd,
          total: totalSize,
          data: arrayBuffer
        }, '*', [arrayBuffer]);

        downloaded += arrayBuffer.byteLength;

        // Small delay to let UI update
        await new Promise(r => setTimeout(r, 10));
      }

      // Done
      window.dispatchEvent(new CustomEvent('tg-fetch-result', {
        detail: { requestId, success: true, size: totalSize }
      }));

    } catch (err) {
      console.error('[TG Export] Fetch error:', err);
      window.dispatchEvent(new CustomEvent('tg-fetch-result', {
        detail: { requestId, error: err.message }
      }));
    }
  });

  console.log('[TG Export] Content script loaded in MAIN world');
})();
