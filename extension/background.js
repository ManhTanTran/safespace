/**
 * SafeSpace Background Service Worker.
 * Receives collected YouTube comments from popup.js or content.js (when auto-scrolling),
 * chunks them into batches of <= 16 (matching MAX_BATCH_SIZE in safespace_ml),
 * and sends them to the SafeSpace Backend API.
 */

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const MAX_BATCH_SIZE = 16;

async function getBackendUrl() {
  const stored = await chrome.storage.local.get(["backendUrl"]);
  return (stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
}

async function updateStats(delta) {
  const stored = await chrome.storage.local.get(["scanStats"]);
  const current = {
    totalScanned: 0,
    totalSent: 0,
    queuedCount: 0,
    duplicateCount: 0,
    errorCount: 0,
    lastVideoId: "",
    lastVideoTitle: "",
    lastScanAt: null,
    lastError: null,
    ...(stored.scanStats || {})
  };

  const updated = {
    totalScanned: current.totalScanned + (delta.totalScanned || 0),
    totalSent: current.totalSent + (delta.totalSent || 0),
    queuedCount: current.queuedCount + (delta.queuedCount || 0),
    duplicateCount: current.duplicateCount + (delta.duplicateCount || 0),
    errorCount: current.errorCount + (delta.errorCount || 0),
    lastVideoId: delta.videoId || current.lastVideoId,
    lastVideoTitle: delta.videoTitle || current.lastVideoTitle,
    lastScanAt: new Date().toISOString(),
    lastError: delta.error !== undefined ? delta.error : null
  };

  await chrome.storage.local.set({ scanStats: updated });
  if (updated.errorCount > 0) {
    chrome.action.setBadgeText({ text: String(updated.errorCount) });
    chrome.action.setBadgeBackgroundColor({ color: "#DC2626" });
  } else if (updated.totalSent > 0) {
    chrome.action.setBadgeText({ text: String(updated.totalSent) });
    chrome.action.setBadgeBackgroundColor({ color: "#16A34A" });
  }
  return updated;
}

async function ingestCommentsToBackend(comments, videoId, videoTitle) {
  if (!Array.isArray(comments) || comments.length === 0) {
    const stored = await chrome.storage.local.get(["scanStats"]);
    return {
      ok: true,
      sent: 0,
      queued: 0,
      duplicates: 0,
      errors: 0,
      stats: stored.scanStats || null
    };
  }

  const backendUrl = await getBackendUrl();
  let queued = 0;
  let duplicates = 0;
  let errors = 0;
  let sent = 0;
  const acceptedCommentIds = [];
  const retryableCommentIds = [];
  const rejectedCommentIds = [];
  let currentChunk = [];

  try {
    for (let i = 0; i < comments.length; i += MAX_BATCH_SIZE) {
      const chunk = comments.slice(i, i + MAX_BATCH_SIZE);
      currentChunk = chunk;
      const response = await fetch(`${backendUrl}/api/comments/batch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          video_id: videoId,
          source: videoTitle,
          comments: chunk
        })
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Backend HTTP ${response.status}: ${text.slice(0, 120)}`);
      }

      const result = await response.json();
      sent += typeof result.accepted === "number"
        ? result.accepted
        : (typeof result.processed === "number" ? result.processed : chunk.length);
      queued += result.queued || 0;
      duplicates += result.duplicates || 0;
      errors += result.error_count || 0;
      const itemResults = result.items || [];
      for (let j = 0; j < itemResults.length; j += 1) {
        const item = itemResults[j];
        const status = Number(item.http_status);
        const commentId = item.comment_id || chunk[j]?.comment_id;
        if (!commentId) continue;
        if (status < 400) {
          acceptedCommentIds.push(String(commentId));
        } else if (status === 429 || status >= 500) {
          retryableCommentIds.push(String(commentId));
        } else {
          rejectedCommentIds.push(String(commentId));
        }
      }
      currentChunk = [];
    }

    const stats = await updateStats({
      totalScanned: comments.length,
      totalSent: sent,
      queuedCount: queued,
      duplicateCount: duplicates,
      errorCount: errors,
      videoId,
      videoTitle,
      error: errors ? `${errors} comment(s) were not accepted` : null
    });

    return {
      ok: true,
      sent,
      queued,
      duplicates,
      errors,
      acceptedCommentIds,
      retryableCommentIds,
      rejectedCommentIds,
      stats
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const accepted = new Set(acceptedCommentIds);
    for (const item of currentChunk) {
      if (item.comment_id && !accepted.has(String(item.comment_id))) {
        retryableCommentIds.push(String(item.comment_id));
      }
    }
    const stats = await updateStats({
      totalScanned: comments.length,
      errorCount: comments.length,
      videoId,
      videoTitle,
      error: errorMessage
    });
    return {
      ok: false,
      error: errorMessage,
      acceptedCommentIds,
      retryableCommentIds,
      rejectedCommentIds,
      stats
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  if (message.type === "SAFESPACE_INGEST_BATCH") {
    ingestCommentsToBackend(
      message.comments || [],
      message.videoId || "",
      message.videoTitle || ""
    ).then(sendResponse);
    return true;
  }

  if (message.type === "SAFESPACE_RESET_STATS") {
    const empty = {
      totalScanned: 0,
      totalSent: 0,
      queuedCount: 0,
      duplicateCount: 0,
      errorCount: 0,
      lastVideoId: "",
      lastVideoTitle: "",
      lastScanAt: null,
      lastError: null
    };
    chrome.storage.local.set({ scanStats: empty }).then(() => {
      chrome.action.setBadgeText({ text: "" });
      sendResponse({ ok: true, stats: empty });
    });
    return true;
  }

  return false;
});

