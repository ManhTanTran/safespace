/**
 * SafeSpace Content Script for YouTube.
 * Does NOT alter or blur comments on the YouTube page.
 * Starts scanning when the user clicks "Bắt đầu quét" and stops immediately when the user clicks "Dừng quét".
 */

(() => {
  if (window.__safespaceCollectorLoaded) {
    return;
  }
  window.__safespaceCollectorLoaded = true;

  let isScanning = false;
  let mutationObserver = null;
  let debounceTimer = null;
  let retryTimer = null;
  let currentVideoId = null;
  const scannedCommentIds = new Set();
  const pendingCommentIds = new Set();
  const retryCommentIds = new Set();
  const RETRY_BATCH_SIZE = 16;

  function getVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === "/watch") {
        return url.searchParams.get("v") || "";
      }
      if (url.pathname.startsWith("/shorts/")) {
        return url.pathname.split("/shorts/")[1]?.split("/")[0] || "";
      }
    } catch {
      // Ignore malformed URL
    }
    return "";
  }

  function getVideoTitle(videoId) {
    const selectors = [
      "h1.ytd-watch-metadata yt-formatted-string",
      "ytd-watch-metadata h1",
      "#title h1 yt-formatted-string",
      "meta[name='title']"
    ];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el) continue;
      if (el.tagName === "META") {
        const content = el.getAttribute("content")?.trim();
        if (content) return content;
      } else {
        const text = el.textContent?.trim();
        if (text) return text;
      }
    }
    const pageTitle = document.title.replace(/\s*-\s*YouTube$/i, "").trim();
    return pageTitle || `YouTube Video (${videoId})`;
  }

  function simpleHash(input) {
    let h1 = 0xdeadbeef ^ input.length;
    let h2 = 0x41c6ce57 ^ input.length;
    for (let i = 0, ch; i < input.length; i++) {
      ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  function extractCommentFromElement(el, videoId, videoTitle) {
    const bodyEl =
      el.querySelector("#content-text") ||
      el.querySelector("yt-attributed-string#content-text") ||
      el.querySelector(".yt-core-attributed-string");

    const body = bodyEl ? (bodyEl.innerText || bodyEl.textContent || "").trim() : "";
    if (!body || body.length > 5000) {
      return null;
    }

    const authorEl =
      el.querySelector("#author-text") ||
      el.querySelector("#header-author h3 a") ||
      el.querySelector("a[href^='/@']");
    const rawAuthor = authorEl ? (authorEl.textContent || "").trim() : "YouTube User";
    const author = rawAuthor.replace(/^@/, "").trim() || "YouTube User";

    const timeLinkEl =
      el.querySelector("#published-time-text a") ||
      el.querySelector("a[href*='lc=']");
    const timeText = timeLinkEl ? (timeLinkEl.textContent || "").trim() : "Recently";

    let commentId = "";
    if (timeLinkEl && timeLinkEl.getAttribute("href")) {
      try {
        const parsed = new URL(timeLinkEl.getAttribute("href"), window.location.origin);
        commentId = parsed.searchParams.get("lc") || "";
      } catch {
        commentId = "";
      }
    }
    if (!commentId) {
      commentId = `${videoId}_${simpleHash(`${author}::${body}`)}`;
    }

    return {
      comment_id: commentId,
      idempotency_key: `yt:${commentId}`,
      video_id: videoId,
      source: videoTitle,
      author,
      time: timeText || "Recently",
      body
    };
  }

  function scanVisibleComments(onlyIds = null, maxNewComments = Number.POSITIVE_INFINITY) {
    const videoId = getVideoId();
    if (!videoId) {
      return {
        ok: false,
        error: "Hãy mở một trang video YouTube (youtube.com/watch?v=...) trước khi quét.",
        videoId: "",
        videoTitle: "",
        newComments: [],
        totalDomComments: 0,
        totalScannedInTab: 0
      };
    }

    if (currentVideoId !== videoId) {
      currentVideoId = videoId;
      scannedCommentIds.clear();
      pendingCommentIds.clear();
      retryCommentIds.clear();
    }

    const videoTitle = getVideoTitle(videoId);
    const commentNodes = document.querySelectorAll(
      "ytd-comment-thread-renderer, ytd-comment-view-model"
    );

    const newComments = [];
    const seenInPass = new Set();

    for (const node of commentNodes) {
      if (newComments.length >= maxNewComments) break;
      const data = extractCommentFromElement(node, videoId, videoTitle);
      if (!data) continue;
      if (onlyIds && !onlyIds.has(data.comment_id)) continue;
      if (seenInPass.has(data.comment_id)) continue;
      seenInPass.add(data.comment_id);

      if (!scannedCommentIds.has(data.comment_id) && !pendingCommentIds.has(data.comment_id)) {
        pendingCommentIds.add(data.comment_id);
        newComments.push(data);
      }
    }

    return {
      ok: true,
      videoId,
      videoTitle,
      newComments,
      totalDomComments: seenInPass.size,
      totalScannedInTab: scannedCommentIds.size
    };
  }

  function startScanningObserver() {
    isScanning = true;
    if (mutationObserver) return;
    const target = document.querySelector("ytd-comments#comments") || document.body;
    mutationObserver = new MutationObserver(() => {
      if (!isScanning) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!isScanning) return;
        const result = scanVisibleComments();
        if (result.ok && result.newComments.length > 0) {
          sendDiscoveredComments(result.newComments, result.videoId, result.videoTitle);
        }
      }, 600);
    });
    mutationObserver.observe(target, { childList: true, subtree: true });
  }

  function stopScanningObserver() {
    isScanning = false;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
  }

  function settleCommentIds(commentIds, acceptedIds, rejectedIds, retryableIds, retryAll = false) {
    const accepted = new Set((acceptedIds || []).map(String));
    const rejected = new Set((rejectedIds || []).map(String));
    const retryable = new Set((retryableIds || []).map(String));
    for (const id of commentIds || []) {
      const normalizedId = String(id);
      pendingCommentIds.delete(normalizedId);
      if (accepted.has(normalizedId) || rejected.has(normalizedId)) {
        scannedCommentIds.add(normalizedId);
        retryCommentIds.delete(normalizedId);
      } else if (retryable.has(normalizedId) || retryAll) {
        retryCommentIds.add(normalizedId);
      }
    }
  }

  function scheduleRetry(videoId, commentIds = []) {
    for (const id of commentIds) retryCommentIds.add(String(id));
    if (!isScanning || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!isScanning || getVideoId() !== videoId) return;
      const retryIds = Array.from(retryCommentIds).slice(0, RETRY_BATCH_SIZE);
      if (retryIds.length === 0) return;
      const result = scanVisibleComments(new Set(retryIds), RETRY_BATCH_SIZE);
      if (result.ok && result.newComments.length > 0) {
        for (const comment of result.newComments) retryCommentIds.delete(comment.comment_id);
        sendDiscoveredComments(result.newComments, result.videoId, result.videoTitle);
      } else {
        for (const id of retryIds) retryCommentIds.delete(id);
        if (retryCommentIds.size > 0) scheduleRetry(videoId);
      }
    }, 3000);
  }

  function sendDiscoveredComments(comments, videoId, videoTitle) {
    const commentIds = comments.map((comment) => comment.comment_id);
    chrome.runtime.sendMessage({
      type: "SAFESPACE_INGEST_BATCH",
      videoId,
      videoTitle,
      comments
    }).then((result) => {
      const acceptedIds = result?.acceptedCommentIds || [];
      const rejectedIds = result?.rejectedCommentIds || [];
      const retryableIds = [...(result?.retryableCommentIds || [])];
      if (!result?.ok) {
        const handled = new Set([...acceptedIds, ...rejectedIds, ...retryableIds].map(String));
        for (const id of commentIds) {
          if (!handled.has(String(id))) retryableIds.push(id);
        }
      }
      settleCommentIds(commentIds, acceptedIds, rejectedIds, retryableIds);
      if (retryCommentIds.size > 0) scheduleRetry(videoId);
    }).catch(() => {
      settleCommentIds(commentIds, [], [], commentIds);
      scheduleRetry(videoId);
    });
  }

  window.addEventListener("yt-navigate-finish", () => {
    const nextVideoId = getVideoId();
    if (nextVideoId !== currentVideoId) {
      currentVideoId = nextVideoId;
      scannedCommentIds.clear();
      pendingCommentIds.clear();
      retryCommentIds.clear();
      stopScanningObserver();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    if (message.type === "SAFESPACE_GET_PAGE_INFO") {
      const videoId = getVideoId();
      const commentNodes = document.querySelectorAll(
        "ytd-comment-thread-renderer, ytd-comment-view-model"
      );
      sendResponse({
        ok: Boolean(videoId),
        videoId,
        videoTitle: videoId ? getVideoTitle(videoId) : "",
        domCommentCount: commentNodes.length,
        scannedCount: scannedCommentIds.size,
        isScanning
      });
      return true;
    }

    if (message.type === "SAFESPACE_SCAN_NOW") {
      if (message.rescanAll === true) {
        scannedCommentIds.clear();
        pendingCommentIds.clear();
        retryCommentIds.clear();
      }

      startScanningObserver();
      const scanResult = scanVisibleComments();
      sendResponse({
        ...scanResult,
        isScanning
      });
      return true;
    }

    if (message.type === "SAFESPACE_SETTLE_COMMENTS") {
      settleCommentIds(
        message.commentIds || [],
        message.acceptedCommentIds || [],
        message.rejectedCommentIds || [],
        message.retryableCommentIds || [],
        message.retryAll === true
      );
      if (message.retryAll || (message.retryableCommentIds || []).length > 0) {
        const retryIds = message.retryableCommentIds || [];
        scheduleRetry(getVideoId(), retryIds.length ? retryIds : message.commentIds || []);
      }
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === "SAFESPACE_STOP_SCAN") {
      stopScanningObserver();
      const commentNodes = document.querySelectorAll(
        "ytd-comment-thread-renderer, ytd-comment-view-model"
      );
      sendResponse({
        ok: true,
        isScanning: false,
        totalDomComments: commentNodes.length,
        totalScannedInTab: scannedCommentIds.size
      });
      return true;
    }

    return false;
  });
})();
