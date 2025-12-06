# Telegram Video Exporter - Project Context

## Project Overview
A Chrome extension/tool to export videos from Telegram Web, extracting media segments and concatenating them into complete video files.

## Problem Statement
Telegram Web streams videos in segments (chunks). Users who want to download/export videos need a way to:
1. Capture all video segments from Chrome's network requests
2. Identify which segments belong to which video
3. Concatenate segments in the correct order
4. Export as complete, playable video files

## Target Users
- Telegram users who want to save videos locally
- Content creators backing up their own content
- Users with legitimate need to export their media

## Core Features (MVP)
1. **Segment Capture** - Intercept video segments from Telegram Web
2. **Video Identification** - Group segments by source video
3. **Segment Ordering** - Ensure correct playback order
4. **Concatenation** - Merge segments into single video file
5. **Export** - Download as MP4/WebM file

## Technical Stack (Proposed)
- **Platform**: Chrome Extension (Manifest V3)
- **Languages**: TypeScript, HTML, CSS
- **Video Processing**: Browser-native APIs or ffmpeg.wasm
- **Storage**: IndexedDB for temporary segment storage

## Architecture Decisions
- Use `chrome.webRequest` API to intercept network requests
- Store chunks in IndexedDB keyed by document ID + byte range
- Simple byte concatenation (no transcoding needed)
- Service Worker for background processing

## Technical Findings (from Network Analysis)

### URL Pattern
```
https://web.telegram.org/a/progressive/document{DOCUMENT_ID}
```
- Each video has a unique document ID (e.g., `6030731058268346439`)
- All chunks for a video share the same document ID

### Request/Response Details
- **Method**: GET with Range headers
- **Status**: 206 Partial Content
- **Initiator**: ServiceWorker
- **Content-Range Header**: `bytes {start}-{end}/{total}`
  - Example: `bytes 13762560-14286847/20778708`
  - Provides exact byte positions and total file size

### Chunk Characteristics
- Variable chunk sizes (200KB - 800KB observed)
- Standard HTTP Range Request protocol
- Binary video data (likely MP4 container)
- No HLS/DASH segmentation - just progressive download

### Implementation Approach
1. **Intercept**: Monitor requests to `*/progressive/document*`
2. **Track**: Parse Content-Range headers for byte positions
3. **Store**: Save each chunk with its byte range in IndexedDB
4. **Merge**: Concatenate chunks in byte order (simple binary merge)
5. **Export**: Create Blob and trigger download

## Success Metrics
- Successfully capture 100% of video segments
- Correctly concatenate all segments in order
- Export playable video files
- Minimal impact on browsing performance

## Constraints
- Chrome Extension API limitations
- Browser memory limits for large videos (consider streaming to disk)
- Manifest V3 service worker constraints (5-minute timeout)
- No server-side processing (client-only)

## Resolved Questions
1. ✅ URL Pattern: `web.telegram.org/a/progressive/document{ID}`
2. ✅ Format: Binary chunks (MP4), not TS/HLS segments
3. ✅ Ordering: Content-Range header provides exact byte positions
4. ⚠️ Max size: TBD - depends on IndexedDB limits (~50% of disk space)
