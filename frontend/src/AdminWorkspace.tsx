import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Archive, Check, ChevronDown, FileText, Globe2, KeyRound, LockKeyhole, LogOut, Moon, Plus, RotateCcw, Scale, Search, ShieldCheck, Sun, Trash2, UserPlus, Users, X } from 'lucide-react';
import { apiFetch, THEME_STORAGE_KEY, userInitials, type AuthUser } from './AuthWorkspace';
import { PagePosts } from './PagePosts';
import { useWorkspaceTransition } from './useWorkspaceTransition';

type PageMembership = {
  user_id?: string;
  display_name?: string;
  page_id: string;
  page_name: string;
  platform: string;
  role: string;
  status: string;
  archived_at?: string | null;
};
type ManagedPage = {
  page_id: string;
  name: string;
  platform: string;
  external_id: string;
  policy_text: string;
  access_mode: 'open' | 'locked';
  archived_at?: string | null;
  members?: PageMembership[];
  requests?: { request_id: string; display_name: string; email: string }[];
  appeals?: {
    appeal_id: string; author_user_id: string; original_actor_id: string;
    status: string; comment_author: string; body: string; appeal_reason: string; assigned_name?: string;
  }[];
};
type PageSettings = Pick<ManagedPage, 'name' | 'external_id' | 'access_mode' | 'policy_text'>;
type PageDraft = { base: PageSettings; changes: Partial<PageSettings> };

function pageSettings(page: ManagedPage): PageSettings {
  const { name, external_id, access_mode, policy_text } = page;
  return { name, external_id, access_mode, policy_text };
}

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
const PAGE_CREATION_PLATFORMS = ['web', 'youtube'] as const;

function moderatorMemberships(account: ModeratorAccount): PageMembership[] {
  return account.memberships.filter((membership) => membership.role === 'moderator');
}

function hasModeratorRole(account: ModeratorAccount): boolean {
  return account.role === 'moderator' || moderatorMemberships(account).length > 0;
}

function activePageCount(account: ModeratorAccount): number {
  return moderatorMemberships(account).filter((membership) => membership.status === 'active' && !membership.archived_at).length;
}

function moderatorState(account: ModeratorAccount): { label: string; className: string } {
  const memberships = moderatorMemberships(account);
  if (memberships.some((membership) => membership.status === 'active' && !membership.archived_at)) return { label: 'Đang hoạt động', className: 'is-active' };
  if (memberships.some((membership) => membership.status === 'pending' && !membership.archived_at)) return { label: 'Đang chờ', className: 'is-pending' };
  if (memberships.some((membership) => membership.archived_at)) return { label: 'Page đã lưu trữ', className: 'is-archived' };
  return { label: 'Chưa phân công', className: 'is-unassigned' };
}

function PageReviewActions({ page, refresh }: { page: ManagedPage; refresh: () => Promise<void> }) {
  const [pendingAction, setPendingAction] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const requests = page.requests ?? [];
  const appeals = page.appeals ?? [];
  if (page.archived_at || (!requests.length && !appeals.length && !feedback)) return null;

  async function submit(path: string, body: Record<string, string>, success: string) {
    if (pendingAction) return;
    setPendingAction(path + (body.decision ?? ''));
    setFeedback(undefined);
    try {
      const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error((await response.json()).message || 'Chưa lưu được thay đổi.');
      setFeedback({ text: success });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Không kết nối được backend.', error: true });
    } finally {
      await refresh();
      setPendingAction('');
    }
  }

  return <div className="page-review-actions">
    {requests.length > 0 && <section className="page-review-section"><h3><UserPlus size={16} aria-hidden="true" /> Yêu cầu tham gia <span>{requests.length}</span></h3>
      {requests.map(request => <div className="page-review-row" key={request.request_id}>
        <div><strong>{request.display_name}</strong><small>{request.email}</small></div>
        <div className="page-review-buttons">{(['approve', 'reject'] as const).map(decision =>
          <button key={decision} type="button" disabled={Boolean(pendingAction)} className={`moderator-admin-secondary ${decision === 'approve' ? 'page-review-confirm' : ''}`}
            onClick={() => void submit(`requests/${encodeURIComponent(request.request_id)}`, { decision }, decision === 'approve' ? 'Đã chấp thuận yêu cầu tham gia.' : 'Đã từ chối yêu cầu tham gia.')}>
            {pendingAction === `requests/${encodeURIComponent(request.request_id)}${decision}` ? 'Đang lưu…' : decision === 'approve' ? 'Chấp thuận' : 'Từ chối'}
          </button>)}</div>
      </div>)}</section>}
    {appeals.length > 0 && <section className="page-review-section"><h3><Scale size={16} aria-hidden="true" /> Kháng nghị <span>{appeals.length}</span></h3>{appeals.map(appeal => {
      const reviewers = page.members?.filter(member => member.role === 'moderator' && member.status === 'active'
        && member.user_id && member.user_id !== appeal.author_user_id && member.user_id !== appeal.original_actor_id) ?? [];
      const assigned = appeal.status === 'ASSIGNED';
      return <div className="page-review-row page-review-appeal" key={appeal.appeal_id}>
        <div className="page-review-copy">
          <div className="page-review-author"><strong>{appeal.comment_author}</strong><span className={`case-appeal-badge ${assigned ? 'is-approved' : 'is-pending'}`}>{assigned ? 'Đã phân công' : 'Chờ phân công'}</span></div>
          <details><summary>Xem bình luận gốc</summary><p>{appeal.body}</p></details>
          <p className="page-review-reason"><strong>Lý do kháng nghị</strong><span>{appeal.appeal_reason}</span></p>
        </div>
        {assigned ? <span className="page-review-assigned" role="status"><Check size={15} aria-hidden="true" /><span>Đã giao cho {appeal.assigned_name || 'Moderator'}</span></span>
          : reviewers.length === 0 ? <p className="case-appeal-self-note">Cần thêm một Moderator độc lập cho Page để xem lại.</p>
          : <form className="page-review-buttons" onSubmit={event => {
            event.preventDefault();
            const reviewer = String(new FormData(event.currentTarget).get('moderator_id') || '');
            if (reviewers.some(member => member.user_id === reviewer)) void submit(`appeals/${encodeURIComponent(appeal.appeal_id)}/assign`,
              { moderator_id: reviewer }, 'Đã phân công xem lại kháng nghị.');
          }}>
            <select name="moderator_id" aria-label={`Moderator xem lại kháng nghị của ${appeal.comment_author}`} defaultValue="" required disabled={Boolean(pendingAction)}>
              <option value="">Chọn Moderator xem lại…</option>
              {reviewers.map(member => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}
            </select>
            <button className="moderator-admin-secondary page-review-confirm" disabled={Boolean(pendingAction)}>
              {pendingAction === `appeals/${encodeURIComponent(appeal.appeal_id)}/assign` ? 'Đang phân công…' : 'Phân công'}
            </button>
          </form>}
      </div>;
    })}</section>}
    {feedback && <p className={`page-review-feedback workspace-reveal${feedback.error ? ' is-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
      {feedback.error ? <AlertTriangle size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}{feedback.text}
    </p>}
  </div>;
}

export function AdminWorkspace({ user, onLogout, onSwitchRole }: { user: AuthUser; onLogout: () => void; onSwitchRole: () => void }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [pages, setPages] = useState<ManagedPage[]>([]);
  const [accounts, setAccounts] = useState<ModeratorAccount[]>([]);
  const [activeSection, setActiveSection] = useState<'pages' | 'posts' | 'moderators'>('pages');
  const sectionMotion = useWorkspaceTransition(activeSection);
  const [selectedPostPageId, setSelectedPostPageId] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [pageFilter, setPageFilter] = useState('all');
  const [pageStatusFilter, setPageStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [showCreateModerator, setShowCreateModerator] = useState(false);
  const [showCreatePage, setShowCreatePage] = useState(false);
  const [expandedPageId, setExpandedPageId] = useState<string | null>(null);
  const [pageSearch, setPageSearch] = useState('');
  const [pageDrafts, setPageDrafts] = useState<Record<string, PageDraft>>({});
  const [pageName, setPageName] = useState('');
  const [platform, setPlatform] = useState<(typeof PAGE_CREATION_PLATFORMS)[number]>('web');
  const [externalId, setExternalId] = useState('');
  const [accessMode, setAccessMode] = useState<'open' | 'locked'>('open');
  const [newPolicyText, setNewPolicyText] = useState('');
  const [creatingPage, setCreatingPage] = useState(false);
  const [savingPageId, setSavingPageId] = useState('');
  const [archivingPageId, setArchivingPageId] = useState('');
  const [deletingPageId, setDeletingPageId] = useState('');
  const [showAssignment, setShowAssignment] = useState(false);
  const [createPageId, setCreatePageId] = useState('');
  const [assignmentPageId, setAssignmentPageId] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState('');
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
    if (showCreateModerator) document.getElementById('create-moderator-panel')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
  }, [showCreateModerator]);

  useEffect(() => {
    if (showAssignment) document.getElementById('moderator-assignment-panel')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
  }, [showAssignment]);

  const refreshSequence = useRef(0);
  const appliedRefresh = useRef(0);

  async function refresh(quiet = false) {
    const sequence = ++refreshSequence.current;
    if (!quiet) setLoading(true);
    try {
      const [pageResponse, accountResponse] = await Promise.all([apiFetch('/api/admin/pages'), apiFetch('/api/admin/users')]);
      if (sequence < appliedRefresh.current) return;
      if (pageResponse.status === 401 || accountResponse.status === 401) {
        onLogout();
        return;
      }
      const [pagePayload, accountPayload] = await Promise.all([pageResponse.json(), accountResponse.json()]);
      if (sequence < appliedRefresh.current) return;
      appliedRefresh.current = sequence;
      if (!pageResponse.ok || !accountResponse.ok) throw new Error(pagePayload.message || accountPayload.message || 'Không tải được danh sách Moderator.');
      const loadedPages: ManagedPage[] = Array.isArray(pagePayload.items) ? pagePayload.items : [];
      const loadedAccounts: ModeratorAccount[] = Array.isArray(accountPayload.items) ? accountPayload.items : [];
      setPages(loadedPages);
      setAccounts(loadedAccounts);
      const activeLoadedPages = loadedPages.filter((page) => !page.archived_at);
      setCreatePageId((current) => activeLoadedPages.some((page) => page.page_id === current) ? current : activeLoadedPages[0]?.page_id ?? '');
      setAssignmentPageId((current) => activeLoadedPages.some((page) => page.page_id === current) ? current : activeLoadedPages[0]?.page_id ?? '');
      const loadedWebPages = activeLoadedPages.filter((page) => page.platform === 'web');
      setSelectedPostPageId((current) => loadedWebPages.some((page) => page.page_id === current) ? current : loadedWebPages[0]?.page_id ?? '');
    } catch (error) {
      if (sequence >= appliedRefresh.current) {
        appliedRefresh.current = sequence;
        setNotice(error instanceof Error ? error.message : 'Không kết nối được backend.');
      }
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
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: pageName, platform, external_id: externalId, access_mode: accessMode, policy_text: newPolicyText }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Chưa tạo được Page.');
      setPageName('');
      setExternalId('');
      setNewPolicyText('');
      setPlatform('web');
      setAccessMode('open');
      setShowCreatePage(false);
      setNotice(`Đã tạo Page “${payload.page?.name ?? pageName}”.`);
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Chưa tạo được Page.');
    } finally {
      setCreatingPage(false);
    }
  }

  function editPage<K extends keyof PageSettings>(page: ManagedPage, field: K, value: PageSettings[K]) {
    setPageDrafts((current) => {
      const draft = current[page.page_id] ?? { base: pageSettings(page), changes: {} };
      const changes = { ...draft.changes, [field]: value };
      if (value === page[field]) delete changes[field];
      const base = field in draft.changes ? draft.base : { ...draft.base, [field]: page[field] };
      return { ...current, [page.page_id]: { base, changes } };
    });
  }

  function clearPageDraft(pageId: string) {
    setPageDrafts((current) => {
      const next = { ...current };
      delete next[pageId];
      return next;
    });
  }

  async function savePage(page: ManagedPage) {
    const draft = pageDrafts[page.page_id];
    if (!draft || savingPageId) return;
    const fields = Object.keys(draft.changes) as (keyof PageSettings)[];
    if (!fields.length) return;
    setSavingPageId(page.page_id);
    try {
      const expected = Object.fromEntries(fields.map((field) => [field, draft.base[field]]));
      const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: draft.changes, expected }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không cập nhật được thông tin Page.');
      clearPageDraft(page.page_id);
      setNotice(`Đã cập nhật Page “${payload.page?.name ?? page.name}”.`);
      setExpandedPageId((current) => current === page.page_id ? null : current);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không cập nhật được Page.');
    } finally {
      await refresh(true);
      setSavingPageId('');
    }
  }

  async function setPageArchived(page: ManagedPage, archived: boolean) {
    if (archivingPageId) return;
    if (archived && !window.confirm(`Lưu trữ Page “${page.name}”? Page sẽ tạm dừng nhận thành viên, bài viết và bình luận mới. Dữ liệu hiện có vẫn được giữ để khôi phục sau.`)) return;
    setArchivingPageId(page.page_id);
    try {
      const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không cập nhật được trạng thái Page.');
      setPageStatusFilter('all');
      setNotice(archived ? `Đã lưu trữ Page “${page.name}”.` : `Đã khôi phục Page “${page.name}”.`);
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không cập nhật được trạng thái Page.');
    } finally {
      setArchivingPageId('');
    }
  }

  async function deletePage(page: ManagedPage) {
    const confirmation = window.prompt(
      `Xóa vĩnh viễn Page “${page.name}” sẽ xóa bài viết, bình luận, quyết định, kháng nghị, lệnh cấm và phân công gắn với Page. Tài khoản người dùng vẫn được giữ.\n\nNhập chính xác tên Page để tiếp tục:`,
    );
    if (confirmation !== page.name) {
      if (confirmation !== null) setNotice('Tên Page không khớp; chưa xóa dữ liệu.');
      return;
    }
    setDeletingPageId(page.page_id);
    try {
      const response = await apiFetch(`/api/admin/pages/${encodeURIComponent(page.page_id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: `DELETE_PAGE:${page.page_id}`, confirm_page_name: page.name }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không xóa được Page.');
      setExpandedPageId(null);
      setPageStatusFilter('all');
      const deleted = payload.deleted ?? {};
      setNotice(`Đã xóa Page “${page.name}” cùng ${deleted.comments ?? 0} bình luận và ${deleted.posts ?? 0} bài viết.`);
      await refresh(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Không xóa được Page.');
    } finally {
      setDeletingPageId('');
    }
  }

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
        body: JSON.stringify({ user_id: selectedAccountId, role: 'moderator' }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || 'Không thể phân công Moderator.');
      setNotice('Đã cập nhật phân công Moderator.');
      setSelectedAccountId('');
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
      item.status === 'active' && !item.archived_at && pages.some((page) => page.page_id === item.page_id),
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
    setShowAssignment(true);
  }

  const moderators = accounts
    .filter(hasModeratorRole)
    .sort((left, right) => left.display_name.localeCompare(right.display_name, 'vi'));
  const activePages = pages.filter((page) => !page.archived_at);
  const archivedPages = pages.filter((page) => Boolean(page.archived_at));
  const activeAssignmentCount = moderators.reduce(
    (count, account) => count + moderatorMemberships(account).filter((membership) => membership.status === 'active' && !membership.archived_at).length,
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
  const filteredPages = pages.filter((page) => {
    const query = pageSearch.trim().toLocaleLowerCase();
    const matchesStatus = pageStatusFilter === 'all' || (pageStatusFilter === 'archived' ? Boolean(page.archived_at) : !page.archived_at);
    return matchesStatus && (!query || `${page.name} ${page.external_id ?? ''} ${PLATFORM_LABELS[page.platform] ?? page.platform}`.toLocaleLowerCase().includes(query));
  });
  const moderatorManagedPageCount = activePages.filter((page) => page.members?.some((member) => member.role === 'moderator' && member.status === 'active')).length;
  const webPages = activePages.filter((page) => page.platform === 'web');
  const selectedWebPage = webPages.find((page) => page.page_id === selectedPostPageId) ?? webPages[0] ?? null;

  function openPostsForPage(pageId: string) {
    setSelectedPostPageId(pageId);
    setActiveSection('posts');
  }

  return (
    <div className="community-admin-shell ops-workspace moderator-admin-workspace">
      <aside className="community-admin-sidebar" aria-label="Điều hướng Community Admin">
        <div className="community-admin-brand"><span><ShieldCheck size={21} aria-hidden="true" /></span><div><strong>safe<span>space</span></strong><small>TRUST &amp; SAFETY</small></div></div>
        <div className="community-admin-role">COMMUNITY ADMIN</div>
        <nav className="community-admin-nav moderator-admin-nav" aria-label="Điều hướng">
          <button type="button" className={`moderator-admin-nav-link${activeSection === 'pages' ? ' active' : ''}`} aria-current={activeSection === 'pages' ? 'page' : undefined} onClick={() => setActiveSection('pages')}>
            <Globe2 size={17} aria-hidden="true" /><span>Quản lý Page</span><small>{pages.length}</small>
          </button>
          <button type="button" className={`moderator-admin-nav-link${activeSection === 'posts' ? ' active' : ''}`} aria-current={activeSection === 'posts' ? 'page' : undefined} onClick={() => setActiveSection('posts')}>
            <FileText size={17} aria-hidden="true" /><span>Bài viết Website</span><small>{webPages.length}</small>
          </button>
          <button type="button" className={`moderator-admin-nav-link${activeSection === 'moderators' ? ' active' : ''}`} aria-current={activeSection === 'moderators' ? 'page' : undefined} onClick={() => setActiveSection('moderators')}>
            <Users size={17} aria-hidden="true" /><span>Quản lý Moderator</span><small>{moderators.length}</small>
          </button>
        </nav>
        <p className="moderator-admin-sidebar-note">Quản lý Page, đăng bài viết Website và phân công Moderator.</p>
        <div className="community-admin-profile workspace-account-row"><div className="community-admin-avatar workspace-account-avatar">{userInitials(user.display_name)}</div><div className="workspace-account-copy"><strong>{user.display_name}</strong><small>Community Admin</small></div><button className="workspace-account-logout" type="button" onClick={onLogout} aria-label="Đăng xuất" title="Đăng xuất"><LogOut size={16} aria-hidden="true" /></button></div>
      </aside>
      <main className="community-admin-main">
        <header className="community-admin-topbar">
          <div><span>SafeSpace</span><strong>/ {activeSection === 'pages' ? 'Quản lý Page' : activeSection === 'posts' ? 'Bài viết Website' : 'Quản lý Moderator'}</strong></div>
          <div>
            {(user.roles?.length ?? 0) > 1 && <button type="button" className="community-admin-refresh" onClick={onSwitchRole}>Đổi vai trò</button>}
            <button type="button" className="community-admin-theme" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}>{theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button>
            <button type="button" className="community-admin-refresh" onClick={() => void refresh()} disabled={loading}><span>{loading ? 'Đang tải…' : 'Làm mới'}</span></button>
          </div>
        </header>

        <div ref={sectionMotion} className="community-admin-content moderator-admin-content">
          <div className="community-admin-heading moderator-admin-heading">
            <div><span>COMMUNITY ADMIN</span><h1>{activeSection === 'pages' ? 'Quản lý Page' : activeSection === 'posts' ? 'Bài viết Website' : 'Quản lý Moderator'}</h1><p>{activeSection === 'pages' ? 'Tạo Page, cập nhật quyền truy cập và quy tắc cộng đồng.' : activeSection === 'posts' ? 'Đăng và xem bài viết cho các Page nền tảng Website bạn quản lý.' : 'Tạo tài khoản, phân công Page và theo dõi phạm vi phụ trách.'}</p></div>
            <div className="moderator-admin-heading-actions">
              {activeSection === 'pages' ? <button type="button" className="community-admin-primary" aria-expanded={showCreatePage} aria-controls="create-page-panel" onClick={() => setShowCreatePage((open) => !open)}>
                <Plus size={15} aria-hidden="true" />{showCreatePage ? 'Đóng biểu mẫu' : 'Tạo Page'}
              </button> : activeSection === 'posts' ? <button type="button" className="moderator-admin-secondary" onClick={() => { setPlatform('web'); setShowCreatePage(true); setActiveSection('pages'); }}>
                <Plus size={15} aria-hidden="true" />Tạo Page Website
              </button> : <>
                <button type="button" className="moderator-admin-secondary" aria-expanded={showAssignment} aria-controls="moderator-assignment-panel" onClick={() => showAssignment ? setShowAssignment(false) : openAssignment()} disabled={activePages.length === 0 || moderators.length === 0}>
                  <Users size={15} aria-hidden="true" />{showAssignment ? 'Đóng phân công' : 'Phân công có sẵn'}
                </button>
                <button type="button" className="community-admin-primary" aria-expanded={showCreateModerator} aria-controls="create-moderator-panel" onClick={() => setShowCreateModerator((open) => !open)}>
                  <UserPlus size={15} aria-hidden="true" />{showCreateModerator ? 'Đóng biểu mẫu' : 'Tạo Moderator'}
                </button>
              </>}
            </div>
          </div>

          <div className="moderator-admin-summary" aria-label={activeSection === 'pages' ? 'Tổng quan Page' : activeSection === 'posts' ? 'Tổng quan bài viết Website' : 'Tổng quan Moderator'}>
            {activeSection === 'pages' ? <>
              <div><strong>{activePages.length}</strong><span>Page đang hoạt động</span></div>
              <div><strong>{archivedPages.length}</strong><span>Page đã lưu trữ</span></div>
              <div><strong>{moderatorManagedPageCount}</strong><span>Page có Moderator</span></div>
            </> : activeSection === 'posts' ? <>
              <div><strong>{webPages.length}</strong><span>Page Website đang quản lý</span></div>
              <div><strong>{activePages.length - webPages.length}</strong><span>Page nền tảng khác</span></div>
              <div><strong>Website</strong><span>Phạm vi đăng bài</span></div>
            </> : <>
              <div><strong>{moderators.length}</strong><span>Tài khoản Moderator</span></div>
              <div><strong>{activeAssignmentCount}</strong><span>Phân công đang hoạt động</span></div>
              <div><strong>{activePages.length}</strong><span>Page có thể phân công</span></div>
            </>}
          </div>

          <div className="moderator-admin-responsibility">
            <ShieldCheck size={17} aria-hidden="true" />
            <p><strong>Phân vai quản lý</strong> Admin quản lý Page và tài khoản Moderator. Moderator xử lý comment và Author trong các Page được giao.</p>
          </div>

          {notice && <div className="community-admin-notice moderator-admin-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Đóng thông báo"><X size={14} aria-hidden="true" /></button></div>}

          {temporaryCredential && <section className="moderator-credential" role="status" aria-label="Thông tin đăng nhập tạm">
            <div><strong>Tài khoản: {temporaryCredential.name}</strong><span>{temporaryCredential.account}</span><span>Mật khẩu tạm: <code>{temporaryCredential.password}</code></span><small>Gửi mật khẩu riêng cho Moderator. Mật khẩu chỉ hiển thị trong phiên hiện tại.</small></div>
            <button type="button" onClick={() => setTemporaryCredential(null)} aria-label="Ẩn thông tin đăng nhập"><Check size={16} aria-hidden="true" /></button>
          </section>}

          {activeSection === 'pages' && <>
            {showCreatePage && <section className="community-admin-panel moderator-admin-panel admin-page-create" id="create-page-panel" aria-labelledby="create-page-title">
              <header className="moderator-admin-panel-heading"><div><h2 id="create-page-title">Tạo Page mới</h2><p>Website dùng bài viết trong SafeSpace; YouTube gắn video để Extension thu thập bình luận.</p></div><button type="button" onClick={() => setShowCreatePage(false)} aria-label="Đóng biểu mẫu"><X size={16} aria-hidden="true" /></button></header>
              <form className="admin-page-form" onSubmit={(event) => void createPage(event)}>
                <label>Tên Page<input value={pageName} onChange={(event) => setPageName(event.target.value)} required minLength={2} maxLength={100} placeholder="Ví dụ: SafeSpace Cộng đồng" /></label>
                <label>Nền tảng<select value={platform} onChange={(event) => { const nextPlatform = event.target.value as (typeof PAGE_CREATION_PLATFORMS)[number]; setPlatform(nextPlatform); if (nextPlatform !== 'youtube') setExternalId(''); }}>{PAGE_CREATION_PLATFORMS.map((value) => <option key={value} value={value}>{PLATFORM_LABELS[value]}</option>)}</select></label>
                {platform === 'youtube' && <label className="admin-page-form-wide">Video ID / URL YouTube · bắt buộc<input value={externalId} onChange={(event) => setExternalId(event.target.value)} maxLength={300} required placeholder="Ví dụ: dQw4w9WgXcQ hoặc link video" /><small>Extension dùng video này để thu thập bình luận từ YouTube.</small></label>}
                <label className="admin-page-create-access admin-page-form-wide">Quyền tham gia của Author<select value={accessMode} onChange={(event) => setAccessMode(event.target.value as 'open' | 'locked')}><option value="open">Mở · Author tự tham gia</option><option value="locked">Khóa · Admin duyệt yêu cầu</option></select><small>{accessMode === 'open' ? 'Author có thể tham gia và gửi nội dung khi Page đang hoạt động.' : 'Author gửi yêu cầu; người quản lý Page duyệt trước khi tham gia.'}</small></label>
                <label className="admin-page-form-wide">Quy tắc cộng đồng (không bắt buộc)<textarea value={newPolicyText} onChange={(event) => setNewPolicyText(event.target.value)} maxLength={10000} rows={3} placeholder="Ghi quy tắc để Moderator tham khảo…" /></label>
                <button type="submit" disabled={creatingPage}><Plus size={15} aria-hidden="true" />{creatingPage ? 'Đang tạo…' : 'Tạo Page'}</button>
              </form>
            </section>}

            <section className="community-admin-panel moderator-admin-panel admin-page-directory" aria-labelledby="admin-page-directory-title">
              <header className="moderator-admin-directory-heading">
                <div><h2 id="admin-page-directory-title">Quản lý Page</h2><p>{filteredPages.length} kết quả · {activePages.length} đang hoạt động · {archivedPages.length} đã lưu trữ</p></div>
                <label className="moderator-admin-search"><Search size={15} aria-hidden="true" /><input type="search" value={pageSearch} onChange={(event) => setPageSearch(event.target.value)} aria-label="Tìm Page" placeholder="Tìm tên Page, nền tảng hoặc ID…" /></label>
              </header>
              <div className="admin-page-filter-bar" role="group" aria-label="Lọc Page theo trạng thái">
                <div className="admin-page-status-tabs">
                  <button type="button" className={pageStatusFilter === 'active' ? 'is-selected' : ''} aria-pressed={pageStatusFilter === 'active'} onClick={() => setPageStatusFilter('active')}>Đang hoạt động <span>{activePages.length}</span></button>
                  <button type="button" className={pageStatusFilter === 'archived' ? 'is-selected' : ''} aria-pressed={pageStatusFilter === 'archived'} onClick={() => setPageStatusFilter('archived')}>Đã lưu trữ <span>{archivedPages.length}</span></button>
                  <button type="button" className={pageStatusFilter === 'all' ? 'is-selected' : ''} aria-pressed={pageStatusFilter === 'all'} onClick={() => setPageStatusFilter('all')}>Tất cả <span>{pages.length}</span></button>
                </div>
                <small><Archive size={13} aria-hidden="true" /> Page lưu trữ được giữ nguyên dữ liệu và có thể khôi phục.</small>
              </div>
              {loading ? <div className="moderator-admin-empty" role="status">Đang tải Page…</div>
                : filteredPages.length === 0 ? <div className="moderator-admin-empty"><Globe2 size={22} aria-hidden="true" /><strong>{pages.length === 0 ? 'Chưa có Page' : pageStatusFilter === 'active' && archivedPages.length ? 'Không có Page đang hoạt động' : pageStatusFilter === 'archived' && archivedPages.length === 0 ? 'Chưa có Page lưu trữ' : 'Không tìm thấy Page phù hợp'}</strong><span>{pages.length === 0 ? 'Tạo Page để bắt đầu quản lý cộng đồng và phân công Moderator.' : 'Thử đổi trạng thái lọc hoặc xóa nội dung tìm kiếm.'}</span>{pages.length === 0 && <button type="button" className="moderator-admin-secondary" onClick={() => setShowCreatePage(true)}>Tạo Page</button>}</div>
                  : <div className="admin-page-list">{filteredPages.map((page) => {
                    const expanded = expandedPageId === page.page_id;
                    const moderatorMembers = page.members?.filter((member) => member.role === 'moderator') ?? [];
                    const activeModerators = moderatorMembers.filter((member) => member.status === 'active');
                    const changes = pageDrafts[page.page_id]?.changes;
                    const draft = { ...pageSettings(page), ...changes };
                    const hasChanges = Boolean(changes && Object.keys(changes).length);
                    const pageSaving = savingPageId === page.page_id;
                    return <article className={`admin-page-card admin-page-platform-${page.platform}${expanded ? ' is-expanded' : ''}${page.archived_at ? ' is-archived' : ''}`} key={page.page_id}>
                      <div className="admin-page-card-head">
                        <span className="admin-page-icon"><Globe2 size={17} aria-hidden="true" /></span>
                        <span className="admin-page-card-title"><strong>{page.name}</strong><small>{PLATFORM_LABELS[page.platform] || page.platform}{page.external_id ? ` · ${page.external_id}` : ''}{!page.archived_at && Boolean(page.requests?.length || page.appeals?.length) && <strong> · {page.requests?.length ?? 0} yêu cầu · {page.appeals?.length ?? 0} kháng nghị</strong>}{page.archived_at ? <span className="admin-page-archived-status"> · Đã lưu trữ</span> : ''}</small></span>
                        <span className={`admin-page-access ${page.access_mode === 'locked' ? 'is-locked' : ''}`}>{page.access_mode === 'locked' ? <LockKeyhole size={13} aria-hidden="true" /> : <Users size={13} aria-hidden="true" />}{page.access_mode === 'locked' ? 'Cần duyệt' : 'Mở'}</span>
                        <span className="admin-page-mod-count" title={activeModerators.map((member) => member.display_name).join(', ') || 'Chưa phân công Moderator'}><strong>{activeModerators.length}</strong><small>Moderator</small></span>
                        <button type="button" className="admin-page-expand" aria-expanded={expanded} onClick={() => setExpandedPageId(expanded ? null : page.page_id)}>{expanded ? 'Thu gọn' : 'Quản lý Page'}<ChevronDown size={15} aria-hidden="true" /></button>
                      </div>
                      {expanded && <div className="admin-page-editor workspace-reveal">
                        {page.archived_at && <div className="admin-page-archived-note"><Archive size={15} aria-hidden="true" /><span><strong>Page đang lưu trữ.</strong> Author và Moderator không thể tham gia hoặc gửi nội dung mới. Bình luận, bài viết và quyết định cũ vẫn được giữ.</span></div>}
                        <div className="admin-page-editor-summary"><span><strong>{moderatorMembers.length}</strong> Moderator được phân công</span><span><strong>{page.platform === 'youtube' ? 'YouTube' : 'SafeSpace'}</strong> nguồn nội dung</span></div>
                        <PageReviewActions page={page} refresh={() => refresh(true)} />
                        <div className="admin-page-form admin-page-settings-form">
                          <label>Tên Page<input value={draft.name} onChange={(event) => editPage(page, 'name', event.target.value)} maxLength={100} required disabled={pageSaving || Boolean(page.archived_at)} /></label>
                          {page.platform === 'youtube' && <label>Video ID / URL YouTube<input value={draft.external_id} onChange={(event) => editPage(page, 'external_id', event.target.value)} maxLength={300} required disabled={pageSaving || Boolean(page.archived_at)} /></label>}
                          <label>Quyền tham gia<select value={draft.access_mode} onChange={(event) => editPage(page, 'access_mode', event.target.value as PageSettings['access_mode'])} disabled={pageSaving || Boolean(page.archived_at)}><option value="open">Mở · Author tự tham gia</option><option value="locked">Khóa · Admin duyệt yêu cầu</option></select></label>
                          <label className="admin-page-form-wide">Quy tắc cộng đồng<textarea value={draft.policy_text} onChange={(event) => editPage(page, 'policy_text', event.target.value)} maxLength={10000} rows={3} placeholder="Quy tắc để Moderator tham khảo…" disabled={pageSaving || Boolean(page.archived_at)} /></label>
                        </div>
                        <div className="admin-page-editor-actions">
                          {page.platform === 'web' && !page.archived_at && <button type="button" className="moderator-admin-secondary" onClick={() => openPostsForPage(page.page_id)}><FileText size={14} aria-hidden="true" />Đăng &amp; xem bài viết</button>}
                          <div className="admin-page-lifecycle-actions">
                            <button type="button" className="moderator-admin-secondary" onClick={() => void setPageArchived(page, !page.archived_at)} disabled={archivingPageId === page.page_id || deletingPageId === page.page_id}>{archivingPageId === page.page_id ? 'Đang cập nhật…' : page.archived_at ? <><RotateCcw size={14} aria-hidden="true" />Khôi phục Page</> : <><Archive size={14} aria-hidden="true" />Lưu trữ Page</>}</button>
                            <button type="button" className="admin-page-delete-action" onClick={() => void deletePage(page)} disabled={deletingPageId === page.page_id || archivingPageId === page.page_id || pages.length <= 1} title={pages.length <= 1 ? 'Không thể xóa Page cuối cùng bạn quản lý. Hãy tạo Page khác hoặc lưu trữ Page này.' : undefined}>{deletingPageId === page.page_id ? 'Đang xóa…' : <><Trash2 size={14} aria-hidden="true" />Xóa vĩnh viễn</>}</button>
                          </div>
                          {hasChanges && <button type="button" className="moderator-admin-secondary" disabled={pageSaving} onClick={() => clearPageDraft(page.page_id)}>Bỏ bản nháp</button>}
                          <button type="button" className="community-admin-primary" onClick={() => void savePage(page)} disabled={!hasChanges || Boolean(savingPageId) || Boolean(page.archived_at)} title={page.archived_at ? 'Khôi phục Page trước khi chỉnh sửa thiết lập' : undefined}>{savingPageId === page.page_id ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
                        </div>
                      </div>}
                    </article>;
                  })}</div>}
            </section>
          </>}

          {activeSection === 'posts' && (
            webPages.length === 0 ? (
              <section className="community-admin-panel moderator-admin-panel">
                <div className="moderator-admin-empty">
                  <FileText size={22} aria-hidden="true" />
                  <strong>Chưa có Page Website nào để đăng bài</strong>
                  <span>Chức năng đăng bài viết chỉ áp dụng cho các Page nền tảng Website. Hãy tạo một Page Website để bắt đầu.</span>
                  <button type="button" className="moderator-admin-secondary" onClick={() => { setPlatform('web'); setShowCreatePage(true); setActiveSection('pages'); }}>Tạo Page Website</button>
                </div>
              </section>
            ) : (
              <div className="admin-posts-workspace">
                <div className="moderation-page-picker">
                  <span className="moderation-page-picker-label">Chọn Page Website</span>
                  <div className="moderation-page-switch" role="group" aria-label="Chọn Page Website để quản lý bài viết">
                    {webPages.map((page) => (
                      <button
                        key={page.page_id}
                        type="button"
                        aria-pressed={selectedWebPage?.page_id === page.page_id}
                        className={selectedWebPage?.page_id === page.page_id ? 'selected' : ''}
                        onClick={() => setSelectedPostPageId(page.page_id)}
                      >
                        <strong>{page.name}</strong>
                        <small>{PLATFORM_LABELS[page.platform] || page.platform}</small>
                      </button>
                    ))}
                  </div>
                </div>
                {selectedWebPage && (
                  <PagePosts
                    pageId={selectedWebPage.page_id}
                    pageName={selectedWebPage.name}
                    canPublish
                    roleLabel="Community Admin"
                  />
                )}
              </div>
            )
          )}

          {activeSection === 'moderators' && <>
          {showCreateModerator && <section className="community-admin-panel moderator-admin-panel" id="create-moderator-panel" aria-labelledby="create-moderator-title">
            <header className="moderator-admin-panel-heading"><div><h2 id="create-moderator-title">Tạo tài khoản Moderator</h2><p>Mật khẩu ban đầu là 123456; Moderator sẽ đổi mật khẩu ở lần đăng nhập đầu tiên.</p></div><button type="button" onClick={() => setShowCreateModerator(false)} aria-label="Đóng biểu mẫu"><X size={16} aria-hidden="true" /></button></header>
            {activePages.length === 0 ? <div className="moderator-admin-empty-note"><AlertTriangle size={16} aria-hidden="true" /><span>Chưa có Page đang hoạt động để phân công. Hãy tạo hoặc khôi phục Page.</span></div> : <form className="moderator-admin-form" onSubmit={(event) => void createModerator(event)}>
              <label>Tên tài khoản<input value={moderatorName} onChange={(event) => setModeratorName(event.target.value)} required minLength={3} maxLength={32} pattern="[A-Za-z0-9._-]{3,32}" title="Dùng 3–32 chữ, số, dấu chấm, gạch dưới hoặc gạch ngang." placeholder="Ví dụ: moderator1" autoComplete="off" /></label>
              <label>Page ban đầu<select value={createPageId} onChange={(event) => setCreatePageId(event.target.value)} required><option value="">Chọn Page…</option>{activePages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name} · {PLATFORM_LABELS[page.platform] || page.platform}</option>)}</select></label>
              <button type="submit" disabled={creatingModerator || !createPageId}>{creatingModerator ? 'Đang tạo…' : 'Tạo tài khoản'}</button>
            </form>}
          </section>}

          {showAssignment && <section className="community-admin-panel moderator-admin-panel" id="moderator-assignment-panel" aria-labelledby="moderator-assignment-title">
            <header className="moderator-admin-panel-heading"><div><h2 id="moderator-assignment-title">Phân công Moderator</h2><p>Chọn tài khoản và Page cần phụ trách.</p></div><button type="button" onClick={() => setShowAssignment(false)} aria-label="Đóng biểu mẫu"><X size={16} aria-hidden="true" /></button></header>
            {activePages.length === 0 || moderators.length === 0 ? <div className="moderator-admin-empty-note"><AlertTriangle size={16} aria-hidden="true" /><span>{activePages.length === 0 ? 'Chưa có Page đang hoạt động để phân công.' : 'Chưa có tài khoản Moderator để phân công.'}</span></div> : <form className="moderator-admin-form moderator-admin-assignment-form" onSubmit={(event) => void assignModerator(event)}>
              <label>Tài khoản Moderator<select value={selectedAccountId} onChange={(event) => setSelectedAccountId(event.target.value)} required><option value="">Chọn tài khoản…</option>{moderators.map((account) => <option key={account.user_id} value={account.user_id}>{account.display_name} · {activePageCount(account)} Page hoạt động</option>)}</select></label>
              <label>Page<select value={assignmentPageId} onChange={(event) => setAssignmentPageId(event.target.value)} required><option value="">Chọn Page…</option>{activePages.map((page) => <option key={page.page_id} value={page.page_id}>{page.name} · {PLATFORM_LABELS[page.platform] || page.platform}</option>)}</select></label>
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
                    const activeMemberships = memberships.filter((membership) => membership.status === 'active' && !membership.archived_at);
                    const state = moderatorState(account);
                    const canResetPassword = activeMemberships.length > 0;
                    return <article className="moderator-admin-row" key={account.user_id}>
                      <div className="moderator-admin-identity">
                        <span className="moderator-admin-avatar">{userInitials(account.display_name)}</span>
                        <span><strong>{account.display_name}</strong><small>{account.username || account.email}</small><small className="moderator-admin-load-summary">{activeMemberships.length} Page hoạt động</small>{account.must_change_password && <small className="moderator-password-reminder">Cần đổi mật khẩu</small>}</span>
                      </div>
                      <div className="moderator-admin-assignments">
                        <span className="moderator-admin-assignment-label">Page phụ trách</span>
                        {memberships.length ? <div className="moderator-admin-page-tags">{memberships.map((membership) => {
                          const isArchived = Boolean(membership.archived_at);
                          return <span className={`moderator-admin-page-tag platform-${membership.platform}${membership.status !== 'active' ? ' is-pending' : ''}${isArchived ? ' is-archived' : ''}`} key={membership.page_id}>
                          <span className="moderator-admin-page-name"><small>{PLATFORM_LABELS[membership.platform] || membership.platform}</small><strong>{membership.page_name}</strong>{isArchived && <em className="is-archived-label">Đã lưu trữ</em>}</span>
                          <button type="button" onClick={() => void removeAssignment(membership.page_id, account, membership)} aria-label={'Gỡ ' + account.display_name + ' khỏi Page ' + membership.page_name} title={'Gỡ khỏi ' + membership.page_name}><X size={13} aria-hidden="true" /></button>
                        </span>})}</div> : <span className="moderator-admin-unassigned">Chưa được phân công vào Page</span>}
                      </div>
                      <span className={'moderator-admin-state ' + state.className}><i aria-hidden="true" />{state.label}</span>
                      <div className="moderator-admin-row-actions">
                        <button type="button" className="moderator-admin-assign-action" onClick={() => openAssignment(account.user_id)} disabled={activePages.length === 0}><Users size={14} aria-hidden="true" />Phân công</button>
                        <button type="button" className="moderator-admin-reset-action" onClick={() => void resetModeratorPassword(account)} disabled={!canResetPassword || resettingAccountId === account.user_id} title={canResetPassword ? 'Tạo mật khẩu tạm mới' : 'Cần có Page đang hoạt động để đặt lại mật khẩu'}><KeyRound size={14} aria-hidden="true" />{resettingAccountId === account.user_id ? 'Đang đặt lại…' : 'Đặt lại mật khẩu'}</button>
                      </div>
                    </article>;
                  })}
                </div>}
          </section>

          <p className="moderator-admin-footer-note"><ShieldCheck size={14} aria-hidden="true" /> Moderator chỉ quản lý comment và Author trong Page được phân công.</p>
          </>}
        </div>
      </main>
    </div>
  );
}
