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
  let currentVideoId = null;
  const scannedCommentIds = new Set();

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

  function scanVisibleComments() {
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
    }

    const videoTitle = getVideoTitle(videoId);
    const commentNodes = document.querySelectorAll(
      "ytd-comment-thread-renderer, ytd-comment-view-model"
    );

    const newComments = [];
    const seenInPass = new Set();

    commentNodes.forEach((node) => {
      const data = extractCommentFromElement(node, videoId, videoTitle);
      if (!data) return;
      if (seenInPass.has(data.comment_id)) return;
      seenInPass.add(data.comment_id);

      if (!scannedCommentIds.has(data.comment_id)) {
        scannedCommentIds.add(data.comment_id);
        newComments.push(data);
      }
    });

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
          chrome.runtime.sendMessage({
            type: "SAFESPACE_INGEST_BATCH",
            videoId: result.videoId,
            videoTitle: result.videoTitle,
            comments: result.newComments
          });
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
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
  }

  window.addEventListener("yt-navigate-finish", () => {
    const nextVideoId = getVideoId();
    if (nextVideoId !== currentVideoId) {
      currentVideoId = nextVideoId;
      scannedCommentIds.clear();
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
      }

      startScanningObserver();
      const scanResult = scanVisibleComments();
      sendResponse({
        ...scanResult,
        isScanning
      });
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
