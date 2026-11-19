import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BadgeCheck, Check, Clock3, LogOut, MessageCircle, Send, ShieldCheck, Sun, Moon, UserRound } from 'lucide-react';

const BACKEND_URL = (import.meta.env.VITE_BACKEND_URL || `http://${window.location.hostname}:8000`).replace(/\/+$/, '');
export const THEME_STORAGE_KEY = 'safespace-theme';

export type AuthUser = {
  user_id: string;
  display_name: string;
  email: string;
  role: 'author' | 'moderator';
};

export type AuthorComment = {
  comment_id: string;
  video_id: string;
  source: string;
  body: string;
  created_at: string;
  content_status: string;
  analysis_status: string;
  routing_reason: string | null;
  score_source: string;
  model_labels: string[];
  llm_status: string;
  llm_labels: Record<string, boolean> | null;
  llm_reason: string | null;
  llm_evidence?: { quote: string; labels: string[]; explanation: string }[] | null;
  llm_error_code: string | null;
  moderator_decision: string | null;
  moderator_reason: string | null;
  decision_explanation: string | null;
  reviewed_at: string | null;
  status_key: string;
  status_label: string;
  bucket: 'pending' | 'processed';
};

export function apiFetch(path: string, init: RequestInit = {}) {
  const url = path.startsWith('http') ? path : `${BACKEND_URL}${path}`;
  return fetch(url, { ...init, credentials: 'include' });
}

export function userInitials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase('vi-VN')).join('') || 'SS';
}

type AuthScreenProps = { onAuthenticated: (user: AuthUser) => void };

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [role, setRole] = useState<'author' | 'moderator'>(() => window.location.pathname === '/author' ? 'author' : 'moderator');
  const [isRegistering, setIsRegistering] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const response = await apiFetch(isRegistering ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, role, display_name: displayName }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.user) {
        setError(payload.message || 'Chưa thể đăng nhập. Vui lòng kiểm tra thông tin và thử lại.');
        return;
      }
      onAuthenticated(payload.user as AuthUser);
    } catch {
      setError('Không kết nối được backend. Hãy khởi động backend ở cổng 8000 rồi thử lại.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand"><span><ShieldCheck size={23} /></span><div><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div></div>
        <div className="auth-heading"><p className="auth-eyebrow">SAFE SPACE WORKSPACE</p><h1 id="auth-title">Đăng nhập</h1><p>Chọn đúng khu vực để tiếp tục.</p></div>

        <div className="auth-role-switch" role="group" aria-label="Chọn loại tài khoản">
          <button type="button" className={role === 'author' ? 'selected' : ''} aria-pressed={role === 'author'} onClick={() => { setRole('author'); setIsRegistering(false); setError(''); }}>
            <UserRound size={16} /><span>Author</span>
          </button>
          <button type="button" className={role === 'moderator' ? 'selected' : ''} aria-pressed={role === 'moderator'} onClick={() => { setRole('moderator'); setIsRegistering(false); setError(''); }}>
            <BadgeCheck size={16} /><span>Moderator</span>
          </button>
        </div>

        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          {isRegistering && role === 'author' && <div className="auth-field"><label htmlFor="auth-name">Tên hiển thị</label><input id="auth-name" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required maxLength={80} placeholder="Tên của bạn" /></div>}
          <div className="auth-field"><label htmlFor="auth-email">Email</label><input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} placeholder="ten@example.com" /></div>
          <div className="auth-field"><label htmlFor="auth-password">Mật khẩu</label><input id="auth-password" type="password" autoComplete={isRegistering ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={10} maxLength={256} placeholder={isRegistering ? 'Ít nhất 10 ký tự' : 'Nhập mật khẩu'} /></div>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" className="auth-submit" disabled={submitting}>{submitting ? 'Đang xử lý…' : isRegistering ? 'Tạo tài khoản Author' : `Đăng nhập với ${role === 'author' ? 'Author' : 'Moderator'}`}</button>
        </form>

        {role === 'author' ? <div className="auth-switch-copy">{isRegistering ? 'Đã có tài khoản?' : 'Chưa có tài khoản?'} <button type="button" onClick={() => { setIsRegistering((value) => !value); setError(''); }}>{isRegistering ? 'Đăng nhập' : 'Tạo tài khoản Author'}</button></div> : <p className="auth-help">Tài khoản Moderator được tạo riêng bởi người quản trị. Nếu chưa có, hãy nhờ quản trị viên thiết lập tài khoản.</p>}
        <p className="auth-security-note"><ShieldCheck size={14} /> Tài khoản Author chỉ xem được bình luận của chính mình.</p>
      </section>
    </main>
  );
}

type AuthorWorkspaceProps = { user: AuthUser; onLogout: () => void };

export function AuthorWorkspace({ user, onLogout }: AuthorWorkspaceProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [comments, setComments] = useState<AuthorComment[]>([]);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [activeBucket, setActiveBucket] = useState<'pending' | 'processed'>('pending');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  async function refreshComments() {
    try {
      const response = await apiFetch('/api/author/comments');
      if (response.status === 401) { onLogout(); return; }
      if (!response.ok) throw new Error('Không tải được danh sách bình luận.');
      const payload = await response.json();
      setComments(Array.isArray(payload.items) ? payload.items : []);
    } catch {
      setNotice('Chưa kết nối được backend. Kiểm tra backend rồi thử tải lại.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshComments();
    const timer = window.setInterval(() => void refreshComments(), 3000);
    return () => window.clearInterval(timer);
  }, []);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    if (!cleanBody || posting) return;
    setPosting(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/author/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `author-${crypto.randomUUID()}` },
        body: JSON.stringify({ body: cleanBody, time: new Date().toLocaleString('vi-VN') }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(payload.message || 'Backend chưa nhận bình luận. Vui lòng thử lại.');
        return;
      }
      setBody('');
      setActiveBucket('pending');
      await refreshComments();
      setNotice('Đã nhận bình luận. Model sẽ kiểm tra trước; bình luận được gắn cờ sẽ chờ LLM và moderator xem xét.');
    } catch {
      setNotice('Không kết nối được backend; bình luận chưa được gửi.');
    } finally {
      setPosting(false);
    }
  }

  const pending = useMemo(() => comments.filter((item) => item.bucket === 'pending'), [comments]);
  const processed = useMemo(() => comments.filter((item) => item.bucket === 'processed'), [comments]);
  const visible = activeBucket === 'pending' ? pending : processed;
  const initials = userInitials(user.display_name);

  return (
    <div className="author-shell">
      <aside className="author-sidebar" aria-label="Điều hướng Author">
        <div className="author-brand"><span><ShieldCheck size={21} /></span><div><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div></div>
        <div className="author-workspace-label">AUTHOR WORKSPACE</div>
        <a className="author-nav active" href="#author-overview"><MessageCircle size={17} /> Tổng quan</a>
        <a className="author-nav" href="#author-comments"><Clock3 size={17} /> Bình luận của tôi <span>{pending.length}</span></a>
        <div className="author-profile"><div className="author-avatar">{initials}</div><div><strong>{user.display_name}</strong><small>Author · {user.email}</small></div><button type="button" aria-label="Đăng xuất" title="Đăng xuất" onClick={onLogout}><LogOut size={16} /></button></div>
      </aside>

      <main className="author-main">
        <header className="author-topbar"><div><span>SafeSpace</span><span className="author-breadcrumb">/ Author</span></div><div className="author-top-actions"><span className="author-online"><i /> {loading ? 'Đang kết nối' : 'Đã đồng bộ'}</span><button type="button" className="author-theme-toggle" aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button><button type="button" className="author-mobile-logout" onClick={onLogout}><LogOut size={16} /> Đăng xuất</button></div></header>
        <div className="author-content">
          <section className="author-welcome" id="author-overview"><div className="author-eyebrow">KHU VỰC AUTHOR</div><h1>Chào {user.display_name}</h1><p>Gửi bình luận và theo dõi trạng thái kiểm duyệt tại đây.</p></section>
          {notice && <div className="author-notice" role="status">{notice}</div>}
          <section className="author-stats" aria-label="Thống kê bình luận">
            <div><span className="author-stat-icon"><MessageCircle size={17} /></span><strong>{comments.length}</strong><small>Tổng bình luận</small></div>
            <div><span className="author-stat-icon waiting"><Clock3 size={17} /></span><strong>{pending.length}</strong><small>Đang chờ xử lý</small></div>
            <div><span className="author-stat-icon done"><Check size={17} /></span><strong>{processed.length}</strong><small>Đã xử lý</small></div>
          </section>

          <section className="author-compose" aria-labelledby="author-compose-title">
            <div className="author-section-title"><div><h2 id="author-compose-title">Gửi bình luận</h2><p>Bình luận sẽ đi qua model trước khi được hiển thị.</p></div><MessageCircle size={18} /></div>
            <form onSubmit={(event) => void submitComment(event)}>
              <label htmlFor="author-comment">Nội dung bình luận</label>
              <textarea id="author-comment" value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={4} required placeholder="Viết bình luận của bạn…" />
              <div className="author-form-footer"><span>{body.length}/5000</span><button type="submit" disabled={posting || !body.trim()}><Send size={15} /> {posting ? 'Đang gửi…' : 'Gửi qua model'}</button></div>
            </form>
          </section>

          <section className="author-comments" id="author-comments" aria-labelledby="author-comments-title">
            <div className="author-section-title"><div><h2 id="author-comments-title">Bình luận của tôi</h2><p>Theo dõi tiến trình model, LLM và quyết định cuối cùng.</p></div><button type="button" className="author-refresh" onClick={() => void refreshComments()}>Làm mới</button></div>
            <div className="author-tabs" role="tablist" aria-label="Lọc trạng thái bình luận">
              <button type="button" role="tab" aria-selected={activeBucket === 'pending'} className={activeBucket === 'pending' ? 'active' : ''} onClick={() => setActiveBucket('pending')}>Đang chờ <span>{pending.length}</span></button>
              <button type="button" role="tab" aria-selected={activeBucket === 'processed'} className={activeBucket === 'processed' ? 'active' : ''} onClick={() => setActiveBucket('processed')}>Đã xử lý <span>{processed.length}</span></button>
            </div>
            {loading ? <div className="author-empty">Đang tải bình luận…</div> : visible.length === 0 ? <div className="author-empty"><span className="author-empty-icon"><MessageCircle size={18} /></span><strong>{activeBucket === 'pending' ? 'Không có bình luận đang chờ' : 'Chưa có bình luận đã xử lý'}</strong><p>{activeBucket === 'pending' ? 'Bình luận mới sẽ xuất hiện ở đây trong lúc model và moderator xem xét.' : 'Sau khi model hoặc moderator hoàn tất xử lý, bình luận sẽ chuyển vào mục này.'}</p></div> : <div className="author-comment-list">{visible.map((item) => <AuthorCommentCard key={item.comment_id} comment={item} />)}</div>}
          </section>
          <p className="author-footer-note"><ShieldCheck size={14} /> Quyết định moderation được xử lý bởi model và moderator; LLM chỉ đưa ra ý kiến tham khảo.</p>
        </div>
      </main>
    </div>
  );
}

function AuthorCommentCard({ comment }: { comment: AuthorComment }) {
  const labels = useMemo(() => comment.llm_labels ? Object.entries(comment.llm_labels).filter(([, flagged]) => flagged).map(([label]) => label) : [], [comment.llm_labels]);
  const showLlm = comment.llm_status === 'COMPLETED' && Boolean(comment.llm_reason);
  const modelLabels = comment.model_labels ?? [];
  return (
    <article className="author-comment-card">
      <div className="author-comment-meta"><strong>You · Author</strong><time>{new Date(comment.created_at).toLocaleString('vi-VN')}</time></div>
      <p className="author-comment-body">{comment.body}</p>
      <div className={`author-status status-${comment.status_key.toLowerCase()}`}><i />{comment.status_label}</div>
      {modelLabels.length > 0 && <div className="author-result-block"><strong>Nhãn model</strong><div className="author-label-list">{modelLabels.map((label) => <span key={label}>{label}</span>)}</div></div>}
      {comment.llm_status === 'PENDING' || comment.llm_status === 'PROCESSING' ? <p className="author-result-note">LLM sẽ kiểm tra lại vì model đã gắn cờ bình luận này.</p> : null}
      {showLlm && <div className="author-llm-result"><strong>Ý kiến LLM{labels.length ? ` · ${labels.join(', ')}` : ''}</strong><p>{comment.llm_reason}</p></div>}
      {comment.moderator_decision && <div className="author-moderator-result"><strong>Quyết định moderator: {comment.status_label}</strong>{comment.decision_explanation && <p>{comment.decision_explanation}</p>}</div>}
      {!comment.moderator_decision && comment.routing_reason && <p className="author-routing-reason">{comment.routing_reason}</p>}
    </article>
  );
}
