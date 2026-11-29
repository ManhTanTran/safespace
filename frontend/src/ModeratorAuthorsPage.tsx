import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Ban, Check, Clock3, EyeOff, MessageCircle, RefreshCw, Search, ShieldCheck, UserRound, Users } from 'lucide-react';
import { apiFetch, BACKEND_URL, userInitials } from './AuthWorkspace';

type ModeratedAuthor = {
  user_id: string;
  display_name: string;
  comment_count: number;
  hidden_comment_count: number;
  last_comment_at: string | null;
  ban_reason: string | null;
  banned_at: string | null;
};

type HiddenComment = {
  comment_id: string;
  body: string;
  created_at: string;
  published_time: string;
  moderation_reason: string | null;
  decision_explanation: string | null;
};

type AuthorFilter = 'all' | 'attention' | 'blocked';

const ATTENTION_HIDDEN_THRESHOLD = 3;

function formatDate(value: string | null | undefined): string {
  if (!value) return 'Chưa có hoạt động';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString('vi-VN');
}

function isAuthorAttentionNeeded(author: ModeratedAuthor): boolean {
  return !author.banned_at && author.hidden_comment_count > ATTENTION_HIDDEN_THRESHOLD;
}

export function ModeratorAuthorsPage({
  pageId,
  pageName,
  currentUserId,
  onLogout,
  onNotice,
}: {
  pageId: string;
  pageName: string;
  currentUserId: string;
  onLogout: () => void;
  onNotice: (notice: string) => void;
}) {
  const [authors, setAuthors] = useState<ModeratedAuthor[]>([]);
  const [selectedAuthorId, setSelectedAuthorId] = useState('');
  const [filter, setFilter] = useState<AuthorFilter>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [history, setHistory] = useState<HiddenComment[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [banFormOpen, setBanFormOpen] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [banReasonError, setBanReasonError] = useState('');
  const [blocking, setBlocking] = useState(false);

  const refreshAuthors = useCallback(async () => {
    if (!pageId) {
      setAuthors([]);
      setSelectedAuthorId('');
      setLoading(false);
      return;
    }

    setRefreshing(true);
    try {
      const response = await apiFetch(`${BACKEND_URL}/api/moderation/authors?page_id=${encodeURIComponent(pageId)}`);
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        onLogout();
        return;
      }
      if (!response.ok) {
        setLoadError(payload.message || 'Chưa tải được danh sách Author.');
        return;
      }
      const items: ModeratedAuthor[] = Array.isArray(payload.items) ? payload.items : [];
      setAuthors(items);
      setSelectedAuthorId((current) => items.some((item) => item.user_id === current) ? current : items[0]?.user_id ?? '');
      setLoadError('');
    } catch {
      setLoadError('Không kết nối được backend để tải danh sách Author.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onLogout, pageId]);

  useEffect(() => {
    setAuthors([]);
    setSelectedAuthorId('');
    setLoading(Boolean(pageId));
    setLoadError('');
    setFilter('all');
    setQuery('');
    void refreshAuthors();
    const timer = window.setInterval(() => void refreshAuthors(), 12000);
    return () => window.clearInterval(timer);
  }, [pageId, refreshAuthors]);

  const filteredAuthors = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('vi-VN');
    return authors
      .filter((author) => {
        if (filter === 'blocked' ? !author.banned_at : Boolean(author.banned_at)) return false;
        if (filter === 'attention' && !isAuthorAttentionNeeded(author)) return false;
        return !term || author.display_name.toLocaleLowerCase('vi-VN').includes(term);
      })
      .sort((a, b) => b.hidden_comment_count - a.hidden_comment_count
        || b.comment_count - a.comment_count
        || (b.last_comment_at ?? '').localeCompare(a.last_comment_at ?? ''));
  }, [authors, filter, query]);

  const selectedAuthor = filteredAuthors.find((author) => author.user_id === selectedAuthorId) ?? filteredAuthors[0] ?? null;

  useEffect(() => {
    setBanFormOpen(false);
    setBanReason('');
    setBanReasonError('');
  }, [selectedAuthor?.user_id, pageId]);

  useEffect(() => {
    if (!pageId || !selectedAuthor) {
      setHistory([]);
      setHistoryError('');
      setHistoryLoading(false);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    setHistoryError('');
    void apiFetch(`${BACKEND_URL}/api/moderation/authors/${encodeURIComponent(selectedAuthor.user_id)}/hidden-comments?page_id=${encodeURIComponent(pageId)}`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (response.status === 401) {
          onLogout();
          return;
        }
        if (!response.ok) throw new Error(payload.message || 'Chưa tải được lịch sử bình luận đã ẩn.');
        if (active) setHistory(Array.isArray(payload.items) ? payload.items : []);
      })
      .catch((error: unknown) => {
        if (active) setHistoryError(error instanceof Error ? error.message : 'Chưa tải được lịch sử bình luận đã ẩn.');
      })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [onLogout, pageId, selectedAuthor?.user_id, historyRefresh]);

  const attentionCount = authors.filter(isAuthorAttentionNeeded).length;
  const blockedCount = authors.filter((author) => Boolean(author.banned_at)).length;
  const activeAuthorCount = authors.length - blockedCount;

  async function submitBan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAuthor || !pageId || blocking) return;
    const reason = banReason.trim();
    if (!reason) {
      setBanReasonError('Vui lòng nhập lý do trước khi chặn Author khỏi Page.');
      document.getElementById('author-ban-reason')?.focus({ preventScroll: true });
      return;
    }
    setBanReasonError('');
    if (!window.confirm(`Chặn ${selectedAuthor.display_name} khỏi ${pageName || 'Page này'} và ẩn ${selectedAuthor.comment_count} bình luận hiện có?`)) return;
    setBlocking(true);
    try {
      const response = await apiFetch(`${BACKEND_URL}/api/moderation/pages/${encodeURIComponent(pageId)}/authors/${encodeURIComponent(selectedAuthor.user_id)}/ban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        onLogout();
        return;
      }
      if (!response.ok) {
        setBanReasonError(payload.message || 'Chưa thể chặn Author khỏi Page.');
        return;
      }
      setBanFormOpen(false);
      setBanReason('');
      onNotice(`Đã chặn ${selectedAuthor.display_name} khỏi Page và ẩn ${Number(payload.hidden_count ?? 0)} bình luận.`);
      setHistoryRefresh((value) => value + 1);
      await refreshAuthors();
    } catch {
      setBanReasonError('Không kết nối được backend. Thao tác chặn chưa được xác nhận.');
    } finally {
      setBlocking(false);
    }
  }

  return (
    <>
      <div className="page-heading moderator-author-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> HỒ SƠ NGƯỜI GỬI</div>
          <h1>Kiểm duyệt Author</h1>
          <p>Xem lịch sử bình luận đã ẩn trên từng Page và chặn Author khi cần.</p>
        </div>
        <button className="button-secondary" type="button" onClick={() => void refreshAuthors()} disabled={refreshing}>
          <RefreshCw size={14} className={refreshing ? 'author-refresh-spinning' : ''} /> Làm mới danh sách
        </button>
      </div>

      {!pageId ? (
        <div className="empty-state author-directory-page-empty"><Users size={20} /><strong>Chưa được phân công vào Page</strong><span>Hãy nhờ Community Admin cấp quyền Moderator cho ít nhất một Page.</span></div>
      ) : (
        <div className="author-moderation-layout">
          <section className="author-directory-panel panel" aria-labelledby="author-directory-title">
            <div className="panel-heading author-directory-heading">
              <div><div className="panel-title-row"><h2 id="author-directory-title">Author trên Page</h2><span className="count-bubble">{authors.length}</span></div><p>Danh sách Author trên {pageName || 'Page đang chọn'} · Trên 3 bình luận bị ẩn sẽ được đánh dấu Cần chú ý.</p></div>
            </div>
            <div className="author-directory-controls">
              <label className="search-box"><Search size={15} /><input aria-label="Tìm Author" placeholder="Tìm theo tên Author…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
              <div className="author-directory-filters" role="group" aria-label="Lọc Author">
                <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>Đang hoạt động <span>{activeAuthorCount}</span></button>
                <button type="button" aria-pressed={filter === 'attention'} className={filter === 'attention' ? 'selected' : ''} onClick={() => setFilter('attention')}>Cần chú ý <span>{attentionCount}</span></button>
                <button type="button" aria-pressed={filter === 'blocked'} className={filter === 'blocked' ? 'selected' : ''} onClick={() => setFilter('blocked')}>Đã chặn <span>{blockedCount}</span></button>
              </div>
            </div>
            {loadError && <div className="author-directory-message is-error" role="alert">{loadError}</div>}
            <div className="author-directory-list" aria-live="polite">
              {loading ? <div className="author-directory-empty" role="status">Đang tải Author…</div>
                : filteredAuthors.length === 0 ? <div className="author-directory-empty">
                  <UserRound size={21} />
                  <strong>{authors.length === 0 ? 'Page chưa có Author nào' : filter === 'all' && activeAuthorCount === 0 ? 'Không có Author đang hoạt động' : 'Không có Author phù hợp'}</strong>
                  <span>{authors.length === 0 ? 'Author sẽ xuất hiện tại đây sau khi gửi bình luận trên Page.' : filter === 'all' && activeAuthorCount === 0 ? 'Các Author đã chặn được chuyển sang mục Đã chặn.' : 'Thử đổi bộ lọc hoặc từ khóa tìm kiếm.'}</span>
                </div>
                  : filteredAuthors.map((author) => {
                    const needsAttention = isAuthorAttentionNeeded(author);
                    const isBlocked = Boolean(author.banned_at);
                    return <button type="button" key={author.user_id} className={`author-directory-row ${selectedAuthor?.user_id === author.user_id ? 'is-selected' : ''}`} aria-pressed={selectedAuthor?.user_id === author.user_id} onClick={() => setSelectedAuthorId(author.user_id)}>
                      <span className="author-directory-avatar">{userInitials(author.display_name)}</span>
                      <span className="author-directory-main">
                        <span className="author-directory-name">{author.display_name}{author.user_id === currentUserId && <small>Bạn</small>}</span>
                        <span className="author-directory-meta"><span>{author.comment_count} bình luận</span><i aria-hidden="true" /> <span>Ẩn {author.hidden_comment_count}</span></span>
                      </span>
                      <span className={`author-directory-status ${isBlocked ? 'is-blocked' : needsAttention ? 'is-attention' : ''}`}>
                        {isBlocked ? <><Ban size={12} /> Đã chặn</> : needsAttention ? <><AlertTriangle size={12} /> Cần chú ý</> : 'Ổn định'}
                      </span>
                    </button>;
                  })}
            </div>
            <footer className="author-directory-footer"><span>{filteredAuthors.length} / {authors.length} Author</span><span>Số liệu tính riêng cho Page này</span></footer>
          </section>

          <section className="author-profile-panel panel" aria-labelledby="author-profile-title">
            {!selectedAuthor ? <div className="author-profile-empty"><UserRound size={23} /><strong>Chọn một Author</strong><span>Hồ sơ, lịch sử ẩn và thao tác theo Page sẽ hiện ở đây.</span></div> : <>
              <header className="author-profile-header">
                <div className="author-profile-avatar">{userInitials(selectedAuthor.display_name)}</div>
                <div className="author-profile-title-copy"><h2 id="author-profile-title">{selectedAuthor.display_name}</h2><span>Author trên {pageName || 'Page đang chọn'}</span></div>
                {selectedAuthor.banned_at ? <span className="author-profile-badge is-blocked"><Ban size={13} /> Đã chặn</span>
                  : isAuthorAttentionNeeded(selectedAuthor) ? <span className="author-profile-badge is-attention"><AlertTriangle size={13} /> Cần chú ý</span>
                    : <span className="author-profile-badge"><ShieldCheck size={13} /> Đang hoạt động</span>}
              </header>

              <div className="author-profile-stats" aria-label="Thống kê Author trên Page">
                <div><span><MessageCircle size={14} /> Bình luận</span><strong>{selectedAuthor.comment_count}</strong></div>
                <div className={selectedAuthor.hidden_comment_count > ATTENTION_HIDDEN_THRESHOLD ? 'has-attention' : ''}><span><EyeOff size={14} /> Đã ẩn</span><strong>{selectedAuthor.hidden_comment_count}</strong></div>
                <div><span><Clock3 size={14} /> Hoạt động gần nhất</span><strong className="author-last-active">{formatDate(selectedAuthor.last_comment_at)}</strong></div>
              </div>

              {selectedAuthor.banned_at && <div className="author-ban-record"><Ban size={15} /><div><strong>Author đã bị chặn khỏi Page này</strong><span>{selectedAuthor.ban_reason || 'Không có lý do được lưu'} · {formatDate(selectedAuthor.banned_at)}</span></div></div>}

              <section className="author-hidden-history" aria-labelledby="author-hidden-history-title">
                <div className="author-hidden-history-heading"><div><h3 id="author-hidden-history-title">Bình luận đã ẩn</h3><p>Gần đây nhất · tối đa 8 bình luận</p></div><span>{selectedAuthor.hidden_comment_count}</span></div>
                {historyLoading ? <div className="author-history-empty" role="status">Đang tải lịch sử…</div>
                  : historyError ? <div className="author-history-empty is-error" role="alert">{historyError}</div>
                    : history.length === 0 ? <div className="author-history-empty"><Check size={15} />Chưa có bình luận nào bị ẩn trên Page này.</div>
                      : <div className="author-hidden-history-list">{history.map((item) => <article className="author-hidden-comment" key={item.comment_id}>
                        <div><span className="author-hidden-comment-mark"><EyeOff size={12} /> Đã ẩn</span><time dateTime={item.created_at}>{formatDate(item.created_at || item.published_time)}</time></div>
                        <p>{item.body}</p>
                        {(item.moderation_reason || item.decision_explanation) && <small><strong>Lý do:</strong> {item.moderation_reason || item.decision_explanation}</small>}
                      </article>)}</div>}
              </section>

              {!selectedAuthor.banned_at && selectedAuthor.user_id !== currentUserId && <div className="author-block-section">
                {!banFormOpen ? <button type="button" className="button-danger author-open-ban" onClick={() => setBanFormOpen(true)}><Ban size={14} /> Chặn Author khỏi Page</button>
                  : <form className="author-block-form" onSubmit={(event) => void submitBan(event)}>
                    <label htmlFor="author-ban-reason">Lý do chặn Author <span>Bắt buộc</span></label>
                    <textarea id="author-ban-reason" value={banReason} onChange={(event) => { setBanReason(event.target.value); if (event.target.value.trim()) setBanReasonError(''); }} rows={3} maxLength={2000} required aria-required="true" aria-invalid={Boolean(banReasonError)} aria-describedby={banReasonError ? 'author-ban-hint author-ban-error' : 'author-ban-hint'} placeholder="Nêu lý do chặn khỏi Page…" />
                    <small id="author-ban-hint">Thao tác này sẽ chặn Author và ẩn toàn bộ {selectedAuthor.comment_count} bình luận hiện có trên Page.</small>
                    {banReasonError && <p className="author-ban-error" id="author-ban-error" role="alert"><AlertTriangle size={13} />{banReasonError}</p>}
                    <div className="author-block-actions"><button type="button" className="button-secondary" disabled={blocking} onClick={() => { setBanFormOpen(false); setBanReason(''); setBanReasonError(''); }}>Hủy</button><button type="submit" className="button-danger" disabled={blocking} aria-busy={blocking}>{blocking ? 'Đang chặn…' : 'Xác nhận chặn'}</button></div>
                  </form>}
              </div>}
              {selectedAuthor.user_id === currentUserId && <p className="author-self-note">Bạn không thể chặn tài khoản của mình khỏi Page.</p>}
            </>}
          </section>
        </div>
      )}
    </>
  );
}
