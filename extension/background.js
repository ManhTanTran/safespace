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
  const current = stored.scanStats || {
    totalScanned: 0,
    totalSent: 0,
    publishedCount: 0,
    heldCount: 0,
    pendingCount: 0,
    duplicateCount: 0,
    lastVideoId: "",
    lastVideoTitle: "",
    lastScanAt: null,
    lastError: null
  };

  const updated = {
    totalScanned: current.totalScanned + (delta.totalScanned || 0),
    totalSent: current.totalSent + (delta.totalSent || 0),
    publishedCount: current.publishedCount + (delta.publishedCount || 0),
    heldCount: current.heldCount + (delta.heldCount || 0),
    pendingCount: current.pendingCount + (delta.pendingCount || 0),
    duplicateCount: current.duplicateCount + (delta.duplicateCount || 0),
    lastVideoId: delta.videoId || current.lastVideoId,
    lastVideoTitle: delta.videoTitle || current.lastVideoTitle,
    lastScanAt: new Date().toISOString(),
    lastError: delta.error !== undefined ? delta.error : null
  };

  await chrome.storage.local.set({ scanStats: updated });
  if (updated.heldCount > 0) {
    chrome.action.setBadgeText({ text: String(updated.heldCount) });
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
      published: 0,
      held: 0,
      pending: 0,
      duplicates: 0,
      stats: stored.scanStats || null
    };
  }

  const backendUrl = await getBackendUrl();
  let published = 0;
  let held = 0;
  let pending = 0;
  let duplicates = 0;
  let sent = 0;

  try {
    for (let i = 0; i < comments.length; i += MAX_BATCH_SIZE) {
      const chunk = comments.slice(i, i + MAX_BATCH_SIZE);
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
      sent += result.processed || chunk.length;
      published += result.published || 0;
      held += result.held || 0;
      pending += result.pending || 0;
      duplicates += result.duplicates || 0;
    }

    const stats = await updateStats({
      totalScanned: comments.length,
      totalSent: sent,
      publishedCount: published,
      heldCount: held,
      pendingCount: pending,
      duplicateCount: duplicates,
      videoId,
      videoTitle,
      error: null
    });

    return {
      ok: true,
      sent,
      published,
      held,
      pending,
      duplicates,
      stats
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const stats = await updateStats({
      totalScanned: comments.length,
      videoId,
      videoTitle,
      error: errorMessage
    });
    return {
      ok: false,
      error: errorMessage,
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
      publishedCount: 0,
      heldCount: 0,
      pendingCount: 0,
      duplicateCount: 0,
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

