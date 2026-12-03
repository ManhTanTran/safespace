import { useEffect, useMemo, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronDown, Clock3, Eye, EyeOff, FileText, Globe, LockKeyhole, LogOut, MessageCircle, MessagesSquare, RefreshCw, Send, ShieldCheck, Sun, Moon } from 'lucide-react';
import { AppealProgress } from './AppealProgress';
import { postDisplayTitle, postPreviewText, type PagePost } from './PagePosts';

const configuredBackendUrl = (import.meta.env.VITE_BACKEND_URL ?? '').replace(/\/+$/, '');
const clientHostname = typeof window === 'undefined' ? '' : window.location.hostname.toLowerCase();
const localHostnames = ['127.0.0.1', 'localhost', '::1', '[::1]'];
const clientIsRemote = Boolean(clientHostname) && !localHostnames.includes(clientHostname);
const backendUrlPointsToLoopback = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(configuredBackendUrl);
const localBackendFallback = clientIsRemote || !clientHostname ? '' : 'http://' + clientHostname + ':8000';

// A loopback backend URL works only in the browser on the host running SafeSpace.
// Remote LAN clients must use the same-origin Vite/Nginx proxy instead.
export const BACKEND_URL = clientIsRemote && backendUrlPointsToLoopback ? '' : configuredBackendUrl || localBackendFallback;
export const THEME_STORAGE_KEY = 'safespace-theme';

function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-input">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button type="button" className="password-toggle" onClick={() => setVisible((value) => !value)} aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={visible} title={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export type AuthUser = {
  user_id: string;
  display_name: string;
  email: string;
  username?: string | null;
  role: 'author' | 'moderator' | 'community_admin';
  roles?: ('author' | 'moderator' | 'community_admin')[];
  memberships?: { page_id: string; page_name: string; platform: string; role: 'author' | 'moderator' | 'community_admin'; status: string }[];
  must_change_password?: boolean;
};

export type AccessiblePage = {
  page_id: string;
  name: string;
  platform: string;
  external_id: string;
  access_mode: 'open' | 'locked';
  roles: string[];
  is_member: boolean;
  author_status: string | null;
};

export type AuthorComment = {
  comment_id: string;
  page_id: string;
  post_id?: string | null;
  post_title?: string | null;
  post_body?: string | null;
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
  llm_error_code: string | null;
  moderator_decision: string | null;
  moderator_reason: string | null;
  decision_explanation: string | null;
  appeal_id?: string | null;
  appeal_status?: 'PENDING_ASSIGNMENT' | 'ASSIGNED' | 'RESOLVED' | null;
  appeal_outcome?: string | null;
  appeal_explanation?: string | null;
  reviewed_at: string | null;
  status_key: string;
  status_label: string;
  bucket: 'pending' | 'processed';
};

type PublishedPageComment = {
  comment_id: string;
  post_id?: string | null;
  author: string;
  initials: string;
  body: string;
  source: string;
  created_at: string;
  published_time: string;
};

const AUTHOR_DISCUSSION_PREVIEW_LIMIT = 4;

export function apiFetch(path: string, init: RequestInit = {}) {
  const url = path.startsWith('http') ? path : `${BACKEND_URL}${path}`;
  return fetch(url, { ...init, credentials: 'include' });
}

export function userInitials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase('vi-VN')).join('') || 'SS';
}

const AUTH_STEPS = [
  { title: 'Model sàng lọc', copy: '6 nhãn độc hại, chấm theo lô 16 bình luận.' },
  { title: 'LLM giải thích', copy: 'Trích dẫn đúng câu và quy tắc của Page.' },
  { title: 'Con người quyết định', copy: 'Moderator duyệt hoặc ẩn, có kháng nghị.' },
];

const FILTER_DOTS = Array.from({ length: 18 }, (_, index) => ({
  lane: index % 9,
  held: index % 6 === 4,
  duration: 7 + (index % 4) * 0.9,
  delay: -((index * 1.73) % 9),
}));

function readStoredTheme(): 'dark' | 'light' {
  try { return window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

export function AuthShell({ children, label }: { children: ReactNode; label: string }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(readStoredTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* storage unavailable */ }
  }, [theme]);
  return (
    <main className="auth-page signal-auth">
      <section className="signal-auth-hero" aria-label="Giới thiệu SafeSpace">
        <div className="signal-auth-top"><span className="signal-mark"><ShieldCheck size={20} aria-hidden="true" /></span><div><strong>safe<span>space</span></strong><small>TRUST &amp; SAFETY</small></div></div>
        <div className="signal-auth-stage">
          <p className="signal-auth-word" aria-label="safespace">safe<br /><span>space</span></p>
          <div className="signal-filter" aria-hidden="true">
            <div className="signal-filter-field">
              {FILTER_DOTS.map((dot, index) => <i key={index} className={dot.held ? 'held' : 'pass'} style={{ top: (6 + dot.lane * 11) + '%', animationDuration: dot.duration + 's', animationDelay: dot.delay + 's' }} />)}
              <span className="signal-filter-gate"><b>BỘ LỌC</b></span>
            </div>
            <div className="signal-filter-legend"><span><i className="pass" />Hiển thị</span><span><i className="held" />Giữ lại để xem xét</span></div>
          </div>
        </div>
        <div className="signal-steps-wrap">
          <div className="signal-steps-track" aria-hidden="true"><i /></div>
          <ol className="signal-steps">
            {AUTH_STEPS.map((step, index) => <li key={step.title} className={'step-' + (index + 1)}><span className="signal-step-num">0{index + 1}</span><strong>{step.title}</strong><small>{step.copy}</small></li>)}
          </ol>
        </div>
      </section>
      <section className="signal-auth-panel" aria-label={label}>
        <button type="button" className="signal-theme-toggle" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} title={theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button>
        <div className="signal-auth-inner">{children}</div>
      </section>
    </main>
  );
}

type AuthScreenProps = { onAuthenticated: (user: AuthUser) => void };

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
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
        body: JSON.stringify(isRegistering
          ? { email, password, display_name: displayName }
          : { identifier: email, password }),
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
    <AuthShell label="Đăng nhập">
      <div className="signal-tabs" role="tablist" aria-label="Chế độ">
        <button type="button" role="tab" aria-selected={!isRegistering} onClick={() => { setIsRegistering(false); setError(''); }}>Đăng nhập</button>
        <button type="button" role="tab" aria-selected={isRegistering} onClick={() => { setIsRegistering(true); setError(''); }}>Đăng ký Author</button>
      </div>
      <div className="auth-heading"><p className="auth-eyebrow">{isRegistering ? 'AUTHOR MỚI' : 'CHÀO MỪNG TRỞ LẠI'}</p><h1 id="auth-title">{isRegistering ? 'Tham gia cộng đồng' : 'Đăng nhập'}</h1><p>{isRegistering ? 'Sau khi tạo tài khoản, bạn chọn Page muốn tham gia. Page khóa cần người quản lý duyệt.' : 'Dùng một tài khoản. SafeSpace sẽ mở đúng Page và quyền được phân công cho bạn.'}</p></div>
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        {isRegistering && <div className="auth-field"><label htmlFor="auth-name">Tên hiển thị</label><input id="auth-name" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required maxLength={80} placeholder="Tên của bạn" /></div>}
        <div className="auth-field"><label htmlFor="auth-email">{isRegistering ? 'Email' : 'Email hoặc tên tài khoản'}</label><input id="auth-email" type={isRegistering ? 'email' : 'text'} autoComplete={isRegistering ? 'email' : 'username'} value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} placeholder={isRegistering ? 'ten@example.com' : 'admin@gmail.com hoặc moderator1'} /></div>
        <div className="auth-field"><label htmlFor="auth-password">Mật khẩu</label><PasswordInput id="auth-password" autoComplete={isRegistering ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={isRegistering ? 10 : undefined} maxLength={256} placeholder={isRegistering ? 'Ít nhất 10 ký tự' : 'Nhập mật khẩu'} /></div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="auth-submit" disabled={submitting}>{submitting ? 'Đang xử lý…' : isRegistering ? 'Tạo tài khoản Author →' : 'Đăng nhập →'}</button>
      </form>
      <p className="auth-security-note"><ShieldCheck size={14} /> Đăng ký tạo tài khoản Author; Moderator và Community Admin do quản trị viên cấp.</p>
    </AuthShell>
  );
}

export function ForcedPasswordChange({ onChanged, onLogout }: { onChanged: (user: AuthUser) => void; onLogout: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true); setError('');
    try {
      const response = await apiFetch('/api/auth/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.user) { setError(payload.message || 'Chưa đổi được mật khẩu.'); return; }
      onChanged(payload.user as AuthUser);
    } catch { setError('Không kết nối được backend.'); }
    finally { setSubmitting(false); }
  }
  return (
    <AuthShell label="Đổi mật khẩu tạm">
      <div className="auth-heading"><p className="auth-eyebrow">BẢO MẬT TÀI KHOẢN</p><h1>Đổi mật khẩu tạm</h1><p>Đặt mật khẩu riêng trước khi vào khu vực làm việc.</p></div>
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <div className="auth-field">
          <label htmlFor="initial-password">Mật khẩu tạm</label>
          <PasswordInput id="initial-password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
        </div>
        <div className="auth-field">
          <label htmlFor="new-password">Mật khẩu mới</label>
          <PasswordInput id="new-password" autoComplete="new-password" minLength={10} maxLength={256} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required placeholder="Ít nhất 10 ký tự" />
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? 'Đang lưu…' : 'Lưu mật khẩu mới'}</button>
      </form>
      <button type="button" className="auth-switch-copy" onClick={onLogout}>Đăng xuất</button>
    </AuthShell>
  );
}

type AuthorWorkspaceProps = { user: AuthUser; onLogout: () => void; onSwitchRole: () => void };

type AuthorSection = 'overview' | 'pages' | 'discovery' | 'compose' | 'community' | 'comments';

function authorSectionFromHash(): AuthorSection {
  switch (window.location.hash.slice(1)) {
    case 'author-compose': return 'compose';
    case 'author-comments': return 'comments';
    case 'author-community': return 'community';
    case 'author-page-posts': return 'community';
    case 'author-pages': return 'pages';
    case 'author-discovery': return 'discovery';
    default: return 'overview';
  }
}

function authorLocation() {
  const query = new URLSearchParams(window.location.search);
  const pageId = query.get('page') ?? '';
  return { pageId, postId: pageId ? query.get('post') ?? '' : '' };
}

export function AuthorWorkspace({ user, onLogout, onSwitchRole }: AuthorWorkspaceProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [comments, setComments] = useState<AuthorComment[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [synced, setSynced] = useState(false);
  const [posting, setPosting] = useState(false);
  const [activeBucket, setActiveBucket] = useState<'pending' | 'processed'>('pending');
  const [notice, setNotice] = useState('');
  const [pages, setPages] = useState<AccessiblePage[]>([]);
  const [pagesLoaded, setPagesLoaded] = useState(false);
  const [selectedPageId, setSelectedPageId] = useState(() => authorLocation().pageId);
  const [pagePosts, setPagePosts] = useState<PagePost[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsError, setPostsError] = useState('');
  const [postsReload, setPostsReload] = useState(0);
  const [selectedPostId, setSelectedPostId] = useState(() => authorLocation().postId);
  const [joiningPageId, setJoiningPageId] = useState('');
  const [composerOpen, setComposerOpen] = useState(authorSectionFromHash() === 'compose');
  const [publishedComments, setPublishedComments] = useState<PublishedPageComment[]>([]);
  const [showAllComments, setShowAllComments] = useState(false);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [publishedLoading, setPublishedLoading] = useState(false);
  const [publishedError, setPublishedError] = useState('');
  const [publishedReload, setPublishedReload] = useState(0);
  const [activeSection, setActiveSection] = useState<AuthorSection>(authorSectionFromHash);
  const pagePickerRef = useRef<HTMLDetailsElement>(null);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);

  const draftKey = `${selectedPageId}/${selectedPostId}`;
  const body = drafts[draftKey] ?? '';
  function setBody(value: string) {
    setDrafts((current) => {
      if (value) return { ...current, [draftKey]: value };
      const next = { ...current };
      delete next[draftKey];
      return next;
    });
  }

  const selectedPage = pages.find((page) => page.page_id === selectedPageId);
  const canOpenSelectedPage = selectedPage?.roles.includes('author') ?? false;
  const isWebsitePage = selectedPage?.platform === 'web';
  const selectedPost = useMemo(
    () => (isWebsitePage ? pagePosts.find((post) => post.post_id === selectedPostId) ?? null : null),
    [isWebsitePage, pagePosts, selectedPostId],
  );

  useEffect(() => {
    setShowAllComments(false);
    setHasMoreComments(false);
  }, [selectedPageId]);

  useEffect(() => {
    setShowAllComments(false);
    setHasMoreComments(false);
  }, [selectedPostId]);

  useEffect(() => {
    const syncActiveSection = () => {
      const nextSection = authorSectionFromHash();
      setActiveSection(nextSection);
      setComposerOpen(nextSection === 'compose');
      const { pageId, postId } = authorLocation();
      setSelectedPageId(pageId);
      setSelectedPostId(postId);
    };
    window.addEventListener('hashchange', syncActiveSection);
    window.addEventListener('popstate', syncActiveSection);
    return () => {
      window.removeEventListener('hashchange', syncActiveSection);
      window.removeEventListener('popstate', syncActiveSection);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    if (!pagesLoaded || !selectedPageId || canOpenSelectedPage) return;
    setSelectedPageId('');
    setSelectedPostId('');
    setComposerOpen(false);
    setActiveSection('pages');
    setNotice('Page không còn truy cập được. Bạn đã trở về danh sách Page.');
    const url = new URL(window.location.href);
    url.searchParams.delete('page');
    url.searchParams.delete('post');
    url.hash = 'author-pages';
    window.history.replaceState(null, '', url);
  }, [pagesLoaded, selectedPageId, canOpenSelectedPage]);

  const refreshSequence = useRef(0);
  const appliedRefresh = useRef(0);

  async function refreshComments() {
    const sequence = ++refreshSequence.current;
    try {
      const [response, pageResponse] = await Promise.all([
        apiFetch('/api/author/comments'),
        apiFetch('/api/pages'),
      ]);
      if (sequence < appliedRefresh.current) return;
      if (response.status === 401 || pageResponse.status === 401) { onLogout(); return; }
      const [payload, pagePayload] = await Promise.all([
        response.ok ? response.json() : null,
        pageResponse.ok ? pageResponse.json() : null,
      ]);
      if (sequence < appliedRefresh.current) return;
      appliedRefresh.current = sequence;
      if (payload) setComments(Array.isArray(payload.items) ? payload.items : []);
      if (pagePayload) {
        setPages(Array.isArray(pagePayload.items) ? pagePayload.items : []);
        setPagesLoaded(true);
      }
      setSynced(response.ok && pageResponse.ok);
    } catch {
      if (sequence >= appliedRefresh.current) {
        appliedRefresh.current = sequence;
        setSynced(false);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshComments();
    const timer = window.setInterval(() => void refreshComments(), 3000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedPageId || !isWebsitePage) {
      setPagePosts([]);
      setPostsLoading(false);
      setPostsError('');
      return;
    }
    let active = true;
    let sequence = 0;
    let applied = 0;
    async function loadPosts(isInitial = false) {
      const request = ++sequence;
      if (active && isInitial) { setPostsLoading(true); setPostsError(''); }
      try {
        const response = await apiFetch(`/api/pages/${encodeURIComponent(selectedPageId)}/posts`);
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Không tải được danh sách bài viết.');
        if (active && request >= applied) {
          applied = request;
          const items: PagePost[] = Array.isArray(payload.items) ? payload.items : [];
          setPagePosts(items);
          setSelectedPostId((current) => current && items.some((post) => post.post_id === current) ? current : '');
        }
      } catch (error) {
        if (active && request >= applied) {
          applied = request;
          setPagePosts([]);
          setPostsError(error instanceof Error ? error.message : 'Không tải được danh sách bài viết.');
        }
      } finally {
        if (active && request >= applied) setPostsLoading(false);
      }
    }
    void loadPosts(true);
    const timer = window.setInterval(() => void loadPosts(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedPageId, isWebsitePage, postsReload]);

  useEffect(() => {
    if (!selectedPageId || !canOpenSelectedPage || (isWebsitePage && !selectedPostId)) {
      setPublishedComments([]);
      setPublishedLoading(false);
      setPublishedError('');
      return;
    }
    let active = true;
    setPublishedComments([]);
    let sequence = 0;
    let applied = 0;
    async function loadPublishedComments(isInitial = false) {
      const request = ++sequence;
      if (active && isInitial) { setPublishedLoading(true); setPublishedError(''); }
      try {
        const postQuery = isWebsitePage && selectedPostId ? `&post_id=${encodeURIComponent(selectedPostId)}` : '';
        const response = await apiFetch(`/api/author/page-comments?page_id=${encodeURIComponent(selectedPageId)}${postQuery}&view=${showAllComments ? 'all' : 'recent'}`);
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Không tải được thảo luận.');
        if (active && request >= applied) {
          applied = request;
          const items: PublishedPageComment[] = Array.isArray(payload.items) ? payload.items : [];
          setPublishedComments(showAllComments ? items : items.slice(0, AUTHOR_DISCUSSION_PREVIEW_LIMIT));
          setHasMoreComments(Boolean(payload.has_more) || (!showAllComments && items.length > AUTHOR_DISCUSSION_PREVIEW_LIMIT));
        }
      } catch (error) {
        if (active && request >= applied) {
          applied = request;
          setPublishedComments([]);
          setPublishedError(error instanceof Error ? error.message : 'Không tải được thảo luận.');
        }
      } finally {
        if (active && request >= applied) setPublishedLoading(false);
      }
    }
    void loadPublishedComments(true);
    const timer = window.setInterval(() => void loadPublishedComments(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedPageId, canOpenSelectedPage, isWebsitePage, selectedPostId, publishedReload, showAllComments]);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    if (!cleanBody || posting || !selectedPageId) return;
    if (isWebsitePage && !selectedPostId) {
      setNotice('Hãy chọn một bài viết trước khi gửi bình luận.');
      return;
    }
    const sentFrom = window.location.href;
    const submittedDraft = body;
    setPosting(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/author/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `author-${crypto.randomUUID()}` },
        body: JSON.stringify({
          body: cleanBody,
          page_id: selectedPageId,
          ...(isWebsitePage ? { post_id: selectedPostId } : {}),
          time: new Date().toLocaleString('vi-VN'),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(payload.message || 'Backend chưa nhận bình luận. Vui lòng thử lại.');
        return;
      }
      setDrafts((current) => {
        if (current[draftKey] !== submittedDraft) return current;
        const next = { ...current };
        delete next[draftKey];
        return next;
      });
      if (window.location.href === sentFrom) {
        setActiveBucket('pending');
        navigatePageSection('community');
      }
      setPublishedReload((value) => value + 1);
      if (isWebsitePage) setPostsReload((value) => value + 1);
      await refreshComments();
      setNotice('Đã nhận bình luận. Bạn có thể theo dõi trạng thái trong “Bình luận của tôi”.');
    } catch {
      setNotice('Không kết nối được backend; bình luận chưa được gửi.');
    } finally {
      setPosting(false);
    }
  }

  async function requestPageAccess(page: AccessiblePage) {
    if (joiningPageId) return;
    setJoiningPageId(page.page_id);
    setNotice('');
    try {
      const response = await apiFetch('/api/pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_id: page.page_id }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(payload.message || 'Chưa thể gửi yêu cầu tham gia Page.');
        return;
      }
      await refreshComments();
      if (payload.status === 'joined') {
        setNotice(`Đã tham gia ${page.name}. Page đã có trong “Page của tôi”; bấm “Mở Page” khi muốn vào.`);
      } else {
        setNotice(`Đã gửi yêu cầu tham gia ${page.name}. Bạn có thể dùng Page sau khi được duyệt.`);
      }
    } catch {
      setNotice('Không kết nối được backend. Yêu cầu tham gia Page chưa được gửi.');
    } finally {
      setJoiningPageId('');
    }
  }

  function updateAuthorHash(id: string, pageId = selectedPageId, postId = selectedPostId) {
    const url = new URL(window.location.href);
    if (pageId) url.searchParams.set('page', pageId);
    else url.searchParams.delete('page');
    if (pageId && postId) url.searchParams.set('post', postId);
    else url.searchParams.delete('post');
    url.hash = id;
    if (url.href !== window.location.href) window.history.pushState(null, '', url);
  }

  function navigatePageSection(section: 'community' | 'comments', withComposer = false) {
    setComposerOpen(withComposer);
    setActiveSection(withComposer ? 'compose' : section);
    const hashId = withComposer ? 'author-compose' : section === 'community' ? 'author-community' : 'author-comments';
    updateAuthorHash(hashId);
  }

  function openCommentComposer() {
    if (isWebsitePage && !selectedPostId) {
      setNotice('Hãy chọn một bài viết trước khi viết bình luận.');
      return;
    }
    navigatePageSection('community', true);
    window.requestAnimationFrame(() => commentInputRef.current?.focus());
  }

  function openPost(postId: string) {
    setSelectedPostId(postId);
    setComposerOpen(false);
    setActiveSection('community');
    setNotice('');
    updateAuthorHash('author-community', selectedPageId, postId);
  }

  function openPage(pageId: string) {
    if (pagePickerRef.current) pagePickerRef.current.open = false;
    setSelectedPageId(pageId);
    setSelectedPostId('');
    setComposerOpen(false);
    setActiveSection('community');
    updateAuthorHash('author-community', pageId, '');
  }

  function showAllPages() {
    if (pagePickerRef.current) pagePickerRef.current.open = false;
    setSelectedPageId('');
    setSelectedPostId('');
    setComposerOpen(false);
    setActiveSection('pages');
    updateAuthorHash('author-pages', '', '');
  }

  const pageComments = useMemo(() => comments.filter((item) => item.page_id === selectedPageId), [comments, selectedPageId]);
  const pending = useMemo(() => pageComments.filter((item) => item.bucket === 'pending'), [pageComments]);
  const processed = useMemo(() => pageComments.filter((item) => item.bucket === 'processed'), [pageComments]);
  const visible = activeBucket === 'pending' ? pending : processed;
  const joinedPages = useMemo(() => pages.filter((page) => page.roles.includes('author')), [pages]);
  const discoverablePages = useMemo(() => pages.filter((page) => !page.roles.includes('author')), [pages]);
  const initials = userInitials(user.display_name);
  const activePageView = activeSection === 'comments' ? 'comments' : 'community';

  return (
    <div className="author-shell ops-workspace">
      <a className="author-skip-link" href="#author-main">Bỏ qua điều hướng</a>
      <aside className="author-sidebar">
        <div className="author-brand"><span><ShieldCheck size={21} /></span><div><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div></div>
        <div className="author-workspace-label">KHU VỰC AUTHOR</div>
        <nav className="author-navigation" aria-label="Điều hướng Author">
          {!selectedPageId ? <>
            <a className={`author-nav ${activeSection === 'overview' ? 'active' : ''}`} href="#author-overview" aria-current={activeSection === 'overview' ? 'location' : undefined} onClick={() => setActiveSection('overview')}><MessageCircle size={17} /> Tổng quan</a>
            <a className={`author-nav ${activeSection === 'pages' ? 'active' : ''}`} href="#author-pages" aria-current={activeSection === 'pages' ? 'location' : undefined} onClick={() => setActiveSection('pages')}><Globe size={17} /> Page của tôi <span>{joinedPages.length}</span></a>
            <a className={`author-nav ${activeSection === 'discovery' ? 'active' : ''}`} href="#author-discovery" aria-current={activeSection === 'discovery' ? 'location' : undefined} onClick={() => setActiveSection('discovery')}><LockKeyhole size={17} /> Khám phá Page <span>{discoverablePages.length}</span></a>
          </> : <>
            <div className="author-navigation-group-label">PAGE HIỆN TẠI</div>
            <details className="author-sidebar-page-picker" ref={pagePickerRef}>
              <summary className="author-sidebar-page-picker-trigger">
                <Globe size={17} aria-hidden="true" />
                <span><strong>{selectedPage?.name ?? 'Chọn Page'}</strong><small>{selectedPage?.platform ?? ''}</small></span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="author-sidebar-page-picker-menu" role="group" aria-label="Chọn Page">
                {joinedPages.map((page) => <button type="button" key={page.page_id} className={page.page_id === selectedPageId ? 'selected' : ''} aria-current={page.page_id === selectedPageId ? 'page' : undefined} onClick={() => openPage(page.page_id)}>
                  <Globe size={15} aria-hidden="true" /><span><strong>{page.name}</strong><small>{page.platform}</small></span>{page.page_id === selectedPageId && <Check size={15} aria-hidden="true" />}
                </button>)}
                <div className="author-sidebar-page-picker-divider" />
                <button type="button" className="author-sidebar-page-picker-all" onClick={showAllPages}>Tất cả Page</button>
              </div>
            </details>
          </>}
        </nav>
        <div className="author-profile"><div className="author-avatar">{initials}</div><div><strong>{user.display_name}</strong><small>Author · {user.email}</small></div><button type="button" aria-label="Đăng xuất" title="Đăng xuất" onClick={onLogout}><LogOut size={16} /></button></div>
      </aside>

      <main className="author-main" id="author-main">
        <header className="author-topbar"><div><span>SafeSpace</span><span className="author-breadcrumb">/ Author{selectedPage ? ` / ${selectedPage.name}` : ''}{selectedPost ? ` / ${postDisplayTitle(selectedPost)}` : ''}</span></div><div className="author-top-actions"><span className={`author-online${!loading && !synced ? ' is-offline' : ''}`} role="status"><i aria-hidden="true" /> {loading ? 'Đang kết nối' : synced ? 'Đã đồng bộ' : 'Chưa đồng bộ'}</span>{(user.roles?.length ?? 0) > 1 && <button type="button" className="author-role-switch" onClick={onSwitchRole}>Đổi vai trò</button>}<button type="button" className="author-theme-toggle" aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button><button type="button" className="author-mobile-logout" onClick={onLogout}><LogOut size={16} /> Đăng xuất</button></div></header>
        <div className="author-content">
          {!selectedPageId && <section className="author-welcome author-membership-welcome" id="author-overview">
            <div className="author-welcome-copy">
              <p className="author-home-kicker">Không gian của bạn</p>
              <h1>Chào {user.display_name}</h1>
              <p>Mở Page đã tham gia hoặc khám phá cộng đồng mới.</p>
            </div>
            <div className="author-membership-summary" aria-label="Tổng quan Page">
              <div><strong>{joinedPages.length}</strong><span>Đã tham gia</span></div>
              <div><strong>{discoverablePages.length}</strong><span>Page khác</span></div>
            </div>
          </section>}
          {notice && <div className="author-notice" role="status">{notice}</div>}
          {!selectedPageId && <div className="author-membership-layout">
            <section className="author-page-discovery author-membership-panel author-membership-panel-joined" id="author-pages" aria-labelledby="author-pages-title">
              <div className="author-page-discovery-heading"><div><h2 id="author-pages-title">Page của tôi</h2><p>Mở một Page để tiếp tục.</p></div><span className="author-page-count">{joinedPages.length} Page</span></div>
              <div className="author-page-directory">{joinedPages.length > 0 ? joinedPages.map((page) => <article className="author-page-card" key={page.page_id}>
                <div className="author-page-card-icon"><Globe size={19} /></div>
                <div className="author-page-card-copy"><div className="author-page-card-title"><h3>{page.name}</h3><span>{page.platform}</span></div><p>Đã tham gia · Sẵn sàng mở</p></div>
                <button type="button" className="author-page-join" onClick={() => openPage(page.page_id)}>Mở Page</button>
              </article>) : <div className="author-home-empty"><Globe size={20} aria-hidden="true" /><strong>Bạn chưa tham gia Page nào</strong><p>Khám phá cộng đồng bên cạnh để tìm Page phù hợp.</p><a href="#author-discovery" onClick={() => setActiveSection('discovery')}>Khám phá Page</a></div>}</div>
            </section>
            <section className="author-page-discovery author-membership-panel author-membership-panel-discovery" id="author-discovery" aria-labelledby="author-page-discovery-title">
              <div className="author-page-discovery-heading"><div><h2 id="author-page-discovery-title">Khám phá Page</h2><p>Tham gia Page mở hoặc gửi yêu cầu.</p></div><span className="author-page-count">{discoverablePages.length} Page</span></div>
              <div className="author-page-directory">{discoverablePages.length > 0 ? discoverablePages.map((page) => {
                const isPending = page.author_status === 'pending';
                const isBanned = page.author_status === 'banned';
                const isRejected = page.author_status === 'rejected' && page.access_mode === 'locked';
                const isJoining = joiningPageId === page.page_id;
                return <article className="author-page-card" key={page.page_id}>
                  <div className="author-page-card-icon" aria-hidden="true">{page.access_mode === 'open' ? <Globe size={18} /> : <LockKeyhole size={18} />}</div>
                  <div className="author-page-card-copy"><div className="author-page-card-title"><h3>{page.name}</h3><span>{page.platform}</span></div><p>{page.access_mode === 'open' ? 'Page mở · Có thể tham gia ngay' : 'Page riêng tư · Cần được duyệt'}</p>
                    {isPending && <span className="author-page-pending"><Clock3 size={13} /> Đang chờ duyệt</span>}{isBanned && <span className="author-page-pending">Bạn đã bị chặn khỏi Page</span>}
                    {isRejected && <span className="author-page-pending">Yêu cầu đã bị từ chối</span>}
                  </div>
                  <button type="button" className="author-page-join" disabled={Boolean(joiningPageId) || isPending || isBanned} onClick={() => void requestPageAccess(page)}>
                    {isBanned ? 'Đã bị chặn' : isPending ? <><Clock3 size={14} /> Đang chờ</> : isJoining ? 'Đang gửi…' : page.access_mode === 'open' ? 'Tham gia' : isRejected ? 'Gửi lại yêu cầu' : 'Gửi yêu cầu'}
                  </button>
                </article>;
              }) : <div className="author-home-empty"><ShieldCheck size={20} aria-hidden="true" /><strong>Chưa có Page mới</strong><p>Những cộng đồng bạn chưa tham gia sẽ xuất hiện tại đây.</p></div>}</div>
            </section>
          </div>}
          {!selectedPageId && <section className="author-home-guide" aria-label="Bạn có thể làm gì trong Page">
            <div className="author-home-guide-heading"><span><ShieldCheck size={18} aria-hidden="true" /></span><div><strong>Sau khi mở Page</strong><p>Mọi hoạt động bạn cần đều ở ngay trong không gian đó.</p></div></div>
            <div className="author-home-guide-items"><span><MessagesSquare size={15} aria-hidden="true" /> Bài viết & thảo luận</span><span><Clock3 size={15} aria-hidden="true" /> Bình luận của tôi</span></div>
          </section>}
          {selectedPageId && !canOpenSelectedPage && <p role="status">Đang tải Page…</p>}
          {selectedPageId && canOpenSelectedPage && <>
            <section className="author-page-workspace-heading" aria-labelledby="author-page-workspace-title">
              <div className="author-page-workspace-copy">
                <span className="author-page-workspace-platform">{selectedPage?.platform === 'web' ? 'Website' : selectedPage?.platform ?? 'Page'}</span>
                <h1 id="author-page-workspace-title">{selectedPage?.name ?? 'Page đang mở'}</h1>
                <p>
                  {isWebsitePage
                    ? selectedPost
                      ? 'Đọc nội dung bài viết và thảo luận cùng cộng đồng bên dưới.'
                      : 'Chọn một bài viết trong Page để xem nội dung đầy đủ và gửi bình luận.'
                    : 'Xem nội dung, tham gia thảo luận và theo dõi bình luận của bạn.'}
                </p>
              </div>
              {(!isWebsitePage || Boolean(selectedPost)) ? (
                <button type="button" className="author-page-write-button" aria-controls="author-compose" aria-expanded={isWebsitePage ? true : composerOpen} onClick={openCommentComposer}>
                  <Send size={16} aria-hidden="true" /> Viết bình luận
                </button>
              ) : (
                <span className="author-select-post-hint"><FileText size={15} aria-hidden="true" /> Chọn bài viết để bình luận</span>
              )}
            </section>

            <nav className="author-page-view-nav" aria-label="Nội dung Page">
              <button type="button" className={activePageView === 'community' ? 'active' : ''} aria-pressed={activePageView === 'community'} aria-controls="author-community" onClick={() => navigatePageSection('community')}>
                {isWebsitePage ? <><FileText size={16} aria-hidden="true" /> {selectedPost ? 'Bài viết & bình luận' : 'Bài viết'} <span>{pagePosts.length}</span></> : <><MessagesSquare size={16} aria-hidden="true" /> Thảo luận</>}
              </button>
              <button type="button" className={activePageView === 'comments' ? 'active' : ''} aria-pressed={activePageView === 'comments'} aria-controls="author-comments" onClick={() => navigatePageSection('comments')}>
                <Clock3 size={16} aria-hidden="true" /> Bình luận của tôi <span>{pageComments.length}</span>
              </button>
            </nav>

            <div className="author-page-view workspace-reveal" key={`${selectedPageId}-${activePageView}-${selectedPostId}`}>
              {activePageView === 'community' && isWebsitePage && !selectedPost && (
                <section className="author-comments author-page-view-panel" id="author-community" aria-labelledby="author-community-title">
                  <div className="author-section-title">
                    <div>
                      <h2 id="author-community-title">Bài viết trên {selectedPage?.name}</h2>
                      <p>Hãy chọn một bài viết bên dưới để đọc nội dung và gửi bình luận.</p>
                    </div>
                    <button type="button" className="author-refresh" disabled={postsLoading} onClick={() => setPostsReload((value) => value + 1)}>
                      <RefreshCw size={14} aria-hidden="true" /> Làm mới
                    </button>
                  </div>
                  {postsLoading ? (
                    <div className="author-empty" role="status">Đang tải danh sách bài viết…</div>
                  ) : postsError ? (
                    <div className="author-empty" role="status"><strong>Chưa tải được bài viết</strong><p>{postsError}</p></div>
                  ) : pagePosts.length === 0 ? (
                    <div className="author-empty">
                      <span className="author-empty-icon"><FileText size={18} /></span>
                      <strong>Page này chưa có bài viết nào</strong>
                      <p>Bạn chỉ có thể bình luận sau khi Admin hoặc Moderator đăng bài viết trên Page Website này.</p>
                    </div>
                  ) : (
                    <div className="author-post-list">
                      {pagePosts.map((post) => (
                        <article className="author-post-select-card" key={post.post_id}>
                          <div className="author-comment-meta">
                            <strong>{post.author_name} · Quản lý Page</strong>
                            <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString('vi-VN')}</time>
                          </div>
                          <h3>{postDisplayTitle(post)}</h3>
                          <p className="author-post-select-preview">{postPreviewText(post.body)}</p>
                          <div className="author-post-select-footer">
                            <span className="page-post-comment-count">
                              <MessageCircle size={13} aria-hidden="true" /> {post.comment_count ?? 0} bình luận
                            </span>
                            <button type="button" className="author-page-join" onClick={() => openPost(post.post_id)}>
                              Xem &amp; bình luận
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {activePageView === 'community' && isWebsitePage && selectedPost && (
                <section className="author-comments author-page-view-panel" id="author-community" aria-labelledby="author-community-title">
                  <div className="author-selected-post-bar">
                    <button type="button" className="author-back-posts" onClick={() => { setSelectedPostId(''); setComposerOpen(false); updateAuthorHash('author-community', selectedPageId, ''); }}>
                      <ArrowLeft size={15} aria-hidden="true" /> Quay lại danh sách bài viết
                    </button>
                    <button type="button" className="author-refresh" disabled={publishedLoading} onClick={() => { setPublishedReload((value) => value + 1); setPostsReload((value) => value + 1); }}>
                      <RefreshCw size={14} aria-hidden="true" /> Làm mới
                    </button>
                  </div>

                  <article className="author-selected-post-detail" aria-label="Bài viết đang chọn">
                    <span className="author-selected-post-eyebrow">BÀI VIẾT ĐANG CHỌN</span>
                    <h2 id="author-community-title">{postDisplayTitle(selectedPost)}</h2>
                    <div className="author-comment-meta">
                      <strong>{selectedPost.author_name} · Quản lý Page</strong>
                      <time dateTime={selectedPost.created_at}>{new Date(selectedPost.created_at).toLocaleString('vi-VN')}</time>
                    </div>
                    <p className="author-comment-body page-post-body">{selectedPost.body}</p>
                  </article>

                  <form className="author-inline-comment-form" id="author-compose" onSubmit={(event) => void submitComment(event)}>
                    <label htmlFor="author-comment">Bình luận cho bài viết này</label>
                    <textarea
                      ref={commentInputRef}
                      id="author-comment"
                      value={body}
                      onChange={(event) => setBody(event.target.value)}
                      maxLength={5000}
                      rows={3}
                      required
                      placeholder={`Viết bình luận cho bài viết “${postDisplayTitle(selectedPost)}”…`}
                    />
                    <div className="author-form-footer">
                      <span>{body.length}/5000</span>
                      <div>
                        <button type="submit" disabled={posting || !body.trim() || !selectedPostId}>
                          <Send size={15} /> {posting ? 'Đang gửi…' : 'Gửi bình luận'}
                        </button>
                      </div>
                    </div>
                  </form>

                  <div className="author-post-discussion-header">
                    <h3>Bình luận trong bài viết</h3>
                    <span>{showAllComments ? 'Tất cả bình luận đang hiển thị' : `${AUTHOR_DISCUSSION_PREVIEW_LIMIT} bình luận gần nhất`}</span>
                  </div>
                  {publishedLoading ? (
                    <div className="author-empty" role="status">Đang tải bình luận của bài viết…</div>
                  ) : publishedError ? (
                    <div className="author-empty" role="status"><strong>Chưa tải được bình luận</strong><p>{publishedError}</p></div>
                  ) : publishedComments.length === 0 ? (
                    <div className="author-empty">
                      <span className="author-empty-icon"><MessageCircle size={18} /></span>
                      <strong>Bài viết này chưa có bình luận nào</strong>
                      <p>Hãy là người đầu tiên chia sẻ ý kiến cho bài viết này.</p>
                    </div>
                  ) : (
                    <div className="author-comment-list">
                      {publishedComments.map((item) => (
                        <article className="author-comment-card author-community-card" key={item.comment_id}>
                          <div className="author-comment-meta">
                            <strong>{pageComments.some((own) => own.comment_id === item.comment_id) ? `${item.author} · Bạn` : item.author || 'Thành viên'}</strong>
                            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('vi-VN')}</time>
                          </div>
                          <p className="author-comment-body">{item.body}</p>
                        </article>
                      ))}
                    </div>
                  )}
                  {(hasMoreComments || showAllComments) && (
                    <div className="author-discussion-more">
                      <button type="button" className="author-refresh" aria-expanded={showAllComments} disabled={publishedLoading} onClick={() => setShowAllComments((current) => !current)}>
                        {showAllComments ? 'Thu gọn' : 'Hiện tất cả bình luận'}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {activePageView === 'community' && !isWebsitePage && <section className="author-comments author-page-view-panel" id="author-community" aria-labelledby="author-community-title">
                <div className="author-section-title"><div><h2 id="author-community-title">Thảo luận của Page</h2><p>{showAllComments ? 'Tất cả bình luận đang hiển thị' : `${AUTHOR_DISCUSSION_PREVIEW_LIMIT} bình luận gần nhất`} · {selectedPage?.name}</p></div><button type="button" className="author-refresh" aria-label="Làm mới thảo luận Page" title="Làm mới thảo luận Page" disabled={!selectedPageId || publishedLoading} onClick={() => setPublishedReload((value) => value + 1)}><RefreshCw size={14} aria-hidden="true" /> Làm mới</button></div>
                {composerOpen && <form className="author-inline-comment-form" id="author-compose" onSubmit={(event) => void submitComment(event)}>
                  <label htmlFor="author-comment">Nội dung bình luận</label>
                  <textarea ref={commentInputRef} id="author-comment" value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={3} required placeholder={`Viết bình luận cho ${selectedPage?.name ?? 'Page'}…`} />
                  <div className="author-form-footer"><span>{body.length}/5000</span><div><button type="button" className="author-compose-cancel" onClick={() => navigatePageSection('community')}>Hủy</button><button type="submit" disabled={posting || !body.trim() || !selectedPageId}><Send size={15} /> {posting ? 'Đang gửi…' : 'Gửi bình luận'}</button></div></div>
                </form>}
                {publishedLoading ? <div className="author-empty" role="status">Đang tải bình luận đã đăng…</div> : publishedError ? <div className="author-empty" role="status"><strong>Chưa tải được thảo luận</strong><p>{publishedError}</p></div> : publishedComments.length === 0 ? <div className="author-empty"><span className="author-empty-icon"><MessageCircle size={18} /></span><strong>Page chưa có bình luận được hiển thị</strong><p>Hãy bắt đầu cuộc thảo luận.</p></div> : <div className="author-comment-list">{publishedComments.map((item) => <article className="author-comment-card author-community-card" key={item.comment_id}><div className="author-comment-meta"><strong>{pageComments.some((own) => own.comment_id === item.comment_id) ? `${item.author} · Bạn` : item.author || 'Thành viên'}</strong><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('vi-VN')}</time></div><p className="author-comment-body">{item.body}</p></article>)}</div>}
                {(hasMoreComments || showAllComments) && <div className="author-discussion-more"><button type="button" className="author-refresh" aria-expanded={showAllComments} disabled={publishedLoading} onClick={() => setShowAllComments((current) => !current)}>{showAllComments ? 'Thu gọn' : 'Hiện tất cả bình luận'}</button></div>}
              </section>}

              {activePageView === 'comments' && <div className="author-my-comments-view">
                <section className="author-stats" aria-label="Thống kê bình luận">
                  <div><span className="author-stat-icon"><MessageCircle size={17} /></span><strong>{pageComments.length}</strong><small>Bình luận của tôi</small></div>
                  <div><span className="author-stat-icon waiting"><Clock3 size={17} /></span><strong>{pending.length}</strong><small>Đang chờ xử lý</small></div>
                  <div><span className="author-stat-icon done"><Check size={17} /></span><strong>{processed.length}</strong><small>Đã xử lý</small></div>
                </section>
                <section className="author-comments author-page-view-panel" id="author-comments" aria-labelledby="author-comments-title">
                  <div className="author-section-title"><div><h2 id="author-comments-title">Bình luận của tôi</h2><p>Trạng thái bình luận của bạn trên {selectedPage?.name}.</p></div><button type="button" className="author-refresh" onClick={() => void refreshComments()}>Làm mới</button></div>
                  <div className="author-tabs" role="group" aria-label="Lọc bình luận theo trạng thái">
                    <button type="button" aria-pressed={activeBucket === 'pending'} className={activeBucket === 'pending' ? 'active' : ''} onClick={() => setActiveBucket('pending')}>Đang chờ <span>{pending.length}</span></button>
                    <button type="button" aria-pressed={activeBucket === 'processed'} className={activeBucket === 'processed' ? 'active' : ''} onClick={() => setActiveBucket('processed')}>Đã xử lý <span>{processed.length}</span></button>
                  </div>
                  {loading ? <div className="author-empty">Đang tải bình luận…</div> : visible.length === 0 ? <div className="author-empty"><span className="author-empty-icon"><MessageCircle size={18} /></span><strong>{activeBucket === 'pending' ? 'Không có bình luận đang chờ' : 'Chưa có bình luận đã xử lý'}</strong><p>Bình luận của bạn trên Page đã chọn sẽ xuất hiện tại đây.</p></div> : <div className="author-comment-list">{visible.map((item) => <AuthorCommentCard key={item.comment_id} comment={item} onUpdated={() => void refreshComments()} onOpenPost={isWebsitePage && item.post_id && pagePosts.some((post) => post.post_id === item.post_id) ? () => openPost(item.post_id!) : undefined} />)}</div>}
                </section>
              </div>}
            </div>
          </>}
        </div>
      </main>
    </div>
  );
}

function AuthorCommentCard({ comment, onUpdated, onOpenPost }: { comment: AuthorComment; onUpdated: () => void; onOpenPost?: () => void }) {
  const [appealOpen, setAppealOpen] = useState(false);
  const [appealReason, setAppealReason] = useState('');
  const [appealSubmitting, setAppealSubmitting] = useState(false);
  const [appealNotice, setAppealNotice] = useState('');
  async function submitAppeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!appealReason.trim() || appealSubmitting) return;
    setAppealSubmitting(true); setAppealNotice('');
    try {
      const response = await apiFetch('/api/author/appeals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comment_id: comment.comment_id, reason: appealReason.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { setAppealNotice(payload.message || 'Chưa gửi được kháng nghị.'); return; }
      setAppealOpen(false); setAppealReason(''); setAppealNotice('Đã gửi kháng nghị. Admin sẽ phân công một Moderator khác xem lại.');
      onUpdated();
    } catch { setAppealNotice('Không kết nối được backend.'); }
    finally { setAppealSubmitting(false); }
  }
  return (
    <article className="author-comment-card">
      <div className="author-comment-meta"><strong>You · Author</strong><time>{new Date(comment.created_at).toLocaleString('vi-VN')}</time></div>
      {comment.post_id && (
        <div className="author-comment-post-ref">
          <span><FileText size={12} aria-hidden="true" /> Bài viết: <strong>{postDisplayTitle({ title: comment.post_title, body: comment.post_body })}</strong></span>
          {onOpenPost && <button type="button" onClick={onOpenPost}>Mở bài viết</button>}
        </div>
      )}
      <p className="author-comment-body">{comment.body}</p>
      <div className={`author-status status-${comment.status_key.toLowerCase()}`}><i />{comment.bucket === 'pending' ? 'Đang xem xét' : comment.status_key === 'HIDDEN' ? 'Bình luận đã bị ẩn' : 'Đã hiển thị'}</div>
      {comment.moderator_decision && <div className="author-moderator-result"><strong>Quyết định moderator: {comment.status_label}</strong>{comment.decision_explanation && !(comment.appeal_status === 'RESOLVED' && comment.appeal_explanation === comment.decision_explanation) && <p>{comment.decision_explanation}</p>}</div>}
      {comment.appeal_status && (
        <div className="author-appeal-status" role="status">
          <strong>
            {comment.appeal_status === 'RESOLVED'
              ? (comment.appeal_outcome === 'CancelledByBan' ? 'Kháng nghị đã đóng do bạn bị chặn khỏi Page'
                : comment.appeal_outcome === 'Approved' ? 'Kết quả kháng nghị: Đã khôi phục bình luận' : 'Kết quả kháng nghị: Giữ nguyên trạng thái ẩn')
              : comment.appeal_status === 'PENDING_ASSIGNMENT'
                ? 'Đã gửi kháng nghị · đang chờ Admin phân công'
                : 'Đã phân công Moderator xem lại'}
          </strong>
          <AppealProgress status={comment.appeal_status} closed={comment.appeal_outcome === 'CancelledByBan'} />
          {comment.appeal_status === 'RESOLVED' && comment.appeal_explanation && <p>{comment.appeal_explanation}</p>}
        </div>
      )}
      {comment.status_key === 'HIDDEN' && comment.moderator_decision && !comment.appeal_id && (
        <div className="author-appeal-actions">
          {appealOpen ? (
            <form className="workspace-reveal" aria-busy={appealSubmitting} onSubmit={(event) => void submitAppeal(event)}>
              <label htmlFor={`appeal-${comment.comment_id}`}>Vì sao bạn muốn kháng nghị quyết định này? (Mỗi bình luận chỉ được kháng nghị 1 lần)</label>
              <textarea id={`appeal-${comment.comment_id}`} value={appealReason} onChange={(event) => setAppealReason(event.target.value)} maxLength={2000} required placeholder="Nêu ngắn gọn ngữ cảnh hoặc lý do bạn cho rằng bình luận nên được khôi phục…" />
              <div><button type="button" onClick={() => setAppealOpen(false)}>Hủy</button><button type="submit" disabled={appealSubmitting || !appealReason.trim()}>{appealSubmitting ? 'Đang gửi…' : 'Gửi kháng nghị'}</button></div>
            </form>
          ) : (
            <button type="button" onClick={() => setAppealOpen(true)}>Kháng nghị quyết định</button>
          )}
          {appealNotice && <small role="status">{appealNotice}</small>}
        </div>
      )}
      {comment.appeal_id && appealNotice && <small className="author-appeal-note" role="status">{appealNotice}</small>}
    </article>
  );
}
