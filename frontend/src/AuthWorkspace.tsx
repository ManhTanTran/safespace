import { useEffect, useMemo, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Check, Clock3, Eye, EyeOff, Globe, LockKeyhole, LogOut, MessageCircle, RefreshCw, Send, ShieldCheck, Sun, Moon } from 'lucide-react';
import { PagePosts } from './PagePosts';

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
  role: 'author' | 'moderator' | 'community_admin';
  roles?: ('author' | 'moderator' | 'community_admin')[];
  memberships?: { page_id: string; page_name: string; platform: string; role: 'author' | 'moderator' | 'community_admin'; status: string; is_primary_moderator: number }[];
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
  reviewed_at: string | null;
  status_key: string;
  status_label: string;
  bucket: 'pending' | 'processed';
};

type PublishedPageComment = {
  comment_id: string;
  author: string;
  initials: string;
  body: string;
  source: string;
  created_at: string;
  published_time: string;
};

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
        body: JSON.stringify({ email, password, display_name: displayName }),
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
        <div className="auth-field"><label htmlFor="auth-email">Email</label><input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} placeholder="ten@example.com" /></div>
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

type AuthorSection = 'overview' | 'pages' | 'discovery' | 'posts' | 'compose' | 'community' | 'comments';

function authorSectionFromHash(): AuthorSection {
  switch (window.location.hash.slice(1)) {
    case 'author-compose': return 'compose';
    case 'author-comments': return 'comments';
    case 'author-community': return 'community';
    case 'author-page-posts': return 'posts';
    case 'author-pages': return 'pages';
    case 'author-discovery': return 'discovery';
    default: return 'overview';
  }
}

export function AuthorWorkspace({ user, onLogout, onSwitchRole }: AuthorWorkspaceProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [comments, setComments] = useState<AuthorComment[]>([]);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [activeBucket, setActiveBucket] = useState<'pending' | 'processed'>('pending');
  const [notice, setNotice] = useState('');
  const [pages, setPages] = useState<AccessiblePage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState('');
  const [joiningPageId, setJoiningPageId] = useState('');
  const [publishedComments, setPublishedComments] = useState<PublishedPageComment[]>([]);
  const [showAllComments, setShowAllComments] = useState(false);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [publishedLoading, setPublishedLoading] = useState(false);
  const [publishedError, setPublishedError] = useState('');
  const [publishedReload, setPublishedReload] = useState(0);
  const [activeSection, setActiveSection] = useState<AuthorSection>(authorSectionFromHash);

  useEffect(() => {
    setShowAllComments(false);
    setHasMoreComments(false);
  }, [selectedPageId]);

  useEffect(() => {
    const syncActiveSection = () => setActiveSection(authorSectionFromHash());
    window.addEventListener('hashchange', syncActiveSection);
    return () => window.removeEventListener('hashchange', syncActiveSection);
  }, []);

  useEffect(() => {
    const sections: [string, AuthorSection][] = [
      ['author-overview', 'overview'],
      ['author-pages', 'pages'],
      ['author-discovery', 'discovery'],
      ['author-page-posts', 'posts'],
      ['author-compose', 'compose'],
      ['author-comments', 'comments'],
      ['author-community', 'community'],
    ];
    const elements = sections.flatMap(([id, section]) => {
      const element = document.getElementById(id);
      return element ? [{ element, section }] : [];
    });
    if (!elements.length) return;
    const sectionById = new Map(elements.map(({ element, section }) => [element.id, section]));
    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((first, second) => first.boundingClientRect.top - second.boundingClientRect.top)[0];
      const section = visible ? sectionById.get(visible.target.id) : undefined;
      if (section) setActiveSection(section);
    }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });
    elements.forEach(({ element }) => observer.observe(element));
    return () => observer.disconnect();
  }, [selectedPageId, pages.length]);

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
      const pageResponse = await apiFetch('/api/pages');
      if (pageResponse.ok) {
        const pagePayload = await pageResponse.json();
        const nextPages: AccessiblePage[] = Array.isArray(pagePayload.items) ? pagePayload.items : [];
        setPages(nextPages);
        setSelectedPageId((current) => current && nextPages.some((page) => page.page_id === current && page.roles.includes('author')) ? current : '');
      }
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

  useEffect(() => {
    if (!selectedPageId) {
      setPublishedComments([]);
      setPublishedLoading(false);
      setPublishedError('');
      return;
    }
    let active = true;
    setPublishedComments([]);
    async function loadPublishedComments(isInitial = false) {
      if (active && isInitial) { setPublishedLoading(true); setPublishedError(''); }
      try {
        const response = await apiFetch(`/api/author/page-comments?page_id=${encodeURIComponent(selectedPageId)}&view=${showAllComments ? 'all' : 'recent'}`);
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Không tải được thảo luận của Page.');
        if (active) { setPublishedComments(Array.isArray(payload.items) ? payload.items : []); setHasMoreComments(Boolean(payload.has_more)); }
      } catch (error) {
        if (active) {
          setPublishedComments([]);
          setPublishedError(error instanceof Error ? error.message : 'Không tải được thảo luận của Page.');
        }
      } finally {
        if (active) setPublishedLoading(false);
      }
    }
    void loadPublishedComments(true);
    const timer = window.setInterval(() => void loadPublishedComments(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedPageId, publishedReload, showAllComments]);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    if (!cleanBody || posting || !selectedPageId) return;
    setPosting(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/author/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `author-${crypto.randomUUID()}` },
        body: JSON.stringify({ body: cleanBody, page_id: selectedPageId, time: new Date().toLocaleString('vi-VN') }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(payload.message || 'Backend chưa nhận bình luận. Vui lòng thử lại.');
        return;
      }
      setBody('');
      setActiveBucket('pending');
      setPublishedReload((value) => value + 1);
      await refreshComments();
      setNotice('Đã nhận bình luận. Bạn có thể theo dõi trạng thái tại Page này.');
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
        openPage(page.page_id);
        setNotice(`Đã tham gia ${page.name}. Page đã có trong tab gửi bình luận.`);
      } else {
        setNotice(`Đã gửi yêu cầu tham gia ${page.name}. Bạn có thể dùng Page sau khi được duyệt.`);
      }
    } catch {
      setNotice('Không kết nối được backend. Yêu cầu tham gia Page chưa được gửi.');
    } finally {
      setJoiningPageId('');
    }
  }

  function openPage(pageId: string) {
    setSelectedPageId(pageId);
    setActiveSection('posts');
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      document.getElementById('author-page-posts')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  }

  function showAllPages() {
    setSelectedPageId('');
    setActiveSection('pages');
    window.requestAnimationFrame(() => document.getElementById('author-pages')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  const pageComments = useMemo(() => comments.filter((item) => item.page_id === selectedPageId), [comments, selectedPageId]);
  const pending = useMemo(() => pageComments.filter((item) => item.bucket === 'pending'), [pageComments]);
  const processed = useMemo(() => pageComments.filter((item) => item.bucket === 'processed'), [pageComments]);
  const visible = activeBucket === 'pending' ? pending : processed;
  const joinedPages = useMemo(() => pages.filter((page) => page.roles.includes('author')), [pages]);
  const discoverablePages = useMemo(() => pages.filter((page) => !page.roles.includes('author')), [pages]);
  const initials = userInitials(user.display_name);
  const selectedPage = pages.find((page) => page.page_id === selectedPageId);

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
            <button type="button" className="author-nav author-nav-back" onClick={showAllPages}>← Tất cả Page</button>
            <div className="author-navigation-group-label">PAGE CỦA TÔI</div>
            <div className="author-page-switcher" role="group" aria-label="Chọn Page">
              {joinedPages.map((page) => <button type="button" key={page.page_id} className={`author-nav author-page-nav ${page.page_id === selectedPageId ? 'active' : ''}`} aria-current={page.page_id === selectedPageId ? 'page' : undefined} onClick={() => openPage(page.page_id)} title={page.name}><Globe size={16} /><span className="author-page-nav-copy"><strong>{page.name}</strong><small>{page.platform}</small></span></button>)}
            </div>
            <div className="author-navigation-group-label">TRONG PAGE NÀY</div>
            <a className={`author-nav ${activeSection === 'posts' ? 'active' : ''}`} href="#author-page-posts" aria-current={activeSection === 'posts' ? 'location' : undefined} onClick={() => setActiveSection('posts')}><MessageCircle size={17} /> Bài viết</a>
            <a className={`author-nav ${activeSection === 'community' ? 'active' : ''}`} href="#author-community" aria-current={activeSection === 'community' ? 'location' : undefined} onClick={() => setActiveSection('community')}><MessageCircle size={17} /> Thảo luận Page</a>
            <a className={`author-nav ${activeSection === 'compose' ? 'active' : ''}`} href="#author-compose" aria-current={activeSection === 'compose' ? 'location' : undefined} onClick={() => setActiveSection('compose')}><Send size={17} /> Gửi bình luận</a>
            <a className={`author-nav ${activeSection === 'comments' ? 'active' : ''}`} href="#author-comments" aria-current={activeSection === 'comments' ? 'location' : undefined} onClick={() => setActiveSection('comments')}><Clock3 size={17} /> Bình luận của tôi <span>{pending.length}</span></a>
          </>}
        </nav>
        <div className="author-profile"><div className="author-avatar">{initials}</div><div><strong>{user.display_name}</strong><small>Author · {user.email}</small></div><button type="button" aria-label="Đăng xuất" title="Đăng xuất" onClick={onLogout}><LogOut size={16} /></button></div>
      </aside>

      <main className="author-main" id="author-main">
        <header className="author-topbar"><div><span>SafeSpace</span><span className="author-breadcrumb">/ Author{selectedPage ? ` / ${selectedPage.name}` : ''}</span></div><div className="author-top-actions"><span className="author-online"><i /> {loading ? 'Đang kết nối' : 'Đã đồng bộ'}</span>{(user.roles?.length ?? 0) > 1 && <button type="button" className="author-role-switch" onClick={onSwitchRole}>Đổi vai trò</button>}<button type="button" className="author-theme-toggle" aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button><button type="button" className="author-mobile-logout" onClick={onLogout}><LogOut size={16} /> Đăng xuất</button></div></header>
        <div className="author-content">
          <section className="author-welcome" id="author-overview"><div className="author-eyebrow">KHU VỰC AUTHOR</div><h1>Chào {user.display_name}</h1><p>Gửi bình luận và theo dõi trạng thái kiểm duyệt tại đây.</p></section>
          {notice && <div className="author-notice" role="status">{notice}</div>}
          {!selectedPageId && <section className="author-page-discovery" id="author-pages" aria-labelledby="author-pages-title"><div className="author-page-discovery-heading"><div><h2 id="author-pages-title">Page của tôi</h2><p>Chọn một Page để xem bài viết, thảo luận và bình luận của bạn.</p></div></div><div className="author-page-directory">{joinedPages.map((page) => <article className="author-page-card" key={page.page_id}><div className="author-page-card-icon"><Globe size={18} /></div><div className="author-page-card-copy"><div className="author-page-card-title"><h3>{page.name}</h3><span>{page.platform}</span></div><p>Đã tham gia</p></div><button type="button" className="author-page-join" onClick={() => openPage(page.page_id)}>Mở Page</button></article>)}</div></section>}
          {selectedPageId && <button type="button" className="author-refresh author-back-pages" onClick={showAllPages}>← Tất cả Page</button>}
          <div className="ops-author-columns">
          <div className="ops-author-column">
          {selectedPageId && <><PagePosts pageId={selectedPageId} id="author-page-posts" /><section className="author-compose" id="author-compose" aria-labelledby="author-compose-title">
            <div className="author-section-title"><div><h2 id="author-compose-title">Gửi bình luận</h2><p>{selectedPage?.name}</p></div><MessageCircle size={18} /></div>
            {selectedPage && <div className="author-comment-panel" id="author-comment-panel">
              <form onSubmit={(event) => void submitComment(event)}>
                <label htmlFor="author-comment">Nội dung bình luận</label>
                <textarea id="author-comment" value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={4} required placeholder={`Viết bình luận cho ${selectedPage.name}…`} />
                <div className="author-form-footer"><span>{body.length}/5000</span><button type="submit" disabled={posting || !body.trim() || !selectedPageId}><Send size={15} /> {posting ? 'Đang gửi…' : 'Gửi bình luận'}</button></div>
              </form>
            </div>}
          </section></>}

          {!selectedPageId && discoverablePages.length > 0 && <section className="author-page-discovery" id="author-discovery" aria-labelledby="author-page-discovery-title">
            <div className="author-page-discovery-heading"><div><span className="author-eyebrow">THAM GIA CỘNG ĐỒNG</span><h2 id="author-page-discovery-title">Khám phá Page</h2><p>Chọn nơi bạn muốn tham gia. Page khóa cần người quản lý duyệt yêu cầu.</p></div><span className="author-page-count">{discoverablePages.length} Page</span></div>
            <div className="author-page-directory">{discoverablePages.map((page) => {
              const isPending = page.author_status === 'pending';
              const isBanned = page.author_status === 'banned';
              const isJoining = joiningPageId === page.page_id;
              return <article className="author-page-card" key={page.page_id}>
                <div className="author-page-card-icon" aria-hidden="true">{page.access_mode === 'open' ? <Globe size={18} /> : <LockKeyhole size={18} />}</div>
                <div className="author-page-card-copy"><div className="author-page-card-title"><h3>{page.name}</h3><span>{page.platform}</span></div><p>{page.access_mode === 'open' ? 'Page mở · Có thể tham gia ngay' : 'Page riêng tư · Cần được duyệt'}</p>
                  {isPending && <span className="author-page-pending"><Clock3 size={13} /> Đang chờ duyệt</span>}{isBanned && <span className="author-page-pending">Bạn đã bị chặn khỏi Page</span>}
                </div>
                <button type="button" className="author-page-join" disabled={Boolean(joiningPageId) || isPending || isBanned} onClick={() => void requestPageAccess(page)}>
                  {isBanned ? 'Đã bị chặn' : isPending ? <><Clock3 size={14} /> Đang chờ</> : isJoining ? 'Đang gửi…' : page.access_mode === 'open' ? 'Tham gia' : 'Gửi yêu cầu'}
                </button>
              </article>;
            })}</div>
          </section>}

          </div>
          {selectedPageId && <div className="ops-author-column">
          <section className="author-stats" aria-label="Thống kê bình luận">
            <div><span className="author-stat-icon"><MessageCircle size={17} /></span><strong>{pageComments.length}</strong><small>Bình luận của tôi</small></div>
            <div><span className="author-stat-icon waiting"><Clock3 size={17} /></span><strong>{pending.length}</strong><small>Đang chờ xử lý</small></div>
            <div><span className="author-stat-icon done"><Check size={17} /></span><strong>{processed.length}</strong><small>Đã xử lý</small></div>
          </section>

          <section className="author-comments" id="author-comments" aria-labelledby="author-comments-title">
            <div className="author-section-title"><div><h2 id="author-comments-title">Bình luận của tôi</h2><p>{selectedPage ? `Trạng thái bình luận của bạn trên ${selectedPage.name}.` : 'Chọn Page để xem bình luận của bạn.'}</p></div><button type="button" className="author-refresh" onClick={() => void refreshComments()}>Làm mới</button></div>
            <div className="author-tabs" role="group" aria-label="Lọc bình luận theo trạng thái">
              <button type="button" aria-pressed={activeBucket === 'pending'} className={activeBucket === 'pending' ? 'active' : ''} onClick={() => setActiveBucket('pending')}>Đang chờ <span>{pending.length}</span></button>
              <button type="button" aria-pressed={activeBucket === 'processed'} className={activeBucket === 'processed' ? 'active' : ''} onClick={() => setActiveBucket('processed')}>Đã xử lý <span>{processed.length}</span></button>
            </div>
            {loading ? <div className="author-empty">Đang tải bình luận…</div> : visible.length === 0 ? <div className="author-empty"><span className="author-empty-icon"><MessageCircle size={18} /></span><strong>{activeBucket === 'pending' ? 'Không có bình luận đang chờ' : 'Chưa có bình luận đã xử lý'}</strong><p>Bình luận của bạn trên Page đã chọn sẽ xuất hiện tại đây.</p></div> : <div className="author-comment-list">{visible.map((item) => <AuthorCommentCard key={item.comment_id} comment={item} onUpdated={() => void refreshComments()} />)}</div>}
          </section>
          <section className="author-comments" id="author-community" aria-labelledby="author-community-title">
            <div className="author-section-title"><div><h2 id="author-community-title">Thảo luận của Page</h2><p>{showAllComments ? 'Tất cả bình luận đang hiển thị' : '10 bình luận gần nhất'} · {selectedPage?.name}</p></div><button type="button" className="author-refresh" aria-label="Làm mới thảo luận Page" title="Làm mới thảo luận Page" disabled={!selectedPageId || publishedLoading} onClick={() => setPublishedReload((value) => value + 1)}><RefreshCw size={14} aria-hidden="true" /> Làm mới</button></div>
            {publishedLoading ? <div className="author-empty" role="status">Đang tải bình luận đã đăng…</div> : publishedError ? <div className="author-empty" role="status"><strong>Chưa tải được thảo luận</strong><p>{publishedError}</p></div> : publishedComments.length === 0 ? <div className="author-empty"><span className="author-empty-icon"><MessageCircle size={18} /></span><strong>{selectedPage ? 'Page chưa có bình luận được hiển thị' : 'Bạn chưa tham gia Page nào'}</strong><p>{selectedPage ? 'Hãy bắt đầu cuộc thảo luận.' : 'Tham gia một Page mở hoặc gửi yêu cầu tham gia Page khóa ở phần Khám phá Page.'}</p></div> : <div className="author-comment-list">{publishedComments.map((item) => <article className="author-comment-card author-community-card" key={item.comment_id}><div className="author-comment-meta"><strong>{pageComments.some((own) => own.comment_id === item.comment_id) ? `${item.author} · Bạn` : item.author || 'Thành viên'}</strong><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('vi-VN')}</time></div><p className="author-comment-body">{item.body}</p></article>)}</div>}
            {(hasMoreComments || showAllComments) && <div className="author-discussion-more"><button type="button" className="author-refresh" aria-expanded={showAllComments} disabled={publishedLoading} onClick={() => setShowAllComments((current) => !current)}>{showAllComments ? 'Thu gọn' : 'Hiện tất cả bình luận'}</button></div>}
          </section>

          </div>}
          </div>
        </div>
      </main>
    </div>
  );
}

function AuthorCommentCard({ comment, onUpdated }: { comment: AuthorComment; onUpdated: () => void }) {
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
      setAppealOpen(false); setAppealReason(''); setAppealNotice('Đã gửi kháng nghị; Community Admin sẽ phân công moderator khác xem lại.');
      onUpdated();
    } catch { setAppealNotice('Không kết nối được backend.'); }
    finally { setAppealSubmitting(false); }
  }
  return (
    <article className="author-comment-card">
      <div className="author-comment-meta"><strong>You · Author</strong><time>{new Date(comment.created_at).toLocaleString('vi-VN')}</time></div>
      <p className="author-comment-body">{comment.body}</p>
      <div className={`author-status status-${comment.status_key.toLowerCase()}`}><i />{comment.bucket === 'pending' ? 'Đang xem xét' : comment.status_key === 'HIDDEN' ? 'Bình luận đã bị ẩn' : 'Đã hiển thị'}</div>
      {comment.moderator_decision && <div className="author-moderator-result"><strong>Quyết định moderator: {comment.status_label}</strong>{comment.decision_explanation && <p>{comment.decision_explanation}</p>}</div>}
      {comment.appeal_status && <div className="author-appeal-status">{comment.appeal_status === 'PENDING_ASSIGNMENT' ? 'Đã gửi kháng nghị · chờ Admin phân công' : comment.appeal_status === 'ASSIGNED' ? 'Đang chờ moderator khác xem lại' : `Đã xem lại · ${comment.appeal_outcome ?? ''}`}</div>}
      {comment.moderator_decision && !comment.appeal_id && <div className="author-appeal-actions">{appealOpen ? <form onSubmit={(event) => void submitAppeal(event)}><label htmlFor={`appeal-${comment.comment_id}`}>Vì sao bạn muốn kháng nghị quyết định này?</label><textarea id={`appeal-${comment.comment_id}`} value={appealReason} onChange={(event) => setAppealReason(event.target.value)} maxLength={2000} required placeholder="Nêu ngắn gọn ngữ cảnh hoặc lý do bạn cho rằng quyết định cần được xem lại…" /><div><button type="button" onClick={() => setAppealOpen(false)}>Hủy</button><button type="submit" disabled={appealSubmitting || !appealReason.trim()}>{appealSubmitting ? 'Đang gửi…' : 'Gửi kháng nghị'}</button></div></form> : <button type="button" onClick={() => setAppealOpen(true)}>Kháng nghị quyết định</button>}{appealNotice && <small role="status">{appealNotice}</small>}</div>}
    </article>
  );
}
