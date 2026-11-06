const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const ALTERNATE_BACKEND_URL = "http://127.0.0.1:8001";
const DASHBOARD_URL = "http://127.0.0.1:5173";

const backendPill = document.getElementById("backend-pill");
const scanStateBadge = document.getElementById("scan-state-badge");
const videoTitleEl = document.getElementById("video-title");
const videoIdEl = document.getElementById("video-id");
const domCountEl = document.getElementById("dom-count");
const scanBtn = document.getElementById("scan-btn");
const stopBtn = document.getElementById("stop-btn");
const rescanBtn = document.getElementById("rescan-btn");
const statusBanner = document.getElementById("status-banner");
const statSent = document.getElementById("stat-sent");
const statPublished = document.getElementById("stat-published");
const statHeld = document.getElementById("stat-held");
const statPending = document.getElementById("stat-pending");
const backendUrlInput = document.getElementById("backend-url");
const saveUrlBtn = document.getElementById("save-url-btn");
const resetStatsBtn = document.getElementById("reset-stats-btn");
const openDashboardBtn = document.getElementById("open-dashboard-btn");

let activeTabId = null;

function showBanner(message, tone = "info") {
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${tone}`;
}

function updateScanStateUI(isScanning) {
  if (isScanning) {
    scanStateBadge.textContent = "● Đang bật quét";
    scanStateBadge.className = "scan-badge active";
    scanBtn.textContent = "Quét tiếp ngay";
    stopBtn.disabled = false;
  } else {
    scanStateBadge.textContent = "Đã tắt quét";
    scanStateBadge.className = "scan-badge stopped";
    scanBtn.textContent = "Bật quét bình luận";
    stopBtn.disabled = true;
  }
}

function renderStats(stats) {
  if (!stats) return;
  statSent.textContent = String(stats.totalSent || 0);
  statPublished.textContent = String(stats.queuedCount || 0);
  statHeld.textContent = String(stats.duplicateCount || 0);
  statPending.textContent = String(stats.errorCount || 0);
}

async function checkBackendHealth() {
  const baseUrl = (backendUrlInput.value || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
  try {
    const res = await fetch(`${baseUrl}/health`, { method: "GET" });
    if (res.ok) {
      const payload = await res.json().catch(() => null);
      if (payload?.service === "safespace-backend") {
        backendPill.textContent = "SafeSpace Online";
        backendPill.className = "status-pill online";
        backendPill.title = "Đã kết nối đúng SafeSpace Backend.";
        return true;
      }
      backendPill.textContent = "Sai Backend";
      backendPill.className = "status-pill offline";
      backendPill.title = "URL này trả lời nhưng không phải SafeSpace Backend.";
      return false;
    }
  } catch {
    // Offline
  }
  backendPill.textContent = "API Offline";
  backendPill.className = "status-pill offline";
  backendPill.title = "Không kết nối được SafeSpace Backend tại URL này.";
  return false;
}

async function ensureContentScriptAndQuery(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "SAFESPACE_GET_PAGE_INFO" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return await chrome.tabs.sendMessage(tabId, { type: "SAFESPACE_GET_PAGE_INFO" });
  }
}

async function settleScannedComments(comments, ingestResult = {}) {
  if (!activeTabId) return;
  try {
    await chrome.tabs.sendMessage(activeTabId, {
      type: "SAFESPACE_SETTLE_COMMENTS",
      commentIds: comments.map((comment) => comment.comment_id),
      acceptedCommentIds: ingestResult.acceptedCommentIds || [],
      rejectedCommentIds: ingestResult.rejectedCommentIds || [],
      retryableCommentIds: ingestResult.retryableCommentIds || [],
      retryAll: ingestResult.retryAll === true || ingestResult.ok === false
    });
  } catch {
    // The tab may have navigated while this batch was being sent.
  }
}

async function initPopup() {
  const stored = await chrome.storage.local.get(["backendUrl", "scanStats"]);
  backendUrlInput.value = stored.backendUrl || DEFAULT_BACKEND_URL;
  renderStats(stored.scanStats);
  let backendOnline = await checkBackendHealth();
  if (!backendOnline && backendUrlInput.value === DEFAULT_BACKEND_URL) {
    backendUrlInput.value = ALTERNATE_BACKEND_URL;
    backendOnline = await checkBackendHealth();
    if (backendOnline) {
      await chrome.storage.local.set({ backendUrl: ALTERNATE_BACKEND_URL });
      showBanner("Cổng 8000 đang chạy dịch vụ khác. Đã chuyển SafeSpace sang cổng 8001.", "info");
    }
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url || !tab.url.includes("youtube.com/")) {
    videoTitleEl.textContent = "Hãy mở một video trên YouTube để bắt đầu quét.";
    videoIdEl.textContent = "ID: —";
    domCountEl.textContent = "Không phải tab YouTube";
    scanBtn.disabled = true;
    stopBtn.disabled = true;
    rescanBtn.disabled = true;
    return;
  }

  activeTabId = tab.id;
  try {
    const info = await ensureContentScriptAndQuery(activeTabId);
    if (info && info.ok) {
      videoTitleEl.textContent = info.videoTitle || "YouTube Video";
      videoIdEl.textContent = `ID: ${info.videoId}`;
      domCountEl.textContent = `Trên trang: ${info.domCommentCount} cmt`;
      scanBtn.disabled = false;
      rescanBtn.disabled = false;
      updateScanStateUI(Boolean(info.isScanning));
    } else {
      videoTitleEl.textContent = "Hãy bấm vào một video cụ thể (youtube.com/watch?v=...).";
      scanBtn.disabled = true;
      stopBtn.disabled = true;
      rescanBtn.disabled = true;
    }
  } catch {
    videoTitleEl.textContent = "Không thể kết nối với tab YouTube. Hãy tải lại trang (F5).";
    scanBtn.disabled = true;
    stopBtn.disabled = true;
    rescanBtn.disabled = true;
  }
}

async function runScan(rescanAll = false) {
  if (!activeTabId) return;
  scanBtn.disabled = true;
  scanBtn.textContent = "Đang quét...";

  try {
    const scanResponse = await chrome.tabs.sendMessage(activeTabId, {
      type: "SAFESPACE_SCAN_NOW",
      rescanAll
    });

    if (!scanResponse || !scanResponse.ok) {
      showBanner(scanResponse?.error || "Không tìm thấy video YouTube hợp lệ.", "error");
      updateScanStateUI(false);
      return;
    }

    updateScanStateUI(true);
    domCountEl.textContent = `Trên trang: ${scanResponse.totalDomComments} cmt`;
    const comments = scanResponse.newComments || [];

    if (comments.length === 0) {
      showBanner(
        scanResponse.totalDomComments === 0
          ? "Đã bật chế độ quét! Hãy cuộn chuột xuống phần bình luận của YouTube để tải bình luận."
          : `Đang bật quét (đã thu thập ${scanResponse.totalScannedInTab} cmt). Cuộn trang để quét thêm hoặc bấm "Tắt / Dừng quét".`,
        "info"
      );
      return;
    }

    showBanner(`Đã thu thập ${comments.length} bình luận, đang gửi về SafeSpace...`, "info");

    let ingestResult;
    try {
      ingestResult = await chrome.runtime.sendMessage({
        type: "SAFESPACE_INGEST_BATCH",
        videoId: scanResponse.videoId,
        videoTitle: scanResponse.videoTitle,
        comments
      });
    } catch (error) {
      await settleScannedComments(comments, { retryAll: true });
      throw error;
    }
    await settleScannedComments(comments, ingestResult || {});

    if (ingestResult && ingestResult.ok) {
      renderStats(ingestResult.stats);
      const detail = [
        ingestResult.queued ? `${ingestResult.queued} đang chờ model` : "",
        ingestResult.duplicates ? `${ingestResult.duplicates} bình luận trùng` : "",
        ingestResult.errors ? `${ingestResult.errors} lỗi cần gửi lại` : ""
      ].filter(Boolean).join(", ");
      showBanner(
        `Backend đã nhận ${ingestResult.sent} bình luận.${detail ? ` ${detail}.` : ""}`,
        ingestResult.errors ? "error" : "success"
      );
    } else {
      showBanner(
        `Lỗi gửi về Backend: ${ingestResult?.error || "Hãy kiểm tra Backend server (port 8000)"}`,
        "error"
      );
    }
  } catch (err) {
    showBanner(`Lỗi khi quét: ${err instanceof Error ? err.message : String(err)}`, "error");
  } finally {
    scanBtn.disabled = false;
  }
}

async function stopScan() {
  if (!activeTabId) return;
  stopBtn.disabled = true;
  try {
    const res = await chrome.tabs.sendMessage(activeTabId, {
      type: "SAFESPACE_STOP_SCAN"
    });
    updateScanStateUI(false);
    if (res && typeof res.totalDomComments === "number") {
      domCountEl.textContent = `Trên trang: ${res.totalDomComments} cmt`;
    }
    showBanner(
      `Đã dừng quét bình luận (Tổng đã quét trong tab này: ${res?.totalScannedInTab || 0} cmt).`,
      "info"
    );
  } catch (err) {
    showBanner(`Không thể dừng quét: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

scanBtn.addEventListener("click", () => runScan(false));
stopBtn.addEventListener("click", () => stopScan());
rescanBtn.addEventListener("click", () => runScan(true));

saveUrlBtn.addEventListener("click", async () => {
  const url = (backendUrlInput.value || DEFAULT_BACKEND_URL).trim().replace(/\/+$/, "");
  backendUrlInput.value = url;
  await chrome.storage.local.set({ backendUrl: url });
  const ok = await checkBackendHealth();
  showBanner(ok ? "Đã lưu và kết nối Backend thành công!" : "Đã lưu URL, nhưng Backend hiện chưa bật.", ok ? "success" : "error");
});

resetStatsBtn.addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "SAFESPACE_RESET_STATS" });
  if (res && res.ok) {
    renderStats(res.stats);
    showBanner("Đã đặt lại bộ đếm thống kê.", "info");
  }
});

openDashboardBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: DASHBOARD_URL });
});

initPopup();
