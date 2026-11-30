import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, KeyRound, LogOut, Moon, Search, ShieldCheck, Sun, UserPlus, Users, X } from 'lucide-react';
import { apiFetch, THEME_STORAGE_KEY, userInitials, type AuthUser } from './AuthWorkspace';

type PageMembership = {
  page_id: string;
  page_name: string;
  platform: string;
  role: string;
  status: string;
  is_primary_moderator: number;
};
type ManagedPage = { page_id: string; name: string; platform: string };
type ModeratorAccount = {
  user_id: string;
  display_name: string;
  email: string;
  username?: string | null;
  role: string;
  account_status: 'active' | 'pending' | 'no_access';
  must_change_password: boolean;
  memberships: PageMembership[];
};

const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube',
  web: 'Website',
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
};

function moderatorMemberships(account: ModeratorAccount): PageMembership[] {
  return account.memberships.filter((membership) => membership.role === 'moderator');
}

function hasModeratorRole(account: ModeratorAccount): boolean {
  return account.role === 'moderator' || moderatorMemberships(account).length > 0;
}

function activePrimaryPageCount(account: ModeratorAccount): number {
  return moderatorMemberships(account).filter((membership) => membership.status === 'active' && Boolean(membership.is_primary_moderator)).length;
}

function moderatorState(account: ModeratorAccount): { label: string; className: string } {
  const memberships = moderatorMemberships(account);
  if (memberships.some((membership) => membership.status === 'active')) return { label: 'Đang hoạt động', className: 'is-active' };
  if (memberships.some((membership) => membership.status === 'pending')) return { label: 'Đang chờ', className: 'is-pending' };
  return { label: 'Chưa phân công', className: 'is-unassigned' };
}

export function AdminWorkspace({ user, onLogout, onSwitchRole }: { user: AuthUser; onLogout: () => void; onSwitchRole: () => void }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [pages, setPages] = useState<ManagedPage[]>([]);
  const [accounts, setAccounts] = useState<ModeratorAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [pageFilter, setPageFilter] = useState('all');
  const [showCreateModerator, setShowCreateModerator] = useState(false);
  const [showAssignment, setShowAssignment] = useState(false);
  const [createPageId, setCreatePageId] = useState('');
  const [assignmentPageId, setAssignmentPageId] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [createAsPrimary, setCreateAsPrimary] = useState(false);
  const [assignmentAsPrimary, setAssignmentAsPrimary] = useState(false);
  const [moderatorName, setModeratorName] = useState('');
  const [creatingModerator, setCreatingModerator] = useState(false);
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [resettingAccountId, setResettingAccountId] = useState('');
  const [temporaryCredential, setTemporaryCredential] = useState<{ name: string; account: string; password: string } | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (showCreateModerator) document.getElementById('create-moderator-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [showCreateModerator]);

  useEffect(() => {
    if (showAssignment) document.getElementById('moderator-assignment-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [showAssignment]);

  async function refresh(quiet = false) {
    if (!quiet) setLoading(true);
    try {
      const [pageResponse, accountResponse] = await Promise.all([apiFetch('/api/admin/pages'), apiFetch('/api/admin/users')]);
      if (pageResponse.status === 401 || accountResponse.status === 401) {
        onLogout();
        return;
      }
      const [pagePayload, accountPayload] = await Promise.all([pageResponse.json(), accountResponse.json()]);
      if (!pageResponse.ok || !accountResponse.ok) throw new Error(pagePayload.message || accountPayload.message || 'Không tải được danh sách Moderator.');
      const loadedPages: ManagedPage[] = Array.isArray(pagePayload.items) ? pagePayload.items : [];
      const loadedAccounts: ModeratorAccount[] = Array.isArray(accountPayload.items) ? accountPayload.items : [];
      setPages(loadedPages);
      setAccounts(loadedAccounts);
      setCreatePageId((current) => loadedPages.some((page) => page.page_id === current) ? current : loadedPages[0]?.page_id ?? '');
      setAssignmentPageId((current) => loadedPages.some((page) => page.page_id === current) ? current : loadedPages[0]?.page_id ?? '');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không kết nối được backend.');
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  async function createModerator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creatingModerator) return;
    if (!createPageId) {
      setNotice('Chọn Page để gán Moderator mới.');
      return;
    }
    setCreatingModerator(true);
    try {
      const response = await apiFetch('/api/admin/moderators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: moderatorName,
          display_name: moderatorName,
          page_id: createPageId,
          is_primary: createAsPrimary,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không tạo được tài khoản Moderator.');
      const newUser = payload.user || {};
      setTemporaryCredential({
        name: newUser.display_name || moderatorName,
        account: newUser.username || newUser.email || moderatorName,
        password: payload.temporary_password || '123456',
      });
      setShowCreateModerator(false);
      setModeratorName('');
      setCreateAsPrimary(false);
      setNotice('Đã tạo tài khoản. Mật khẩu tạm chỉ hiện trong phiên này; Moderator cần đổi mật khẩu khi đăng nhập lần đầu.');
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không tạo được tài khoản Moderator.');
    } finally {
      setCreatingModerator(false);
    }
  }

  async function assignModerator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignmentPageId || !selectedAccountId) {
      setNotice('Chọn Moderator và Page để lưu phân công.');
      return;
    }
    setSavingAssignment(true);
    try {
      const response = await apiFetch('/api/admin/pages/' + encodeURIComponent(assignmentPageId) + '/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: selectedAccountId, role: 'moderator', is_primary: assignmentAsPrimary }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không thể phân công Moderator.');
      setNotice('Đã cập nhật phân công Moderator.');
      setSelectedAccountId('');
      setAssignmentAsPrimary(false);
      setShowAssignment(false);
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không thể phân công Moderator.');
    } finally {
      setSavingAssignment(false);
    }
  }

  async function removeAssignment(pageId: string, account: ModeratorAccount, membership: PageMembership) {
    const confirmed = window.confirm('Gỡ ' + account.display_name + ' khỏi Page “' + membership.page_name + '”?');
    if (!confirmed) return;
    try {
      const response = await apiFetch(
        '/api/admin/pages/' + encodeURIComponent(pageId) + '/members/' + encodeURIComponent(account.user_id) + '/moderator',
        { method: 'DELETE' },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không gỡ được phân công.');
      setNotice('Đã gỡ Moderator khỏi Page “' + membership.page_name + '”.');
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không gỡ được phân công.');
    }
  }

  async function resetModeratorPassword(account: ModeratorAccount) {
    const membership = moderatorMemberships(account).find((item) =>
      item.status === 'active' && pages.some((page) => page.page_id === item.page_id),
    );
    if (!membership) {
      setNotice('Moderator cần có Page đang hoạt động để đặt lại mật khẩu.');
      return;
    }
    setResettingAccountId(account.user_id);
    try {
      const response = await apiFetch(
        '/api/admin/pages/' + encodeURIComponent(membership.page_id) + '/members/' + encodeURIComponent(account.user_id) + '/reset-password',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không đặt lại được mật khẩu.');
      setTemporaryCredential({
        name: account.display_name,
        account: account.username || account.email,
        password: payload.temporary_password,
      });
      setNotice('Đã tạo mật khẩu tạm mới. Mật khẩu chỉ hiển thị trong phiên này.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không đặt lại được mật khẩu.');
    } finally {
      setResettingAccountId('');
    }
  }

  function openAssignment(accountId = '') {
    setSelectedAccountId(accountId);
    setAssignmentAsPrimary(false);
    setShowAssignment(true);
  }

  const moderators = accounts
    .filter(hasModeratorRole)
    .sort((left, right) => left.display_name.localeCompare(right.display_name, 'vi'));
  const activeAssignmentCount = moderators.reduce(
    (count, account) => count + moderatorMemberships(account).filter((membership) => membership.status === 'active').length,
    0,
  );
  const filteredModerators = moderators.filter((account) => {
    const memberships = moderatorMemberships(account);
    const query = search.trim().toLocaleLowerCase();
    const matchesSearch = !query || [account.display_name, account.username || '', account.email, ...memberships.map((membership) => membership.page_name)]
      .join(' ').toLocaleLowerCase().includes(query);
    const matchesPage = pageFilter === 'all' || memberships.some((membership) => membership.page_id === pageFilter);
    return matchesSearch && matchesPage;
  });

  return (
    <div className="community-admin-shell ops-workspace moderator-admin-workspace">
      <aside className="community-admin-sidebar" aria-label="Điều hướng Community Admin">
        <div className="community-admin-brand"><span><ShieldCheck size={21} aria-hidden="true" /></span><div><strong>safe<span>space</span></strong><small>TRUST &amp; SAFETY</small></div></div>
        <div className="community-admin-role">COMMUNITY ADMIN</div>
        <nav className="community-admin-nav moderator-admin-nav" aria-label="Điều hướng">
          <a className="moderator-admin-nav-link active" href="/admin" aria-current="page">
            <Users size={17} aria-hidden="true" /><span>Quản lý Moderator</span><small>{moderators.length}</small>
          </a>
        </nav>
        <p className="moderator-admin-sidebar-note">Điều phối tài khoản và phạm vi phụ trách theo Page.</p>
        <div className="community-admin-profile workspace-account-row"><div className="community-admin-avatar workspace-account-avatar">{userInitials(user.display_name)}</div><div className="workspace-account-copy"><strong>{user.display_name}</strong><small>Community Admin</small></div><button className="workspace-account-logout" type="button" onClick={onLogout} aria-label="Đăng xuất" title="Đăng xuất"><LogOut size={16} aria-hidden="true" /></button></div>
      </aside>
      <main className="community-admin-main">
        <header className="community-admin-topbar">
          <div><span>SafeSpace</span><strong>/ Quản lý Moderator</strong></div>
          <div>
            {(user.roles?.length ?? 0) > 1 && <button type="button" className="community-admin-refresh" onClick={onSwitchRole}>Đổi vai trò</button>}
            <button type="button" className="community-admin-theme" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button>
            <button type="button" className="community-admin-refresh" onClick={() => void refresh()} disabled={loading}><span>{loading ? 'Đang tải…' : 'Làm mới'}</span></button>
          </div>
        </header>

        <div className="community-admin-content moderator-admin-content">
          <div className="community-admin-heading moderator-admin-heading">
            <div><span>COMMUNITY ADMIN</span><h1>Quản lý Moderator</h1><p>Tạo tài khoản, phân công Page và theo dõi phạm vi phụ trách.</p></div>
            <div className="moderator-admin-heading-actions">
              <button type="button" className="moderator-admin-secondary" aria-expanded={showAssignment} aria-controls="moderator-assignment-panel" onClick={() => showAssignment ? setShowAssignment(false) : openAssignment()} disabled={pages.length === 0 || moderators.length === 0}>
                <Users size={15} aria-hidden="true" />{showAssignment ? 'Đóng phân công' : 'Phân công có sẵn'}
              </button>
              <button type="button" className="community-admin-primary" aria-expanded={showCreateModerator} aria-controls="create-moderator-panel" onClick={() => setShowCreateModerator((open) => !open)}>
                <UserPlus size={15} aria-hidden="true" />{showCreateModerator ? 'Đóng biểu mẫu' : 'Tạo Moderator'}
              </button>
            </div>
          </div>

          <div className="moderator-admin-summary" aria-label="Tổng quan Moderator và Page">
            <div><strong>{moderators.length}</strong><span>Tài khoản Moderator</span></div>
            <div><strong>{activeAssignmentCount}</strong><span>Phân công đang hoạt động</span></div>
            <div><strong>{pages.length}</strong><span>Page có thể phân công</span></div>
          </div>

          <div className="moderator-admin-responsibility">
            <ShieldCheck size={17} aria-hidden="true" />
            <p><strong>Phạm vi công việc</strong> Page được đồng bộ từ pipeline. Moderator xử lý bình luận và quản lý Author trong các Page được giao.</p>
          </div>

          {notice && <div className="community-admin-notice moderator-admin-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Đóng thông báo"><X size={14} aria-hidden="true" /></button></div>}

          {temporaryCredential && <section className="moderator-credential" role="status" aria-label="Thông tin đăng nhập tạm">
            <div><strong>Tài khoản: {temporaryCredential.name}</strong><span>{temporaryCredential.account}</span><span>Mật khẩu tạm: <code>{temporaryCredential.password}</code></span><small>Gửi mật khẩu riêng cho Moderator. Mật khẩu chỉ hiển thị trong phiên hiện tại.</small></div>
            <button type="button" onClick={() => setTemporaryCredential(null)} aria-label="Ẩn thông tin đăng nhập"><Check size={16} aria-hidden="true" /></button>
          </section>}

          {showCreateModerator && <section className="community-admin-panel moderator-admin-panel" id="create-moderator-panel" aria-labelledby="create-moderator-title">
            <header className="moderator-admin-panel-heading"><div><h2 id="create-moderator-title">Tạo tài khoản Moderator</h2><p>Mật khẩu ban đầu là 123456; Moderator sẽ đổi mật khẩu ở lần đăng nhập đầu tiên.</p></div><button type="button" onClick={() => setShowCreateModerator(false)} aria-label="Đóng biểu mẫu"><X size={16} aria-hidden="true" /></button></header>
            {pages.length === 0 ? <div className="moderator-admin-empty-note"><AlertTriangle size={16} aria-hidden="true" /><span>Chưa có Page trong phạm vi phân công. Hãy đồng bộ Page từ pipeline trước.</span></div> : <form className="moderator-admin-form" onSubmit={(event) => void createModerator(event)}>
              <label>Tên tài khoản<input value={moderatorName} onChange={(event) => setModeratorName(event.target.value)} required minLength={3} maxLength={32} pattern="[A-Za-z0-9._-]{3,32}" title="Dùng 3–32 chữ, số, dấu chấm, gạch dưới hoặc gạch ngang." placeholder="Ví dụ: moderator1" autoComplete="off" /></label>
              <label>Page ban đầu<select value={createPageId} onChange={(event) => setCreatePageId(event.target.value)} required><option value="">Chọn Page…</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name} · {PLATFORM_LABELS[page.platform] || page.platform}</option>)}</select></label>
              <label className="moderator-admin-primary-toggle"><input type="checkbox" checked={createAsPrimary} onChange={(event) => setCreateAsPrimary(event.target.checked)} /> Đặt làm Moderator chính của Page</label>
              <button type="submit" disabled={creatingModerator || !createPageId}>{creatingModerator ? 'Đang tạo…' : 'Tạo tài khoản'}</button>
            </form>}
          </section>}

          {showAssignment && <section className="community-admin-panel moderator-admin-panel" id="moderator-assignment-panel" aria-labelledby="moderator-assignment-title">
            <header className="moderator-admin-panel-heading"><div><h2 id="moderator-assignment-title">Phân công Moderator</h2><p>Chọn tài khoản và Page cần phụ trách.</p></div><button type="button" onClick={() => setShowAssignment(false)} aria-label="Đóng biểu mẫu"><X size={16} aria-hidden="true" /></button></header>
            {pages.length === 0 || moderators.length === 0 ? <div className="moderator-admin-empty-note"><AlertTriangle size={16} aria-hidden="true" /><span>{pages.length === 0 ? 'Chưa có Page để phân công.' : 'Chưa có tài khoản Moderator để phân công.'}</span></div> : <form className="moderator-admin-form moderator-admin-assignment-form" onSubmit={(event) => void assignModerator(event)}>
              <label>Tài khoản Moderator<select value={selectedAccountId} onChange={(event) => setSelectedAccountId(event.target.value)} required><option value="">Chọn tài khoản…</option>{moderators.map((account) => <option key={account.user_id} value={account.user_id}>{account.display_name} · chính ở {activePrimaryPageCount(account)} Page</option>)}</select></label>
              <label>Page<select value={assignmentPageId} onChange={(event) => setAssignmentPageId(event.target.value)} required><option value="">Chọn Page…</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name} · {PLATFORM_LABELS[page.platform] || page.platform}</option>)}</select></label>
              <label className="moderator-admin-primary-toggle"><input type="checkbox" checked={assignmentAsPrimary} onChange={(event) => setAssignmentAsPrimary(event.target.checked)} /> Moderator chính của Page</label>
              <button type="submit" disabled={savingAssignment || !selectedAccountId || !assignmentPageId}>{savingAssignment ? 'Đang lưu…' : 'Lưu phân công'}</button>
            </form>}
          </section>}

          <section className="community-admin-panel moderator-admin-panel moderator-admin-directory" aria-labelledby="moderator-directory-title">
            <header className="moderator-admin-directory-heading">
              <div><h2 id="moderator-directory-title">Danh sách Moderator</h2><p>{filteredModerators.length} / {moderators.length} tài khoản</p></div>
              <div className="moderator-admin-filters">
                <label className="moderator-admin-search"><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Tìm Moderator" placeholder="Tìm tên tài khoản hoặc Page…" /></label>
                <select value={pageFilter} onChange={(event) => setPageFilter(event.target.value)} aria-label="Lọc Moderator theo Page"><option value="all">Tất cả Page</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name}</option>)}</select>
              </div>
            </header>

            {loading ? <div className="moderator-admin-empty" role="status">Đang tải tài khoản Moderator…</div>
              : filteredModerators.length === 0 ? <div className="moderator-admin-empty"><Users size={22} aria-hidden="true" /><strong>{moderators.length === 0 ? 'Chưa có tài khoản Moderator' : 'Không tìm thấy Moderator phù hợp'}</strong><span>{moderators.length === 0 ? 'Tạo tài khoản và gán Page để bắt đầu phân công.' : 'Thử từ khóa hoặc bộ lọc Page khác.'}</span></div>
                : <div className="moderator-admin-list">
                  {filteredModerators.map((account) => {
                    const memberships = moderatorMemberships(account).filter((membership) => pages.some((page) => page.page_id === membership.page_id));
                    const state = moderatorState(account);
                    const canResetPassword = memberships.some((membership) => membership.status === 'active');
                    return <article className="moderator-admin-row" key={account.user_id}>
                      <div className="moderator-admin-identity">
                        <span className="moderator-admin-avatar">{userInitials(account.display_name)}</span>
                        <span><strong>{account.display_name}</strong><small>{account.username || account.email}</small>{account.must_change_password && <small className="moderator-password-reminder">Cần đổi mật khẩu</small>}</span>
                      </div>
                      <div className="moderator-admin-assignments">
                        <span className="moderator-admin-assignment-label">Page phụ trách</span>
                        {memberships.length ? <div className="moderator-admin-page-tags">{memberships.map((membership) => <span className={'moderator-admin-page-tag' + (membership.status !== 'active' ? ' is-pending' : '')} key={membership.page_id}>
                          <span className="moderator-admin-page-name"><small>{PLATFORM_LABELS[membership.platform] || membership.platform}</small><strong>{membership.page_name}</strong>{Boolean(membership.is_primary_moderator) && membership.status === 'active' && <em>Chính</em>}</span>
                          <button type="button" onClick={() => void removeAssignment(membership.page_id, account, membership)} aria-label={'Gỡ ' + account.display_name + ' khỏi Page ' + membership.page_name} title={'Gỡ khỏi ' + membership.page_name}><X size={13} aria-hidden="true" /></button>
                        </span>)}</div> : <span className="moderator-admin-unassigned">Chưa được phân công vào Page</span>}
                      </div>
                      <span className={'moderator-admin-state ' + state.className}><i aria-hidden="true" />{state.label}</span>
                      <div className="moderator-admin-row-actions">
                        <button type="button" className="moderator-admin-assign-action" onClick={() => openAssignment(account.user_id)} disabled={pages.length === 0}><Users size={14} aria-hidden="true" />Phân công</button>
                        <button type="button" className="moderator-admin-reset-action" onClick={() => void resetModeratorPassword(account)} disabled={!canResetPassword || resettingAccountId === account.user_id} title={canResetPassword ? 'Tạo mật khẩu tạm mới' : 'Cần có Page đang hoạt động để đặt lại mật khẩu'}><KeyRound size={14} aria-hidden="true" />{resettingAccountId === account.user_id ? 'Đang đặt lại…' : 'Đặt lại mật khẩu'}</button>
                      </div>
                    </article>;
                  })}
                </div>}
          </section>

          <p className="moderator-admin-footer-note"><ShieldCheck size={14} aria-hidden="true" /> Moderator chỉ quản lý comment và Author trong Page được phân công.</p>
        </div>
      </main>
    </div>
  );
}
