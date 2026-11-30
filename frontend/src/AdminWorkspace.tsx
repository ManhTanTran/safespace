import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, FileUp, KeyRound, LayoutGrid, LogOut, Plus, Search, ShieldCheck, Sun, Moon, Trash2, Users, UserPlus, X } from 'lucide-react';
import { apiFetch, THEME_STORAGE_KEY, userInitials, type AuthUser } from './AuthWorkspace';
import { PagePosts } from './PagePosts';

type PageMember = { user_id: string; display_name: string; email: string; username?: string | null; role: string; status: string; is_primary_moderator: number };
type PageRequest = { request_id: string; user_id: string; display_name: string; email: string; created_at: string };
type PageAppeal = { appeal_id: string; author_user_id: string; comment_author: string; body: string; appeal_reason: string; original_decision: string; original_actor_id: string; assigned_to: string | null; assigned_name: string | null; status: 'PENDING_ASSIGNMENT' | 'ASSIGNED' };
type ManagedPage = { page_id: string; name: string; platform: string; external_id: string; policy_text: string; access_mode: 'open' | 'locked'; members: PageMember[]; requests: PageRequest[]; appeals: PageAppeal[] };
type AccountMembership = { page_id: string; page_name: string; platform: string; role: string; status: string; is_primary_moderator: number };
type Account = { user_id: string; display_name: string; email: string; username?: string | null; role: string; created_at: string; must_change_password: boolean; account_status: 'active' | 'pending' | 'no_access'; memberships: AccountMembership[] };
type AccountRoleGroup = 'community_admin' | 'moderator' | 'author';

const PLATFORM_LABELS: Record<string, string> = { youtube: 'YouTube', web: 'Website', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' };
const ROLE_LABELS: Record<string, string> = { author: 'Author', moderator: 'Moderator', community_admin: 'Community Admin' };
const ACCOUNT_ROLE_GROUPS: { role: AccountRoleGroup; title: string; note: string }[] = [
  { role: 'community_admin', title: 'Community Admin', note: 'Quản lý Page, thành viên và phân công Moderator.' },
  { role: 'moderator', title: 'Moderator', note: 'Kiểm duyệt bình luận trong các Page được phân công.' },
  { role: 'author', title: 'Author', note: 'Tham gia Page và gửi bình luận để hệ thống kiểm tra.' },
];

function accountRoleGroup(account: Account): AccountRoleGroup {
  const roles = new Set([account.role, ...account.memberships.map((membership) => membership.role)]);
  if (roles.has('community_admin')) return 'community_admin';
  if (roles.has('moderator')) return 'moderator';
  return 'author';
}

function hasModeratorRole(account: Account): boolean {
  return account.role === 'moderator' || account.memberships.some((membership) => membership.role === 'moderator' && membership.status === 'active');
}

function primaryPageCount(account: Account): number {
  return account.memberships.filter((membership) => membership.role === 'moderator' && membership.status === 'active' && Boolean(membership.is_primary_moderator)).length;
}

export function AdminWorkspace({ user, onLogout, onSwitchRole }: { user: AuthUser; onLogout: () => void; onSwitchRole: () => void }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [pages, setPages] = useState<ManagedPage[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState<'pages' | 'members'>('pages');
  const [accountGroupOpen, setAccountGroupOpen] = useState<Record<AccountRoleGroup, boolean>>({ community_admin: true, moderator: true, author: true });
  const [collapsedMemberPages, setCollapsedMemberPages] = useState<Record<string, boolean>>({});
  const [showCreatePage, setShowCreatePage] = useState(false);
  const [showCreateModerator, setShowCreateModerator] = useState(false);
  const [newModeratorPageId, setNewModeratorPageId] = useState('');
  const [pageSearch, setPageSearch] = useState('');
  const [pagePlatformFilter, setPagePlatformFilter] = useState('all');
  const [pageAccessFilter, setPageAccessFilter] = useState('all');
  const [memberPageFilter, setMemberPageFilter] = useState('all');
  const [expandedPageId, setExpandedPageId] = useState<string | null>(null);
  const [showAssignModerator, setShowAssignModerator] = useState(false);
  const [assignmentPageId, setAssignmentPageId] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [pageName, setPageName] = useState('');
  const [newPagePrimaryModeratorId, setNewPagePrimaryModeratorId] = useState('');
  const [newPolicyText, setNewPolicyText] = useState('');
  const [platform, setPlatform] = useState('web');
  const [externalId, setExternalId] = useState('');
  const [accessMode, setAccessMode] = useState<'open' | 'locked'>('open');
  const [creatingPage, setCreatingPage] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState('');
  const [assignPrimaryByPage, setAssignPrimaryByPage] = useState<Record<string, boolean>>({});
  const [newModeratorPrimary, setNewModeratorPrimary] = useState(false);
  const [moderatorName, setModeratorName] = useState('');
  const [provisioningPageId, setProvisioningPageId] = useState('');
  const [temporaryCredential, setTemporaryCredential] = useState<{ name: string; account: string; password: string } | null>(null);
  const [appealReviewers, setAppealReviewers] = useState<Record<string, string>>({});
  const [pagePolicyDrafts, setPagePolicyDrafts] = useState<Record<string, string>>({});
  const [pageSettingsDrafts, setPageSettingsDrafts] = useState<Record<string, { name: string; external_id: string; access_mode: 'open' | 'locked' }>>({});
  const [importProgress, setImportProgress] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    if (showAssignModerator) document.getElementById('moderator-assignment-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [showAssignModerator]);

  async function refresh(quiet = false) {
    if (!quiet) setLoading(true);
    try {
      const [pageResponse, accountResponse] = await Promise.all([apiFetch('/api/admin/pages'), apiFetch('/api/admin/users')]);
      if (pageResponse.status === 401 || accountResponse.status === 401) { onLogout(); return; }
      const [pagePayload, accountPayload] = await Promise.all([pageResponse.json(), accountResponse.json()]);
      if (!pageResponse.ok || !accountResponse.ok) throw new Error(pagePayload.message || accountPayload.message || 'Không tải được dữ liệu quản trị.');
      setPages(Array.isArray(pagePayload.items) ? pagePayload.items : []);
      const loadedPages: ManagedPage[] = Array.isArray(pagePayload.items) ? pagePayload.items : [];
      setPagePolicyDrafts((current) => Object.fromEntries(loadedPages.map((page) => [page.page_id, current[page.page_id] ?? page.policy_text ?? ''])));
      setPageSettingsDrafts((current) => Object.fromEntries(loadedPages.map((page) => [page.page_id, current[page.page_id] ?? { name: page.name, external_id: page.external_id, access_mode: page.access_mode }])));
      setNewModeratorPageId((current) => loadedPages.some((page) => page.page_id === current) ? current : loadedPages[0]?.page_id ?? '');
      setAssignmentPageId((current) => loadedPages.some((page) => page.page_id === current) ? current : loadedPages[0]?.page_id ?? '');
      setAccounts(Array.isArray(accountPayload.items) ? accountPayload.items : []);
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

  async function createPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creatingPage) return;
    setCreatingPage(true);
    try {
      const response = await apiFetch('/api/admin/pages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: pageName, platform, external_id: externalId, access_mode: accessMode, policy_text: newPolicyText, primary_moderator_id: newPagePrimaryModeratorId || null }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Chưa tạo được Page.');
      setPageName(''); setExternalId(''); setNewPolicyText(''); setAccessMode('open'); setNewPagePrimaryModeratorId('');
      setShowCreatePage(false);
      setNotice(`Đã tạo Page “${payload.page?.name ?? pageName}”.`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Chưa tạo được Page.');
    } finally {
      setCreatingPage(false);
    }
  }

  async function assignExisting(page: ManagedPage) {
    if (!selectedAccount) { setNotice('Chọn một tài khoản trước.'); return; }
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/members`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: selectedAccount, role: 'moderator', is_primary: Boolean(assignPrimaryByPage[page.page_id]) }),
    });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? 'Đã cập nhật quyền trên Page.'
      : response.status === 401 || response.status === 403
        ? (payload.message || 'Tài khoản này không có quyền truy cập.') + ' Có thể trình duyệt đang đăng nhập tài khoản khác ở tab khác. Hãy tải lại trang và đăng nhập lại bằng tài khoản Community Admin.'
        : payload.message || 'Không thể phân công tài khoản.');
    if (response.ok) {
      setAssignPrimaryByPage((current) => ({ ...current, [page.page_id]: false }));
      setSelectedAccount('');
      setShowAssignModerator(false);
      await refresh();
    }
  }

  async function submitModeratorAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const page = pages.find((item) => item.page_id === assignmentPageId);
    if (!page) { setNotice('Chọn Page để phân công Moderator.'); return; }
    await assignExisting(page);
  }

  async function savePolicy(page: ManagedPage) {
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/policy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policy_text: pagePolicyDrafts[page.page_id] ?? '' }),
    });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? `Đã lưu quy tắc cộng đồng cho ${page.name}. Lượt LLM mới sẽ được cung cấp quy tắc này để đối chiếu.` : payload.message || 'Không lưu được quy tắc Page.');
    if (response.ok) await refresh();
  }

  async function savePageSettings(page: ManagedPage) {
    const settings = pageSettingsDrafts[page.page_id] ?? page;
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/settings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings),
    });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? `Đã cập nhật Page “${settings.name}”.` : payload.message || 'Không cập nhật được Page.');
    if (response.ok) await refresh();
  }

  async function removeMember(page: ManagedPage, member: PageMember) {
    const confirmed = window.confirm(`Gỡ ${member.display_name} khỏi Page “${page.name}” với quyền ${ROLE_LABELS[member.role] ?? member.role}?`);
    if (!confirmed) return;
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/members/${encodeURIComponent(member.user_id)}/${encodeURIComponent(member.role)}`, { method: 'DELETE' });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? `Đã gỡ ${member.display_name} khỏi Page “${page.name}”.` : payload.message || 'Không gỡ được thành viên.');
    if (response.ok) await refresh();
  }

  async function importYoutubeCSV(page: ManagedPage, file: File) {
    try {
      const rows = parseYoutubeImportCSV(await file.text());
      if (!rows.length) throw new Error('CSV không có bình luận hợp lệ.');
      if (rows.length > 5000) throw new Error('Mỗi lượt chỉ nhận tối đa 5.000 dòng. Hãy chia file nhỏ hơn.');
      let queued = 0; let duplicates = 0; let failures = 0; let completed = 0;
      setImportProgress((current) => ({ ...current, [page.page_id]: `Đang nhập 0/${rows.length} bình luận…` }));
      for (let start = 0; start < rows.length; start += 20) {
        let pending = rows.slice(start, start + 20);
        let attempts = 0;
        while (pending.length && attempts < 45) {
          const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/youtube-import`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: pending }),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok && response.status !== 207) throw new Error(payload.message || 'Backend không nhận được file nhập.');
          const outcomes = Array.isArray(payload.items) ? payload.items : [];
          const retryRows: typeof pending = [];
          outcomes.forEach((item: { http_status?: number }, index: number) => {
            const status = Number(item.http_status ?? 500);
            if (status === 429) retryRows.push(pending[index]);
            else if (status >= 400) { failures += 1; completed += 1; }
            else {
              if (item && 'duplicate' in item && item.duplicate) duplicates += 1;
              else if (status === 200) duplicates += 1;
              else queued += 1;
              completed += 1;
            }
          });
          pending = retryRows;
          attempts += 1;
          setImportProgress((current) => ({ ...current, [page.page_id]: `Đã xử lý ${completed}/${rows.length} · ${queued} mới · ${duplicates} trùng${pending.length ? ' · đang đợi hàng chờ trống' : ''}` }));
          if (pending.length) await new Promise((resolve) => window.setTimeout(resolve, 1500));
        }
        if (pending.length) { failures += pending.length; completed += pending.length; }
      }
      setNotice(`Nhập YouTube hoàn tất: ${queued} bình luận mới, ${duplicates} bình luận trùng, ${failures} dòng lỗi.`);
      setImportProgress((current) => ({ ...current, [page.page_id]: '' }));
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không đọc được CSV YouTube.');
      setImportProgress((current) => ({ ...current, [page.page_id]: '' }));
    }
  }

  async function createModerator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const page = pages.find((item) => item.page_id === newModeratorPageId);
    if (!page) { setNotice('Chọn Page để phân công Moderator.'); return; }
    setProvisioningPageId(page.page_id);
    try {
      const response = await apiFetch('/api/admin/moderators', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: moderatorName, display_name: moderatorName, page_id: page.page_id, is_primary: newModeratorPrimary }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không tạo được tài khoản Moderator.');
      setTemporaryCredential({ name: payload.user.display_name, account: payload.user.username || payload.user.email, password: payload.temporary_password });
      setNewModeratorPrimary(false);
      setShowCreateModerator(false);
      setModeratorName(''); setNotice('Tài khoản đã tạo. Mật khẩu tạm chỉ hiện trong phiên này; hãy gửi riêng cho Moderator.');
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không tạo được tài khoản Moderator.');
    } finally {
      setProvisioningPageId('');
    }
  }

  async function decideRequest(page: ManagedPage, request: PageRequest, decision: 'approve' | 'reject') {
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/requests/${encodeURIComponent(request.request_id)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
    });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? `${decision === 'approve' ? 'Đã duyệt' : 'Đã từ chối'} yêu cầu của ${request.display_name}.` : payload.message || 'Không xử lý được yêu cầu.');
    if (response.ok) await refresh();
  }

  async function resetModeratorPassword(page: ManagedPage, member: PageMember) {
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/members/${encodeURIComponent(member.user_id)}/reset-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) { setNotice(payload.message || 'Không đặt lại được mật khẩu.'); return; }
    setTemporaryCredential({ name: member.display_name, account: member.username || member.email, password: payload.temporary_password });
    setNotice('Đã tạo mật khẩu tạm mới. Phiên đăng nhập cũ của tài khoản đã bị thu hồi.');
  }

  async function assignAppeal(page: ManagedPage, appeal: PageAppeal) {
    const moderatorId = appealReviewers[appeal.appeal_id] ?? '';
    if (!moderatorId) { setNotice('Chọn Moderator khác để xem lại kháng nghị.'); return; }
    const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/appeals/${encodeURIComponent(appeal.appeal_id)}/assign`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moderator_id: moderatorId }),
    });
    const payload = await response.json().catch(() => ({}));
    setNotice(response.ok ? 'Đã phân công Moderator độc lập xem lại kháng nghị.' : payload.message || 'Không phân công được kháng nghị.');
    if (response.ok) await refresh();
  }

  const assignedUserCount = new Set(pages.flatMap((page) => page.members.map((member) => member.user_id))).size;
  const pendingRequestCount = pages.reduce((total, page) => total + page.requests.length, 0);
  const unassignedAppealCount = pages.reduce((total, page) => total + page.appeals.filter((appeal) => appeal.status === 'PENDING_ASSIGNMENT').length, 0);
  const attentionCount = pendingRequestCount + unassignedAppealCount;
  const filteredAccounts = accounts.filter((account) => {
    const query = memberSearch.trim().toLocaleLowerCase();
    return !query || `${account.display_name} ${account.email} ${account.memberships.map((membership) => membership.page_name).join(' ')}`.toLocaleLowerCase().includes(query);
  });
  const groupedAccounts = ACCOUNT_ROLE_GROUPS.map((group) => ({
    ...group,
    accounts: filteredAccounts
      .filter((account) => accountRoleGroup(account) === group.role)
      .sort((a, b) => a.display_name.localeCompare(b.display_name, 'vi')),
  }));
  const allAccountGroupsExpanded = ACCOUNT_ROLE_GROUPS.every(({ role }) => accountGroupOpen[role]);
  function toggleAllAccountGroups() {
    const expanded = !allAccountGroupsExpanded;
    setAccountGroupOpen(Object.fromEntries(ACCOUNT_ROLE_GROUPS.map(({ role }) => [role, expanded])) as Record<AccountRoleGroup, boolean>);
  }
  const assignableModerators = accounts.filter(hasModeratorRole);
  const filteredPages = pages.filter((page) => {
    const query = pageSearch.trim().toLocaleLowerCase();
    const matchesQuery = !query || `${page.name} ${page.external_id} ${PLATFORM_LABELS[page.platform] ?? page.platform}`.toLocaleLowerCase().includes(query);
    return matchesQuery && (pagePlatformFilter === 'all' || page.platform === pagePlatformFilter) && (pageAccessFilter === 'all' || page.access_mode === pageAccessFilter);
  });

  function renderPageHeader(page: ManagedPage) {
    const expanded = !collapsedMemberPages[page.page_id];
    const visibleMemberCount = page.members.filter((member) => member.role !== 'community_admin').length;
    return <header className="managed-page-member-header"><div className={`managed-platform-icon ${page.platform}`}>{PLATFORM_LABELS[page.platform] ?? page.platform}</div><div><h2>{page.name}</h2><p>{PLATFORM_LABELS[page.platform] ?? page.platform}{page.external_id ? ` · ${page.external_id}` : ''} · {page.access_mode === 'open' ? 'Mở cho Author' : 'Yêu cầu duyệt'}</p></div><span className="managed-member-count">{visibleMemberCount} thành viên</span><span className="managed-page-visibility-indicator" aria-hidden="true">{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</span><button type="button" className="managed-page-header-hit-area" aria-expanded={expanded} aria-controls={`managed-members-${page.page_id}`} aria-label={`${expanded ? 'Thu gọn' : 'Mở'} ${page.name}, ${visibleMemberCount} thành viên`} onClick={() => setCollapsedMemberPages((current) => ({ ...current, [page.page_id]: !current[page.page_id] }))} /></header>;
  }

  function renderPageOverview(page: ManagedPage) {
    const expanded = expandedPageId === page.page_id;
    const pendingRequests = page.requests.length;
    const primaryModerator = page.members.find((member) => member.role === 'moderator' && member.status === 'active' && member.is_primary_moderator);
    return <article className={`page-management-item${expanded ? ' expanded' : ''}`} key={page.page_id}>
      <div className="page-management-row">
        <div className="page-management-primary">
          <div className={`managed-platform-icon ${page.platform}`}>{PLATFORM_LABELS[page.platform] ?? page.platform}</div>
          <div className="page-management-title"><strong>{page.name}</strong><small>{PLATFORM_LABELS[page.platform] ?? page.platform}{page.external_id ? ` · ${page.external_id}` : ''}</small><span className="ops-page-owner">{primaryModerator ? `Moderator chính · ${primaryModerator.display_name}` : 'Chưa có Moderator chính'}</span></div>
        </div>
        <span className={`page-access-badge ${page.access_mode}`}><span aria-hidden="true" />{page.access_mode === 'open' ? 'Mở' : 'Cần duyệt'}</span>
        <div className="page-table-metric"><strong>{page.members.length}</strong><span>Thành viên</span></div>
        <div className={`page-table-metric page-request-metric${pendingRequests ? ' has-pending' : ''}`}><strong>{pendingRequests}</strong><span>Yêu cầu</span></div>
        <span className={`page-policy-status${page.policy_text.trim() ? ' configured' : ''}`}>{page.policy_text.trim() ? 'Đã có quy tắc' : 'Chưa có quy tắc'}</span>
        <button type="button" className="page-config-button" aria-expanded={expanded} onClick={() => setExpandedPageId(expanded ? null : page.page_id)}>{expanded ? 'Thu gọn' : 'Mở cấu hình'}{expanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}</button>
      </div>
      {expanded && <div className="page-management-detail">
        <PagePosts pageId={page.page_id} canPublish />
        <div className="page-detail-facts">
          <div><span>Nguồn bình luận</span><strong>{page.platform === 'youtube' ? 'Nhập từ YouTube' : 'Đăng trực tiếp trên SafeSpace'}</strong><small>{page.platform === 'youtube' ? 'Quyết định được lưu tại SafeSpace; thao tác ẩn hoặc ban thực hiện thủ công trên YouTube.' : 'Bình luận chỉ nằm trong SafeSpace; chưa kết nối API để đăng, ẩn hoặc xóa trên nền tảng bên ngoài.'}</small></div>
          <div><span>Quyền truy cập</span><strong>{page.access_mode === 'open' ? 'Author tự tham gia' : 'Admin duyệt yêu cầu'}</strong><small>{pendingRequests} yêu cầu đang chờ xử lý.</small></div>
        </div>
        <form className="page-settings-editor" onSubmit={(event) => { event.preventDefault(); void savePageSettings(page); }}>
          <strong>Thông tin Page</strong>
          <label>Tên Page<input value={pageSettingsDrafts[page.page_id]?.name ?? page.name} onChange={(event) => setPageSettingsDrafts((current) => ({ ...current, [page.page_id]: { ...(current[page.page_id] ?? { name: page.name, external_id: page.external_id, access_mode: page.access_mode }), name: event.target.value } }))} required maxLength={100} /></label>
          {page.platform === 'youtube' && <label>Video ID YouTube<input value={pageSettingsDrafts[page.page_id]?.external_id ?? page.external_id} onChange={(event) => setPageSettingsDrafts((current) => ({ ...current, [page.page_id]: { ...(current[page.page_id] ?? { name: page.name, external_id: page.external_id, access_mode: page.access_mode }), external_id: event.target.value } }))} required maxLength={300} /></label>}
          <label>Quyền Author<select value={pageSettingsDrafts[page.page_id]?.access_mode ?? page.access_mode} onChange={(event) => setPageSettingsDrafts((current) => ({ ...current, [page.page_id]: { ...(current[page.page_id] ?? { name: page.name, external_id: page.external_id, access_mode: page.access_mode }), access_mode: event.target.value as 'open' | 'locked' } }))}><option value="open">Tự tham gia</option><option value="locked">Cần Admin duyệt</option></select></label>
          <button type="submit">Lưu thông tin Page</button>
        </form>
        {page.platform === 'youtube' && <section className="youtube-import-panel"><div><strong>Nhập bình luận ban đầu</strong><p>CSV cần có cột <code>comment_id</code> và <code>body</code>; có thể thêm <code>author</code>, <code>video_id</code>, <code>time</code>.</p><small>Mỗi file tối đa 5.000 dòng. Hệ thống gửi theo từng nhóm nhỏ và chờ chỗ trống trong model queue.</small></div><label className="youtube-import-button"><FileUp size={15} />{importProgress[page.page_id] ? 'Đang nhập…' : 'Chọn CSV'}<input type="file" accept=".csv,text/csv" disabled={Boolean(importProgress[page.page_id])} onChange={(event) => { const file = event.target.files?.[0]; if (file) void importYoutubeCSV(page, file); event.currentTarget.value = ''; }} /></label>{importProgress[page.page_id] && <p role="status">{importProgress[page.page_id]}</p>}</section>}
        <div className="page-policy-editor">
          <label htmlFor={`page-policy-${page.page_id}`}>Quy tắc cộng đồng</label>
          <textarea id={`page-policy-${page.page_id}`} value={pagePolicyDrafts[page.page_id] ?? ''} onChange={(event) => setPagePolicyDrafts((current) => ({ ...current, [page.page_id]: event.target.value }))} maxLength={10000} rows={3} placeholder="Thêm quy tắc để Moderator tham khảo…" />
          <small>LLM dùng quy tắc này làm ngữ cảnh và chỉ dẫn câu quy tắc khi tìm thấy câu phù hợp.</small>
          <div className="page-detail-actions"><button type="button" className="page-config-save" onClick={() => void savePolicy(page)}>Lưu quy tắc</button><button type="button" className="page-config-secondary" onClick={() => setActiveTab('members')}>Quản lý thành viên</button></div>
        </div>
      </div>}
    </article>;
  }

  function renderMemberManagement(page: ManagedPage) {
    const moderators = page.members.filter((member) => member.role === 'moderator');
    const members = page.members.filter((member) => member.role !== 'moderator' && member.role !== 'community_admin');
    const pageExpanded = !collapsedMemberPages[page.page_id];
    const renderMember = (member: PageMember) => <li key={`${member.user_id}-${member.role}`}>
      <span className="managed-member-avatar">{userInitials(member.display_name)}</span>
      <span className="managed-member-identity"><strong>{member.display_name}</strong><small>{member.username || member.email}</small></span>
      <span className="managed-member-meta">
        <span className={`managed-role managed-role-${member.role}${member.role === 'moderator' && member.status === 'active' && Boolean(member.is_primary_moderator) ? ' is-primary-moderator' : ''}`}>{ROLE_LABELS[member.role] ?? member.role}</span>
        <span className={`membership-status status-${member.status}`}>{member.status === 'active' ? 'Đang hoạt động' : member.status === 'pending' ? 'Chờ duyệt' : 'Từ chối'}</span>
      </span>
      <span className="managed-member-actions">
        {member.role !== 'community_admin' && <button className="remove-member-button" type="button" onClick={() => void removeMember(page, member)} aria-label={`Gỡ ${member.display_name} khỏi ${page.name}`} title={`Gỡ khỏi ${page.name}`}><Trash2 size={14} aria-hidden="true" /><span>Gỡ</span></button>}
      </span>
    </li>;
    return <article className={`managed-page-card member-management-card${pageExpanded ? '' : ' member-page-collapsed'}`} key={page.page_id}>
      {renderPageHeader(page)}
      <div className="managed-page-member-content" id={`managed-members-${page.page_id}`} hidden={!pageExpanded}>
      <div className="managed-page-columns">
        <section className="managed-page-members">
          <h3>Thành viên Page <span>{members.length}</span></h3>
          {members.length === 0 ? <p className="managed-muted">Chưa có thành viên nào trên Page.</p> : <ul className="managed-member-list">{members.map(renderMember)}</ul>}
        </section>
        <section className="managed-page-moderators" aria-label={`Moderator quản lý ${page.name}`}>
          <h3>Moderator quản lý <span>{moderators.length}</span></h3>
          {moderators.length === 0 ? <p className="managed-muted">Chưa có Moderator được phân công.</p> : <ul className="managed-member-list managed-moderator-list">{moderators.map(renderMember)}</ul>}
        </section>
      </div>
      {page.requests.length > 0 && <section className="page-access-requests"><h3>Yêu cầu tham gia <span>{page.requests.length}</span></h3>{page.requests.map((request) => <div className="page-request-row" key={request.request_id}><span><strong>{request.display_name}</strong><small>{request.email}</small></span><div><button type="button" onClick={() => void decideRequest(page, request, 'approve')}>Duyệt</button><button type="button" className="reject" onClick={() => void decideRequest(page, request, 'reject')}>Từ chối</button></div></div>)}</section>}
      {page.appeals.length > 0 && <section className="page-access-requests page-appeal-requests"><h3>Kháng nghị chờ xử lý <span>{page.appeals.length}</span></h3>{page.appeals.map((appeal) => {
        const eligible = page.members.filter((member) => member.role === 'moderator' && member.status === 'active' && member.user_id !== appeal.original_actor_id && member.user_id !== appeal.author_user_id);
        return <div className="page-request-row page-appeal-row" key={appeal.appeal_id}><span><strong>{appeal.comment_author} · quyết định ban đầu: {appeal.original_decision}</strong><small>{appeal.body}</small><small>Lý do kháng nghị: {appeal.appeal_reason}</small>{appeal.status === 'ASSIGNED' && <small>Đã giao cho {appeal.assigned_name ?? 'Moderator'} xem lại.</small>}</span>{appeal.status === 'PENDING_ASSIGNMENT' && <div>{eligible.length ? <><select aria-label="Chọn Moderator xem kháng nghị" value={appealReviewers[appeal.appeal_id] ?? ''} onChange={(event) => setAppealReviewers((current) => ({ ...current, [appeal.appeal_id]: event.target.value }))}><option value="">Chọn người xem lại…</option>{eligible.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select><button type="button" onClick={() => void assignAppeal(page, appeal)}>Phân công</button></> : <small>Chưa có Moderator khác. Hãy phân công thêm người vào Page.</small>}</div>}</div>;
      })}</section>}
      </div>
    </article>;
  }

  return (
    <div className="community-admin-shell ops-workspace">
      <aside className="community-admin-sidebar" aria-label="Điều hướng Community Admin">
        <div className="community-admin-brand"><span><ShieldCheck size={21} /></span><div><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div></div>
        <div className="community-admin-role">COMMUNITY ADMIN</div>
        <nav className="community-admin-nav" aria-label="Quản lý hệ thống" role="tablist" aria-orientation="vertical">
          <button type="button" role="tab" id="admin-tab-pages" aria-controls="admin-workspace-tab-panel" aria-selected={activeTab === 'pages'} tabIndex={activeTab === 'pages' ? 0 : -1} className={activeTab === 'pages' ? 'active' : ''} onClick={() => setActiveTab('pages')} onKeyDown={(event) => {
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const nextTab = event.key === 'Home' ? 'pages' : 'members';
            setActiveTab(nextTab);
            document.getElementById(`admin-tab-${nextTab}`)?.focus();
          }}><LayoutGrid size={17} /><span>Quản lý Page</span><small>{pages.length}</small></button>
          <button type="button" role="tab" id="admin-tab-members" aria-controls="admin-workspace-tab-panel" aria-selected={activeTab === 'members'} tabIndex={activeTab === 'members' ? 0 : -1} className={activeTab === 'members' ? 'active' : ''} onClick={() => setActiveTab('members')} onKeyDown={(event) => {
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const nextTab = event.key === 'End' ? 'members' : 'pages';
            setActiveTab(nextTab);
            document.getElementById(`admin-tab-${nextTab}`)?.focus();
          }}><Users size={17} /><span>Quản lý thành viên</span><small>{assignedUserCount}</small></button>
        </nav>
        <div className="community-admin-profile workspace-account-row"><div className="community-admin-avatar workspace-account-avatar">{userInitials(user.display_name)}</div><div className="workspace-account-copy"><strong>{user.display_name}</strong><small>Community Admin</small></div><button className="workspace-account-logout" type="button" onClick={onLogout} aria-label="Đăng xuất" title="Đăng xuất"><LogOut size={16} aria-hidden="true" /></button></div>
      </aside>
      <main className="community-admin-main">
        <header className="community-admin-topbar"><div><span>SafeSpace</span><strong>/ Community Admin</strong></div><div>{(user.roles?.length ?? 0) > 1 && <button type="button" className="community-admin-refresh" onClick={onSwitchRole}>Đổi vai trò</button>}<button type="button" className="community-admin-theme" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button><button type="button" className="community-admin-refresh" onClick={() => void refresh()}>Làm mới</button></div></header>
        <div className="community-admin-content">
          <div className="community-admin-heading">
            <div><span>QUẢN LÝ CỘNG ĐỒNG</span><h1>{activeTab === 'pages' ? 'Quản lý Page' : 'Quản lý thành viên'}</h1><p>{activeTab === 'pages' ? 'Tạo Page, xem nguồn dữ liệu và cập nhật quy tắc cộng đồng.' : 'Phân công vai trò trên từng Page, tạo Moderator và duyệt yêu cầu tham gia.'}</p></div>
            <div className="community-admin-heading-actions">
              <div className={`community-admin-count${activeTab === 'pages' ? ' community-admin-page-count' : ''}`}><strong>{activeTab === 'pages' ? pages.length : assignedUserCount}</strong><span>{activeTab === 'pages' ? 'Page đang quản lý' : 'Người có phân công'}</span></div>
              {activeTab === 'members' && <button type="button" className="community-admin-primary" aria-expanded={showCreateModerator} onClick={() => setShowCreateModerator((open) => !open)} disabled={pages.length === 0} title={pages.length === 0 ? 'Tạo Page trước khi tạo Moderator' : undefined}>
                {showCreateModerator ? <ChevronUp size={16} aria-hidden="true" /> : <UserPlus size={16} aria-hidden="true" />}
                {showCreateModerator ? 'Đóng form' : 'Tạo Moderator'}
              </button>}
              {activeTab === 'pages' && <button type="button" className="community-admin-primary community-admin-primary-page" aria-expanded={showCreatePage} onClick={() => setShowCreatePage((open) => !open)}>
                {showCreatePage ? <ChevronUp size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                {showCreatePage ? 'Thu gọn' : 'Tạo Page'}
              </button>}
            </div>
          </div>
          {activeTab === 'members' && showCreateModerator && <section className="community-admin-panel moderator-create-panel">
              <div className="community-admin-panel-heading"><div><h2>Tạo tài khoản Moderator</h2><p>Tạo tên đăng nhập, gán Page và cấp mật khẩu tạm 123456. Moderator phải đổi mật khẩu khi đăng nhập lần đầu.</p></div><UserPlus size={18} aria-hidden="true" /></div>
            <form className="create-moderator-form" onSubmit={(event) => void createModerator(event)}>
              <label className="managed-form-field">Tên tài khoản<input value={moderatorName} onChange={(event) => setModeratorName(event.target.value)} required minLength={3} maxLength={32} pattern="[A-Za-z0-9._-]{3,32}" title="Dùng 3–32 chữ, số, dấu chấm, gạch dưới hoặc gạch ngang." placeholder="Ví dụ: moderator1" /></label>
              <label className="managed-form-field">Page<select value={newModeratorPageId} onChange={(event) => setNewModeratorPageId(event.target.value)} required><option value="">Chọn Page…</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name}</option>)}</select></label>
              <label className="primary-toggle"><input type="checkbox" checked={newModeratorPrimary} onChange={(event) => setNewModeratorPrimary(event.target.checked)} /> Moderator chính</label>
              <button type="submit" disabled={provisioningPageId !== ''}><UserPlus size={14} aria-hidden="true" />{provisioningPageId ? 'Đang tạo…' : 'Tạo tài khoản'}</button>
            </form>
          </section>}
          <section className="ops-metrics" aria-label="Tổng quan các Page đang quản lý">
            <div><span><LayoutGrid size={16} /> Page quản lý</span><strong>{pages.length}</strong></div>
            <div><span><Users size={16} /> Người có phân công</span><strong>{assignedUserCount}</strong></div>
            <div><span><UserPlus size={16} /> Yêu cầu tham gia</span><strong>{pendingRequestCount}</strong></div>
            <div><span><ShieldCheck size={16} /> Kháng nghị chờ phân công</span><strong>{unassignedAppealCount}</strong></div>
          </section>
          {notice && <div className="community-admin-notice community-admin-toast" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Đóng thông báo"><X size={14} aria-hidden="true" /></button></div>}
          {temporaryCredential && <section className="temporary-credential"><KeyRound size={18} /><div><strong>Tài khoản Moderator: {temporaryCredential.name}</strong><p>Tên tài khoản: <code>{temporaryCredential.account}</code> · Mật khẩu tạm: <code>{temporaryCredential.password}</code></p><small>Moderator phải đổi mật khẩu ngay lần đăng nhập đầu tiên.</small></div><button type="button" onClick={() => setTemporaryCredential(null)} aria-label="Đóng"><Check size={16} /></button></section>}

          <section className="community-admin-tab-panel" id="admin-workspace-tab-panel" role="tabpanel" aria-labelledby={activeTab === 'pages' ? 'admin-tab-pages' : 'admin-tab-members'}>
          {attentionCount > 0 && <section className="admin-attention-banner" role="status"><AlertTriangle size={18} aria-hidden="true" /><div><strong>{attentionCount} việc cần xử lý</strong><p>{pendingRequestCount} yêu cầu tham gia · {unassignedAppealCount} kháng nghị chờ phân công. Danh sách tự cập nhật mỗi 15 giây.</p></div><button type="button" onClick={() => setActiveTab('members')}>Mở danh sách</button></section>}
          {activeTab === 'pages' ? <>
              {showCreatePage && <section className="community-admin-panel page-create-panel">
                <div className="community-admin-panel-heading"><div><h2>Tạo Page mới</h2><p>YouTube nhận bình luận nhập vào SafeSpace. Website, Facebook, Instagram và TikTok hiện là Page nội bộ, chưa kết nối API của nền tảng.</p></div><Plus size={18} /></div>
                <form className="create-page-form" onSubmit={(event) => void createPage(event)}>
                  <label>Tên Page<input value={pageName} onChange={(event) => setPageName(event.target.value)} required minLength={2} maxLength={100} placeholder="Ví dụ: SafeSpace Design" /></label>
                  <label>Nền tảng<select value={platform} onChange={(event) => setPlatform(event.target.value)}>{Object.entries(PLATFORM_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label>Video ID / URL YouTube{platform === 'youtube' ? ' · bắt buộc' : ' (nếu có)'}<input value={externalId} onChange={(event) => setExternalId(event.target.value)} maxLength={300} required={platform === 'youtube'} placeholder="Ví dụ: dQw4w9WgXcQ hoặc link video" /></label>
                  <label>Quyền truy cập<select value={accessMode} onChange={(event) => setAccessMode(event.target.value as 'open' | 'locked')}><option value="open">Mở · Author tự tham gia</option><option value="locked">Khóa · cần Admin duyệt</option></select></label>
                  <label>Moderator chính<select value={newPagePrimaryModeratorId} onChange={(event) => setNewPagePrimaryModeratorId(event.target.value)}><option value="">Chưa chọn · có thể phân công sau</option>{assignableModerators.map((account) => <option key={account.user_id} value={account.user_id}>{account.display_name} · chính ở {primaryPageCount(account)} Page</option>)}</select><small>Chọn người chịu trách nhiệm chính; có thể để trống và phân công sau.</small></label>
                  <label className="create-page-policy">Quy tắc cộng đồng (không bắt buộc)<textarea value={newPolicyText} onChange={(event) => setNewPolicyText(event.target.value)} maxLength={10000} rows={2} placeholder="Ghi nội quy Page để moderator tham khảo…" /></label>
                  <button type="submit" disabled={creatingPage}><Plus size={15} />{creatingPage ? 'Đang tạo…' : 'Tạo Page'}</button>
                </form>
              </section>}
              <div className="page-management-toolbar">
                <label className="page-management-search"><Search size={16} aria-hidden="true" /><input type="search" value={pageSearch} onChange={(event) => setPageSearch(event.target.value)} aria-label="Tìm Page" placeholder="Tìm theo tên Page hoặc ID nguồn…" /></label>
                <select value={pagePlatformFilter} onChange={(event) => setPagePlatformFilter(event.target.value)} aria-label="Lọc theo nền tảng"><option value="all">Tất cả nền tảng</option>{Object.entries(PLATFORM_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                <select value={pageAccessFilter} onChange={(event) => setPageAccessFilter(event.target.value)} aria-label="Lọc theo quyền truy cập"><option value="all">Mọi quyền truy cập</option><option value="open">Mở cho Author</option><option value="locked">Cần Admin duyệt</option></select>
              </div>
              <section className="page-management-table" aria-label="Danh sách Page">
                <div className="page-management-table-head" aria-hidden="true"><span>Page / Nguồn</span><span>Truy cập</span><span>Thành viên</span><span>Yêu cầu</span><span>Quy tắc</span><span></span></div>
                {loading ? <div className="community-admin-empty">Đang tải Page…</div> : pages.length === 0 ? <div className="community-admin-empty">Bạn chưa có Page nào. Chọn “Tạo Page” để bắt đầu.</div> : filteredPages.length === 0 ? <div className="page-filter-empty"><strong>Không tìm thấy Page phù hợp</strong><span>Thử từ khóa hoặc bộ lọc khác.</span><button type="button" onClick={() => { setPageSearch(''); setPagePlatformFilter('all'); setPageAccessFilter('all'); }}>Xóa bộ lọc</button></div> : filteredPages.map(renderPageOverview)}
              </section>
            </> : <section className="community-admin-member-list">
              <div className="member-management-toolbar"><div><strong>Danh sách tài khoản trong Page bạn quản lý</strong><span>Tài khoản được nhóm theo vai trò; trạng thái cho biết quyền truy cập hiện tại.</span></div><label className="page-management-search"><Search size={15} /><input type="search" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} aria-label="Tìm thành viên" placeholder="Tìm tên, email hoặc Page…" /></label></div>
              <section className="admin-account-directory" aria-label="Tài khoản thành viên">
                <div className="admin-account-row admin-account-header"><span>Tài khoản<ChevronDown className={allAccountGroupsExpanded ? 'expanded' : ''} size={14} aria-hidden="true" /></span><span>Trạng thái</span><span className="admin-account-actions-heading">Thao tác</span><button type="button" className="admin-account-header-hit-area" aria-expanded={allAccountGroupsExpanded} aria-label={`${allAccountGroupsExpanded ? 'Thu gọn' : 'Mở'} tất cả tài khoản`} onClick={toggleAllAccountGroups} /></div>
                {groupedAccounts.map((group) => group.accounts.length > 0 && <section className={`admin-account-group role-${group.role}`} key={group.role} aria-labelledby={`account-group-${group.role}`}>
                  <header className="admin-account-group-heading"><div><h3 id={`account-group-${group.role}`}><span>{group.title}</span><ChevronDown className={accountGroupOpen[group.role] ? 'expanded' : ''} size={15} aria-hidden="true" /></h3><p>{group.note}</p></div><span className="admin-account-group-count">{group.accounts.length}</span><button type="button" className="admin-account-group-hit-area" aria-expanded={accountGroupOpen[group.role]} aria-controls={`account-group-rows-${group.role}`} aria-label={`${accountGroupOpen[group.role] ? 'Thu gọn' : 'Mở'} danh sách ${group.title}, ${group.accounts.length} tài khoản`} onClick={() => setAccountGroupOpen((current) => ({ ...current, [group.role]: !current[group.role] }))} /></header>
                  <div className="admin-account-group-rows" id={`account-group-rows-${group.role}`} hidden={!accountGroupOpen[group.role]}>
                    {group.accounts.map((account) => {
                      const moderatorMembership = account.memberships.find((membership) => membership.role === 'moderator');
                      const page = moderatorMembership ? pages.find((item) => item.page_id === moderatorMembership.page_id) : undefined;
                      const member = page?.members.find((item) => item.user_id === account.user_id && item.role === 'moderator');
                      return <article className="admin-account-row" key={account.user_id}>
                        <span className="admin-account-identity"><strong>{account.display_name}</strong><small>{account.email}</small>{hasModeratorRole(account) && <small className="admin-primary-page-count">Moderator chính tại {primaryPageCount(account)} Page</small>}</span>
                        <span className={`admin-account-state state-${account.account_status}`}>{account.account_status === 'active' ? 'Đang hoạt động' : account.account_status === 'pending' ? 'Chờ duyệt' : 'Chưa có quyền Page'}</span>
                        <span className="admin-account-action">
                          {group.role === 'community_admin' && <button className="admin-account-assign-button" type="button" aria-expanded={showAssignModerator} aria-controls="moderator-assignment-panel" onClick={() => setShowAssignModerator((open) => !open)} disabled={pages.length === 0}>{showAssignModerator ? <ChevronUp size={14} aria-hidden="true" /> : <Users size={14} aria-hidden="true" />}<span>{showAssignModerator ? 'Đóng form' : 'Phân công Moderator'}</span></button>}
                          {page && member && <button className="reset-password-button" type="button" onClick={() => void resetModeratorPassword(page, member)} aria-label={`Đặt lại mật khẩu cho ${account.display_name}`}><KeyRound size={14} /><span>Đặt lại mật khẩu</span></button>}
                        </span>
                      </article>;
                    })}
                  </div>
                </section>)}
                {!filteredAccounts.length && <div className="community-admin-empty">Không tìm thấy tài khoản trong các Page đang quản lý.</div>}
              </section>
              {showAssignModerator && pages.length > 0 && <section className="community-admin-panel moderator-assignment-panel" id="moderator-assignment-panel">
                <div className="community-admin-panel-heading"><div><h2>Phân công Moderator</h2><p>Chọn Page và tài khoản Moderator.</p></div><button type="button" className="admin-account-assign-close" onClick={() => setShowAssignModerator(false)}><ChevronUp size={14} aria-hidden="true" />Thu gọn</button></div>
                <form className="moderator-assignment-form" onSubmit={(event) => void submitModeratorAssignment(event)}>
                  <label className="managed-form-field">Page<select required value={assignmentPageId} onChange={(event) => setAssignmentPageId(event.target.value)}><option value="">Chọn Page…</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name}</option>)}</select></label>
                  <label className="managed-form-field">Tài khoản Moderator<select required value={selectedAccount} onChange={(event) => setSelectedAccount(event.target.value)}><option value="">{assignableModerators.length > 0 ? 'Chọn tài khoản Moderator…' : 'Chưa có tài khoản phù hợp'}</option>{assignableModerators.map((account) => <option key={account.user_id} value={account.user_id}>{account.display_name} · chính ở {primaryPageCount(account)} Page</option>)}</select></label>
                  <label className="primary-toggle"><input type="checkbox" checked={Boolean(assignPrimaryByPage[assignmentPageId])} onChange={(event) => setAssignPrimaryByPage((current) => ({ ...current, [assignmentPageId]: event.target.checked }))} disabled={!assignmentPageId} /> Moderator chính</label>
                  <button type="submit" disabled={!assignmentPageId || assignableModerators.length === 0}><Users size={14} aria-hidden="true" /> Phân công</button>
                </form>
              </section>}
              <div className="member-management-toolbar member-page-filter-toolbar">
                <div><strong>Quản lý theo Page</strong><span>Xem thành viên và Moderator của từng Page.</span></div>
                <select className="member-page-filter-select" value={memberPageFilter} onChange={(event) => { const pageId = event.target.value; setMemberPageFilter(pageId); if (pageId !== 'all') setAssignmentPageId(pageId); }} aria-label="Lọc thành viên theo Page">
                  <option value="all">Tất cả Page</option>{pages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name}</option>)}
                </select>
              </div>
              {loading ? <div className="community-admin-empty">Đang tải thành viên…</div> : pages.length === 0 ? <div className="community-admin-empty">Tạo Page trước khi phân công thành viên.</div> : pages.filter((page) => memberPageFilter === 'all' || page.page_id === memberPageFilter).map(renderMemberManagement)}
            </section>}
            <p className="community-admin-footnote"><ShieldCheck size={14} /> Moderator chỉ thấy hàng đợi của các Page được phân công. Community Admin chỉ có quyền duyệt comment khi được gán thêm vai trò Moderator.</p>
          </section>
        </div>
      </main>
    </div>
  );
}

function parseYoutubeImportCSV(text: string): { comment_id: string; body: string; author?: string; video_id?: string; time?: string }[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (quoted) throw new Error('CSV có dấu ngoặc kép chưa được đóng.');
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  if (rows.length < 2) throw new Error('CSV cần có hàng tiêu đề và ít nhất một bình luận.');
  const normalize = (value: string) => value.replace(/^\uFEFF/, '').trim().toLocaleLowerCase().replace(/[\s_-]+/g, '');
  const headers = rows[0].map(normalize);
  const indexOf = (...names: string[]) => headers.findIndex((header) => names.includes(header));
  const idColumn = indexOf('commentid', 'id');
  const bodyColumn = indexOf('body', 'text', 'comment', 'commenttext');
  if (idColumn < 0 || bodyColumn < 0) throw new Error('CSV cần có cột comment_id (hoặc id) và body (hoặc text/comment).');
  const authorColumn = indexOf('author', 'username', 'commentauthor');
  const videoColumn = indexOf('videoid');
  const timeColumn = indexOf('time', 'publishedat', 'publishedtime', 'timestamp');
  return rows.slice(1).filter((values) => values.some((value) => value.trim())).map((values, index) => {
    const commentId = (values[idColumn] ?? '').trim();
    const body = (values[bodyColumn] ?? '').trim();
    if (!commentId || !body) throw new Error(`Dòng ${index + 2} thiếu comment_id hoặc nội dung.`);
    if (body.length > 5000) throw new Error(`Dòng ${index + 2} có nội dung vượt 5.000 ký tự.`);
    return {
      comment_id: commentId,
      body,
      author: authorColumn >= 0 ? values[authorColumn]?.trim() : undefined,
      video_id: videoColumn >= 0 ? values[videoColumn]?.trim() : undefined,
      time: timeColumn >= 0 ? values[timeColumn]?.trim() : undefined,
    };
  });
}
