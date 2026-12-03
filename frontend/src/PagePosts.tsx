import { useEffect, useState, type FormEvent } from 'react';
import { FileText, MessageCircle, RefreshCw, Send } from 'lucide-react';
import { apiFetch } from './AuthWorkspace';

export type PagePost = {
  post_id: string;
  page_id?: string;
  author_id?: string;
  author_name: string;
  title?: string;
  body: string;
  created_at: string;
  comment_count?: number;
};

export function postDisplayTitle(post: { title?: string | null; body?: string | null }): string {
  const cleanTitle = (post.title ?? '').trim();
  if (cleanTitle) return cleanTitle;
  const firstLine = (post.body ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return 'Bài viết chưa có tiêu đề';
  return firstLine.length > 90 ? `${firstLine.slice(0, 89)}…` : firstLine;
}

export function postPreviewText(body: string, maxLength = 220): string {
  const normalized = (body ?? '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

type PagePostsProps = {
  pageId: string;
  canPublish?: boolean;
  id?: string;
  pageName?: string;
  roleLabel?: string;
};

export function PagePosts({
  pageId,
  canPublish = false,
  id,
  pageName,
  roleLabel = 'Quản lý Page',
}: PagePostsProps) {
  const [posts, setPosts] = useState<PagePost[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { title: string; body: string }>>({});
  const { title = '', body = '' } = drafts[pageId] ?? {};
  function editDraft(field: 'title' | 'body', value: string) {
    setDrafts((current) => {
      const draft = current[pageId] ?? { title: '', body: '' };
      return { ...current, [pageId]: { ...draft, [field]: value } };
    });
  }
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ pageId: string; text: string; kind: 'success' | 'error' }>();
  const [loadError, setLoadError] = useState('');
  const loadedFeedback = feedback?.pageId === pageId ? feedback : undefined;
  const message = loadedFeedback?.kind === 'success' ? loadedFeedback.text : '';
  const error = loadError || (loadedFeedback?.kind === 'error' ? loadedFeedback.text : '');
  const [sending, setSending] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    apiFetch(`/api/pages/${encodeURIComponent(pageId)}/posts`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Chưa tải được bài viết.');
        if (active) {
          setPosts(Array.isArray(payload.items) ? payload.items : []);
        }
      })
      .catch((caught) => {
        if (active) {
          setPosts([]);
          setLoadError(caught instanceof Error ? caught.message : 'Chưa tải được bài viết. Hãy kiểm tra backend.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [pageId, reloadTick]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody || sending) return;
    setSending(true);
    setFeedback(undefined);
    try {
      const response = await apiFetch(`/api/pages/${encodeURIComponent(pageId)}/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: cleanTitle, body: cleanBody }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Chưa đăng được bài viết.');
      setDrafts((current) => {
        if (current[pageId]?.title !== title || current[pageId]?.body !== body) return current;
        const next = { ...current };
        delete next[pageId];
        return next;
      });
      setFeedback({ pageId, kind: 'success', text: 'Đã đăng bài viết mới. Author đã tham gia Page có thể chọn bài viết này để bình luận.' });
      setReloadTick((value) => value + 1);
    } catch (caught) {
      setFeedback({ pageId, kind: 'error', text: caught instanceof Error ? caught.message : 'Chưa đăng được bài viết.' });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="author-comments page-posts" id={id} aria-label={`Bài viết của ${pageName || 'Page Website'}`}>
      <div className="author-section-title">
        <div>
          <h2>Bài viết trên {pageName || 'Page Website'}</h2>
          <p>Admin và Moderator đăng bài tại đây; Author sẽ chọn bài viết để tham gia bình luận.</p>
        </div>
        <button
          type="button"
          className="author-refresh"
          onClick={() => setReloadTick((value) => value + 1)}
          disabled={loading}
        >
          <RefreshCw size={14} aria-hidden="true" /> Làm mới
        </button>
      </div>

      {canPublish && (
        <form className="page-post-form" onSubmit={(event) => void publish(event)}>
          <div className="page-post-field">
            <label htmlFor={`page-post-title-${pageId}`}>Tiêu đề bài viết</label>
            <input
              id={`page-post-title-${pageId}`}
              type="text"
              value={title}
              onChange={(event) => editDraft('title', event.target.value)}
              maxLength={200}
              required
              placeholder="Ví dụ: Chủ đề thảo luận tuần này về an toàn số…"
            />
          </div>
          <div className="page-post-field">
            <label htmlFor={`page-post-body-${pageId}`}>Nội dung bài viết</label>
            <textarea
              id={`page-post-body-${pageId}`}
              value={body}
              onChange={(event) => editDraft('body', event.target.value)}
              maxLength={5000}
              rows={4}
              required
              placeholder="Viết nội dung bài viết cho cộng đồng thảo luận…"
            />
          </div>
          <div className="page-post-form-footer">
            <span>{body.length}/5000 ký tự · Đăng với tư cách {roleLabel}</span>
            <button type="submit" disabled={sending || !title.trim() || !body.trim()}>
              <Send size={14} aria-hidden="true" /> {sending ? 'Đang đăng…' : 'Đăng bài viết'}
            </button>
          </div>
        </form>
      )}

      {message && <p className="page-post-feedback is-success" role="status">{message}</p>}
      {error && <p className="page-post-feedback is-error" role="alert">{error}</p>}

      {loading ? (
        <p className="page-post-message" role="status">Đang tải danh sách bài viết…</p>
      ) : posts.length === 0 ? (
        <div className="page-post-empty">
          <FileText size={20} aria-hidden="true" />
          <strong>Page Website này chưa có bài viết nào</strong>
          <span>Hãy đăng bài viết đầu tiên để Author có thể chọn bài viết và gửi bình luận.</span>
        </div>
      ) : (
        <div className="author-comment-list page-post-list">
          {posts.map((post) => (
            <article className="author-comment-card page-post-card" key={post.post_id}>
              <div className="author-comment-meta">
                <strong>{post.author_name} · Quản lý Page</strong>
                <div className="page-post-meta-right">
                  <span className="page-post-comment-count">
                    <MessageCircle size={13} aria-hidden="true" /> {post.comment_count ?? 0} bình luận
                  </span>
                  <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString('vi-VN')}</time>
                </div>
              </div>
              <h3 className="page-post-title">{postDisplayTitle(post)}</h3>
              <p className="author-comment-body page-post-body">{post.body}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
