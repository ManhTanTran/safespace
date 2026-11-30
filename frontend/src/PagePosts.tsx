import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './AuthWorkspace';

type PagePost = { post_id: string; author_name: string; body: string; created_at: string };

type PagePostsProps = {
  pageId: string;
  canPublish?: boolean;
  id?: string;
  variant?: 'full' | 'discussion-context';
  pageName?: string;
};

export function PagePosts({ pageId, canPublish = false, id, variant = 'full', pageName }: PagePostsProps) {
  const [posts, setPosts] = useState<PagePost[]>([]);
  const [body, setBody] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    setPosts([]);
    setMessage('Đang tải bài viết…');
    apiFetch(`/api/pages/${encodeURIComponent(pageId)}/posts`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (active) { setPosts(Array.isArray(payload.items) ? payload.items : []); setMessage(''); }
      }).catch(() => { if (active) setMessage('Chưa tải được bài viết. Hãy kiểm tra backend.'); });
    return () => { active = false; };
  }, [pageId]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      const response = await apiFetch(`/api/pages/${encodeURIComponent(pageId)}/posts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || 'Chưa đăng được bài viết.');
      setPosts((current) => [payload.post, ...current]);
      setBody(''); setMessage('Đã đăng bài viết.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Chưa đăng được bài viết.'); }
    finally { setSending(false); }
  }

  if (variant === 'discussion-context') {
    const latestPost = posts[0];
    return <section className="author-post-context" aria-label="Bài viết mới nhất của Page">
      <div className="author-post-context-heading">
        <div><span>BÀI VIẾT MỚI NHẤT</span><h3>Nội dung bài viết</h3><p>Ngữ cảnh từ bài đăng gần nhất trên {pageName || 'Page'}.</p></div>
      </div>
      {message && <p className="author-post-context-message" role="status">{message}</p>}
      {!message && !latestPost && <p className="author-post-context-message">Page chưa có bài viết để hiển thị.</p>}
      {!message && latestPost && <article className="author-post-context-card">
        <div className="author-comment-meta"><strong>{latestPost.author_name} · Quản lý Page</strong><time dateTime={latestPost.created_at}>{new Date(latestPost.created_at).toLocaleString('vi-VN')}</time></div>
        <p className="author-comment-body page-post-body">{latestPost.body}</p>
      </article>}
    </section>;
  }

  return <section className="author-comments page-posts" id={id} aria-label="Bài viết của Page">
    <div className="author-section-title"><div><h2>Bài viết của Page</h2><p>Nội dung do người quản lý Page đăng.</p></div></div>
    {canPublish && <form className="page-post-form" onSubmit={(event) => void publish(event)}><label htmlFor={`page-post-${pageId}`}>Nội dung bài viết</label><textarea id={`page-post-${pageId}`} value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={3} required placeholder="Viết nội dung cho Page…" /><button type="submit" disabled={sending || !body.trim()}>{sending ? 'Đang đăng…' : 'Đăng bài'}</button></form>}
    {message && <p className="page-post-message" role="status">{message}</p>}
    {!message && posts.length === 0 && <p className="page-post-message">Page chưa có bài viết.</p>}
    <div className="author-comment-list">{posts.map((post) => <article className="author-comment-card" key={post.post_id}><div className="author-comment-meta"><strong>{post.author_name} · Quản lý Page</strong><time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString('vi-VN')}</time></div><p className="author-comment-body page-post-body">{post.body}</p></article>)}</div>
  </section>;
}
