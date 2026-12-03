import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownUp,
  ArrowUpRight,
  BadgeCheck,
  BrainCircuit,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  Clock3,
  Code2,
  ExternalLink,
  EyeOff,
  FileText,
  Filter,
  Flag,
  Inbox,
  LayoutDashboard,
  MessageCircle,
  Moon,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Scale,
  Settings2,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  ThumbsUp,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { apiFetch, AuthScreen, AuthShell, AuthorWorkspace, BACKEND_URL, ForcedPasswordChange, THEME_STORAGE_KEY, userInitials, type AuthUser } from './AuthWorkspace';
import { AppealProgress } from './AppealProgress';
import { AdminWorkspace } from './AdminWorkspace';
import { useWorkspaceTransition } from './useWorkspaceTransition';
import { PipelineDemoPage } from './PipelineDemo';
import { llmErrorMessage, type PipelineComment } from './PipelineLive';
import { LlmExplanation, type LlmEvidenceItem, type LlmPolicyReference } from './LlmExplanation';
import { PageDirectoryPreview } from './PageDirectoryPreview';
import { PagePosts, postDisplayTitle } from './PagePosts';
import { ModeratorDashboardPreview } from './ModeratorDashboardPreview';
import { AdminDashboardPreview } from './AdminDashboardPreview';
import { ModeratorAuthorsPage } from './ModeratorAuthorsPage';

type Status = 'needs-review' | 'decided';
type FilterKey = 'all' | 'needs-review' | 'appeals' | 'high-priority' | 'decided';
type QueueOrder = 'priority' | 'oldest' | 'newest';
type Decision = 'Approved' | 'Hidden' | 'Needs further review';
type WorkspaceMode = 'moderation' | 'system';
const SYSTEM_CONTROL_ENABLED = false;

function platformLabel(platform: string): string {
  const labels: Record<string, string> = {
    facebook: 'Facebook',
    instagram: 'Instagram',
    tiktok: 'TikTok',
    web: 'Website',
    website: 'Website',
    youtube: 'YouTube',
  };
  return labels[platform.toLowerCase()] ?? platform;
}

function workspaceModeFromPath(pathname: string): WorkspaceMode {
  return SYSTEM_CONTROL_ENABLED && pathname.replace(/\/+$/, '') === '/builder' ? 'system' : 'moderation';
}

function workspacePath(mode: WorkspaceMode): string {
  return SYSTEM_CONTROL_ENABLED && mode === 'system' ? '/builder' : '/user';
}

function analyzerName(displayName?: string, mode?: string): string {
  if (displayName) return displayName;
  if (mode === 'hatebert_finetuned') return 'HateBERT · fine-tuned trên Jigsaw';
  if (mode === 'distilbert_bundle') return 'DistilBERT · model bundle';
  if (mode === 'detoxify_original_candidate') return 'Detoxify Original';
  if (mode === 'heuristic_fallback') return 'Heuristic dự phòng';
  return 'Chưa rõ model';
}

type ReviewCase = {
  id: string;
  comment_id?: string;
  page_id?: string;
  post_id?: string | null;
  post_title?: string | null;
  post_body?: string | null;
  author_user_id?: string | null;
  author_comment_count?: number | null;
  author_hidden_count?: number | null;
  author: string;
  initials: string;
  source: string;
  video_id?: string;
  time: string;
  body: string;
  priority: 'High' | 'Normal';
  status: Status;
  analysis_status?: string;
  content_status?: string;
  reason: string;
  signals: Record<string, number>;
  decision?: Decision;
  decision_explanation?: string;
  row_version?: number;
  score_source?: string;
  flagged_labels?: ToxicityLabel[];
  llm_status?: string;
  llm_labels?: Record<ToxicityLabel, boolean> | null;
  llm_reason?: string | null;
  llm_evidence?: LlmEvidenceItem[] | null;
  llm_policy_references?: LlmPolicyReference[] | null;
  llm_moderator_checks?: string[] | null;
  llm_cost_usd?: number | null;
  llm_error_code?: string | null;
  appeal_id?: string | null;
  appeal_status?: 'PENDING_ASSIGNMENT' | 'ASSIGNED' | 'RESOLVED' | null;
  appeal_reason?: string | null;
  appeal_outcome?: string | null;
  appeal_explanation?: string | null;
  appeal_created_at?: string | null;
  appeal_updated_at?: string | null;
  appeal_original_decision?: string | null;
  appeal_original_explanation?: string | null;
  appeal_assigned_to?: string | null;
  appeal_reviewer_name?: string | null;
};

type ModeratorPageSummary = {
  page_id: string;
  page_name: string;
  platform: string;
  pending_comments: number;
  moderators: { user_id: string; display_name: string }[];
};

type FeedComment = {
  comment_id?: string;
  video_id?: string;
  author: string;
  body: string;
  time: string;
  content_status?: string;
  analysis_status?: string;
  routing_reason?: string;
  flagged_labels?: ToxicityLabel[];
  llm_status?: string;
  llm_labels?: Record<ToxicityLabel, boolean> | null;
  llm_reason?: string | null;
  llm_evidence?: LlmEvidenceItem[] | null;
  llm_policy_references?: LlmPolicyReference[] | null;
  llm_moderator_checks?: string[] | null;
  llm_cost_usd?: number | null;
  llm_error_code?: string | null;
};

type ToxicityLabel = 'toxic' | 'severe_toxic' | 'obscene' | 'threat' | 'insult' | 'identity_hate';
type ModelTestSample = { text: string; labels: Record<ToxicityLabel, boolean> };
type ModelTestMetric = {
  precision: number;
  recall: number;
  f1: number;
  support: number;
  false_positives: number;
  false_negatives: number;
};
type ModelTestEvaluation = {
  sample_count: number;
  macro_f1: number;
  label_accuracy: number;
  exact_match: number;
  per_label: Record<ToxicityLabel, ModelTestMetric>;
};
type ModelTestRow = {
  index: number;
  text: string;
  truth: Record<ToxicityLabel, boolean>;
  model_scores: Record<ToxicityLabel, number>;
  model_labels: Record<ToxicityLabel, boolean>;
  llm_labels: Record<ToxicityLabel, boolean> | null;
  llm_reason: string;
  llm_evidence?: LlmEvidenceItem[];
  llm_moderator_checks?: string[];
  hybrid_labels: Record<ToxicityLabel, boolean>;
  hybrid_uses_llm: boolean;
  uncertain_labels: ToxicityLabel[];
  llm_cost_usd: number | null;
  llm_error: { code: string; message: string } | null;
};
type ModelTestJob = {
  job_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  total: number;
  completed: number;
  model_id: string;
  analyzer_mode: string;
  error?: string | null;
  result?: {
    summary: {
      total: number;
      llm_succeeded: number;
      llm_failed: number;
      llm_skipped: number;
      uncertainty_margin: number;
      cost_usd: number | null;
      llm_calls_for_hybrid: number;
      methods: {
        model_only: ModelTestEvaluation;
        model_plus_llm: ModelTestEvaluation;
      };
    };
    rows: ModelTestRow[];
  } | null;
};

const TOXICITY_LABELS: ToxicityLabel[] = ['toxic', 'severe_toxic', 'obscene', 'threat', 'insult', 'identity_hate'];
const LABEL_TITLES: Record<ToxicityLabel, string> = {
  toxic: 'Toxicity', severe_toxic: 'Severe toxicity', obscene: 'Obscene',
  threat: 'Threat', insult: 'Insult', identity_hate: 'Identity hate',
};
const LABEL_DESCRIPTIONS_VI: Record<ToxicityLabel, string> = {
  toxic: 'mang tính thù địch hoặc công kích người nhận',
  severe_toxic: 'có lời lẽ công kích đặc biệt nghiêm trọng',
  obscene: 'chứa từ ngữ tục tĩu',
  threat: 'thể hiện lời đe dọa gây hại',
  insult: 'xúc phạm và hạ thấp người nhận',
  identity_hate: 'nhắm công kích dựa trên đặc điểm định danh',
};

function labelsToText(labels: ToxicityLabel[] | undefined) {
  return labels?.length ? labels.map((label) => LABEL_TITLES[label] ?? label).join(', ') : 'Không có nhãn';
}

function decisionExplanationSuggestions(
  action: Decision,
  modelLabels: ToxicityLabel[],
  llmLabels: ToxicityLabel[],
  evidence: LlmEvidenceItem[] | null | undefined,
  moderatorChecks: string[] | null | undefined,
) {
  if (action === 'Approved') return [
    'Tôi chọn cho phép hiển thị vì sau khi xem toàn bộ bình luận và ngữ cảnh, chưa thấy đủ căn cứ để ẩn nội dung này.',
    'Nhãn tự động chỉ là tín hiệu tham khảo; tôi đã đối chiếu nội dung và quyết định duyệt bình luận này.',
  ];

  if (action === 'Needs further review') {
    const checks = moderatorChecks?.filter((check) => check.trim()).slice(0, 2) ?? [];
    return checks.length
      ? checks.map((check) => `Chuyển duyệt thêm để xác minh: ${check}`)
      : [
        'Tôi chuyển bình luận này cho moderator khác vì cần thêm ngữ cảnh trước khi quyết định.',
        'Tôi đề nghị kiểm tra thêm nội dung và ngữ cảnh cuộc trò chuyện trước khi kết luận.',
      ];
  }

  const flagged = [...new Set([...modelLabels, ...llmLabels])];
  const evidenceSuggestions = (evidence ?? []).flatMap((item) => {
    const labels = item.labels.filter((label): label is ToxicityLabel =>
      TOXICITY_LABELS.includes(label as ToxicityLabel) && flagged.includes(label as ToxicityLabel),
    );
    return labels.length ? [
      `Tôi nhận thấy bình luận này có dấu hiệu ${labelsToText(labels)} vì cụm “${item.quote}” ${labels.map((label) => LABEL_DESCRIPTIONS_VI[label]).join(' và ')}. Sau khi đối chiếu ngữ cảnh, tôi chọn ẩn bình luận này.`,
    ] : [];
  });
  const uniqueEvidenceSuggestions = [...new Set(evidenceSuggestions)].slice(0, 2);
  if (uniqueEvidenceSuggestions.length) return uniqueEvidenceSuggestions;
  if (flagged.length) {
    const labelSources = [
      modelLabels.length ? `model gắn nhãn ${labelsToText(modelLabels)}` : '',
      llmLabels.length ? `LLM gắn nhãn ${labelsToText(llmLabels)}` : '',
    ].filter(Boolean).join('; ');
    return [
    `Tôi nhận thấy bình luận này có dấu hiệu ${labelsToText(flagged)} (${labelSources}). Sau khi đối chiếu toàn bộ nội dung và ngữ cảnh, tôi chọn ẩn bình luận này.`,
    'Tôi chọn ẩn bình luận này vì nội dung có dấu hiệu gây hại; tôi đã tự đối chiếu bình luận và ngữ cảnh trước khi quyết định.',
    ];
  }
  return ['Tôi chọn ẩn bình luận này sau khi xem xét nội dung và ngữ cảnh của cuộc trò chuyện.'];
}

const SAMPLE_CASES_HIDDEN_KEY = 'safespace-sample-cases-hidden';

const seedCases: ReviewCase[] = [
  {
    id: 'SS-2048', author: 'Maya Chen', initials: 'MC', source: 'Design systems 101', time: '2 min ago',
    body: "You're useless; nobody asked for your opinion. Stop pretending you know what you're talking about.",
    priority: 'High', status: 'needs-review', reason: 'Possible personal attack',
    signals: { Toxicity: 0.82, Insult: 0.76, Threat: 0.04, 'Identity hate': 0.02 },
  },
  {
    id: 'SS-2047', author: 'Jordan Lee', initials: 'JL', source: 'Remote work: a field guide', time: '8 min ago',
    body: 'Could you share the source for the second chart? I would love to read more about the sample size.',
    priority: 'Normal', status: 'needs-review', reason: 'Community report',
    signals: { Toxicity: 0.08, Insult: 0.01, Threat: 0.00, 'Identity hate': 0.01 },
  },
  {
    id: 'SS-2046', author: 'Alex Morgan', initials: 'AM', source: 'The open source maintainer', time: '14 min ago',
    body: 'People like you should not be allowed to speak here. Leave this space.',
    priority: 'High', status: 'needs-review', reason: 'Escalated by community report',
    signals: { Toxicity: 0.91, Insult: 0.67, Threat: 0.14, 'Identity hate': 0.08 },
  },
  {
    id: 'SS-2045', author: 'Sam Rivera', initials: 'SR', source: 'A better way to give feedback', time: '31 min ago',
    body: 'This walkthrough saved me 20 minutes. Thanks for explaining the trade-offs so clearly.',
    priority: 'Normal', status: 'needs-review', reason: 'Queued for spot check',
    signals: { Toxicity: 0.02, Insult: 0.00, Threat: 0.00, 'Identity hate': 0.00 },
  },
  {
    id: 'SS-2044', author: 'Taylor Kim', initials: 'TK', source: 'Design systems 101', time: '1 hr ago',
    body: 'I see this differently. Could we compare how both approaches work on a screen reader?',
    priority: 'Normal', status: 'decided', reason: 'Human review completed',
    signals: { Toxicity: 0.03, Insult: 0.00, Threat: 0.00, 'Identity hate': 0.00 },
    decision: 'Approved',
  },
];

const filters: { id: FilterKey; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'needs-review', label: 'Cần xem xét' },
  { id: 'appeals', label: 'Kháng nghị' },
  { id: 'high-priority', label: 'Ưu tiên cao' },
  { id: 'decided', label: 'Đã quyết định' },
];

function decisionLabel(decision?: string) {
  if (decision === 'Approved') return 'Đã duyệt';
  if (decision === 'Hidden') return 'Đã ẩn';
  if (decision === 'Needs further review') return 'Chuyển xem xét thêm';
  return decision ?? '';
}

function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [activeRole, setActiveRole] = useState<AuthUser['role'] | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    if (['/preview/pages', '/preview/moderator', '/preview/admin'].includes(window.location.pathname.replace(/\/+$/, ''))) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    void apiFetch('/api/auth/me')
      .then(async (response) => response.ok ? (await response.json()).user as AuthUser : null)
      .catch(() => null)
      .then((user) => {
        if (!active) return;
        setAuthUser(user);
        if (user) setActiveRole(user.roles?.length === 1 ? user.roles[0] : null);
        setCheckingSession(false);
      });
    return () => { active = false; };
  }, []);

  if (window.location.pathname.replace(/\/+$/, '') === '/preview/pages') return <PageDirectoryPreview />;
  if (window.location.pathname.replace(/\/+$/, '') === '/preview/moderator') return <ModeratorDashboardPreview />;
  if (window.location.pathname.replace(/\/+$/, '') === '/preview/admin') return <AdminDashboardPreview />;

  function rolePath(role: AuthUser['role']) {
    return role === 'author' ? '/author' : role === 'community_admin' ? '/admin' : '/user';
  }

  function openWorkspace(user: AuthUser) {
    setAuthUser(user);
    const role = user.roles?.length === 1 ? user.roles[0] : null;
    setActiveRole(role ?? null);
    if (role) window.history.replaceState({}, '', rolePath(role));
  }

  function chooseWorkspace(role: AuthUser['role']) {
    if (!authUser) return;
    setActiveRole(role);
    window.history.replaceState({}, '', rolePath(role));
  }

  function showWorkspaceChooser() {
    setActiveRole(null);
    window.history.replaceState({}, '', '/');
  }

  async function logout() {
    try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch { /* Session expires if backend is offline. */ }
    window.history.replaceState({}, '', '/user');
    setAuthUser(null);
    setActiveRole(null);
  }

  if (checkingSession) return <div className="auth-loading" role="status">Đang kiểm tra phiên đăng nhập…</div>;
  if (!authUser) return <AuthScreen onAuthenticated={openWorkspace} />;
  if (authUser.must_change_password) return <ForcedPasswordChange onChanged={openWorkspace} onLogout={() => void logout()} />;
  const availableRoles = authUser.roles?.length ? authUser.roles : [authUser.role];
  if (!activeRole && availableRoles.length > 1) return <WorkspaceChooser user={authUser} onChoose={chooseWorkspace} onLogout={() => void logout()} />;
  const workspaceRole = activeRole ?? availableRoles[0];
  if (workspaceRole === 'author') {
    if (window.location.pathname !== '/author') window.history.replaceState({}, '', '/author');
    return <AuthorWorkspace user={authUser} onLogout={() => void logout()} onSwitchRole={showWorkspaceChooser} />;
  }
  if (workspaceRole === 'community_admin') {
    if (window.location.pathname !== '/admin') window.history.replaceState({}, '', '/admin');
    return <AdminWorkspace user={authUser} onLogout={() => void logout()} onSwitchRole={showWorkspaceChooser} />;
  }
  if (window.location.pathname !== '/user' && window.location.pathname !== '/builder') window.history.replaceState({}, '', '/user');
  return <ModeratorWorkspace user={authUser} onLogout={() => void logout()} onSwitchRole={showWorkspaceChooser} />;
}

function WorkspaceChooser({ user, onChoose, onLogout }: { user: AuthUser; onChoose: (role: AuthUser['role']) => void; onLogout: () => void }) {
  const labels: Record<AuthUser['role'], { name: string; description: string }> = {
    author: { name: 'Author', description: 'Chọn Page để bình luận và theo dõi xử lý.' },
    moderator: { name: 'Moderator', description: 'Mở hàng đợi kiểm duyệt của các Page được giao.' },
    community_admin: { name: 'Community Admin', description: 'Quản lý Page, tài khoản Moderator và phân công.' },
  };
  return <AuthShell label="Chọn khu vực làm việc"><div className="auth-heading"><p className="auth-eyebrow">XIN CHÀO, {user.display_name.toLocaleUpperCase('vi-VN')}</p><h1>Chọn khu vực</h1><p>Tài khoản của bạn có nhiều quyền trên các Page.</p></div><div className="workspace-role-list">{(user.roles ?? [user.role]).map((role) => <button type="button" key={role} onClick={() => onChoose(role)}><strong>{labels[role].name}</strong><span>{labels[role].description}</span><ArrowUpRight size={16} /></button>)}</div><button type="button" className="auth-switch-copy" onClick={onLogout}>Đăng xuất</button></AuthShell>;
}

function ModeratorWorkspace({ user, onLogout, onSwitchRole }: { user: AuthUser; onLogout: () => void; onSwitchRole: () => void }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() => workspaceModeFromPath(window.location.pathname));
  const [page, setPage] = useState<'queue' | 'posts' | 'authors' | 'embed' | 'pipeline' | 'model-test'>(() => workspaceModeFromPath(window.location.pathname) === 'system' ? 'pipeline' : 'queue');
  const [localCases, setLocalCases] = useState<ReviewCase[]>(seedCases);
  const [sampleCasesHidden, setSampleCasesHidden] = useState(() => window.localStorage.getItem(SAMPLE_CASES_HIDDEN_KEY) !== 'false');
  const [liveCases, setLiveCases] = useState<ReviewCase[]>([]);
  const [clearingData, setClearingData] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [analyzerHealth, setAnalyzerHealth] = useState<{
    mode: string;
    displayName: string;
    releaseId: string;
    device: string;
  } | null>(null);
  const [totalIngested, setTotalIngested] = useState(0);
  const [totalIngestedPageId, setTotalIngestedPageId] = useState('');
  const [pendingAnalysis, setPendingAnalysis] = useState(0);
  const [processingAnalysis, setProcessingAnalysis] = useState(0);
  const [pendingLlm, setPendingLlm] = useState(0);
  const [processingLlm, setProcessingLlm] = useState(0);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [selectedId, setSelectedId] = useState(seedCases[0].id);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [queueOrder, setQueueOrder] = useState<QueueOrder>('priority');
  const [query, setQuery] = useState('');
  const [decisionDraft, setDecisionDraft] = useState<{ caseId: string; action: Decision | null; explanation: string } | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banReasonError, setBanReasonError] = useState('');
  const [banFormOpen, setBanFormOpen] = useState(false);
  const [banningAuthor, setBanningAuthor] = useState(false);
  const [notice, setNotice] = useState('');
  const [videoId, setVideoId] = useState('M7lc1UVf-VE');
  const [comment, setComment] = useState('');
  const moderatorPages = useMemo(
    () => user.memberships?.filter((membership) => membership.role === 'moderator' && membership.status === 'active') ?? [],
    [user.memberships],
  );
  const queueMotion = useWorkspaceTransition(filter);
  const [activePageId, setActivePageId] = useState(() => user.memberships?.find((membership) => membership.role === 'moderator' && membership.status === 'active')?.page_id ?? '');
  const [pipelineComments, setPipelineComments] = useState<PipelineComment[]>([]);
  const [pipelineTotal, setPipelineTotal] = useState(0);
  const [pipelinePageId, setPipelinePageId] = useState('');
  const [pageSummaries, setPageSummaries] = useState<ModeratorPageSummary[]>([]);
  const [pageSummaryLoading, setPageSummaryLoading] = useState(true);
  const [pageSummaryError, setPageSummaryError] = useState('');
  const [retryingLlmCommentId, setRetryingLlmCommentId] = useState<string | null>(null);
  const [embedComments, setEmbedComments] = useState<FeedComment[]>([
    { author: 'Nina Park', body: 'The example at 02:14 made the whole idea click. Thank you!', time: '3d ago' },
    { author: 'Chris Patel', body: 'Would love a follow-up on how you test this with a keyboard.', time: '5d ago' },
  ]);
  const [collapsed, setCollapsed] = useState(false);
  const [exportingYoutube, setExportingYoutube] = useState(false);

  const activeModeratorPage = moderatorPages.find((membership) => membership.page_id === activePageId);
  const moderatorWebPages = useMemo(
    () => moderatorPages.filter((membership) => membership.platform === 'web'),
    [moderatorPages],
  );

  useEffect(() => {
    if (!moderatorPages.some((membership) => membership.page_id === activePageId)) {
      setActivePageId(moderatorPages[0]?.page_id ?? '');
    }
  }, [moderatorPages, activePageId]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  function switchWorkspaceMode(nextMode: WorkspaceMode) {
    if (!SYSTEM_CONTROL_ENABLED && nextMode === 'system') return;
    const nextPath = workspacePath(nextMode);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setWorkspaceMode(nextMode);
    setPage(nextMode === 'system' ? 'pipeline' : 'queue');
    setNotice('');
  }

  useEffect(() => {
    const syncModeFromPath = () => {
      const nextMode = workspaceModeFromPath(window.location.pathname);
      const nextPath = workspacePath(nextMode);
      if (window.location.pathname !== nextPath) {
        window.history.replaceState({}, '', `${nextPath}${window.location.search}${window.location.hash}`);
      }
      setWorkspaceMode(nextMode);
      setPage(nextMode === 'system' ? 'pipeline' : 'queue');
    };

    syncModeFromPath();
    window.addEventListener('popstate', syncModeFromPath);
    return () => window.removeEventListener('popstate', syncModeFromPath);
  }, []);

  useEffect(() => {
    document.title = workspaceMode === 'system'
      ? 'SafeSpace · System control'
      : 'SafeSpace · Moderation workspace';
  }, [workspaceMode]);

  const syncScope = useMemo(() => ({ activePageId, queueOrder }), [activePageId, queueOrder]);
  const currentSyncScope = useRef<typeof syncScope | null>(null);
  const syncSequence = useRef(0);
  const appliedSync = useRef(0);
  useLayoutEffect(() => {
    currentSyncScope.current = syncScope;
    return () => { currentSyncScope.current = null; };
  }, [syncScope]);

  const syncWithBackend = useCallback(async (showFeedback = false) => {
    if (currentSyncScope.current !== syncScope) return;
    const sequence = ++syncSequence.current;
    const isCurrent = () => currentSyncScope.current === syncScope && sequence >= appliedSync.current;
    if (!activePageId) {
      setBackendOnline(false);
      setLiveCases([]);
      setTotalIngested(0);
      setTotalIngestedPageId('');
      setPipelineComments([]);
      setPipelineTotal(0);
      setPipelinePageId('');
      setPageSummaries([]);
      setPageSummaryLoading(false);
      return;
    }
    try {
      const [queueRes, feedRes, healthRes, pipelineRes, pageSummaryRes] = await Promise.all([
        apiFetch(`${BACKEND_URL}/api/moderation/queue?order=${queueOrder}&page_id=${encodeURIComponent(activePageId)}`),
        apiFetch(`${BACKEND_URL}/api/comments/feed?page_id=${encodeURIComponent(activePageId)}`),
        apiFetch(`${BACKEND_URL}/health`),
        apiFetch(`${BACKEND_URL}/api/pipeline/comments?limit=200&order=newest&page_id=${encodeURIComponent(activePageId)}`),
        apiFetch(`${BACKEND_URL}/api/moderation/pages/summary`),
      ]);
      if (!isCurrent()) return;
      if (queueRes.status === 401 || pageSummaryRes.status === 401) { onLogout(); return; }
      if (!queueRes.ok || !feedRes.ok || !healthRes.ok) {
        appliedSync.current = sequence;
        setBackendOnline(false);
        setPageSummaryError('Không tải được tổng quan Page. Hãy kiểm tra backend rồi làm mới.');
        setPageSummaryLoading(false);
        return;
      }
      const queueData = await queueRes.json();
      const feedData = await feedRes.json();
      const healthData = await healthRes.json();
      const pipelineData = pipelineRes.ok ? await pipelineRes.json() : { items: [], total_count: 0 };
      const pageSummaryData = pageSummaryRes.ok ? await pageSummaryRes.json() : { items: [] };
      if (!isCurrent()) return;
      appliedSync.current = sequence;
      const fetchedCases: ReviewCase[] = Array.isArray(queueData.items) ? queueData.items : [];
      const fetchedFeed: FeedComment[] = Array.isArray(feedData.items) ? feedData.items : [];
      const fetchedPipelineComments: PipelineComment[] = Array.isArray(pipelineData.items) ? pipelineData.items : [];
      const fetchedPageSummaries: ModeratorPageSummary[] = Array.isArray(pageSummaryData.items) ? pageSummaryData.items : [];

      setBackendOnline(true);
      setAnalyzerHealth({
        mode: String(healthData.analyzer_mode ?? ''),
        displayName: String(healthData.analyzer_display_name ?? ''),
        releaseId: String(healthData.release_id ?? ''),
        device: String(healthData.analyzer_device ?? ''),
      });
      setLiveCases(fetchedCases);
      setTotalIngested(Number(feedData.total_count ?? pipelineData.total_count ?? fetchedFeed.length));
      setTotalIngestedPageId(activePageId);
      setPendingAnalysis(Number(healthData.pending_analysis || 0));
      setProcessingAnalysis(Number(healthData.processing_analysis || 0));
      setPendingLlm(Number(healthData.pending_llm || 0));
      setProcessingLlm(Number(healthData.processing_llm || 0));
      setLlmConfigured(Boolean(healthData.llm_test_configured));
      setPipelineComments(fetchedPipelineComments);
      setPipelineTotal(Number(pipelineData.total_count ?? fetchedPipelineComments.length));
      setPipelinePageId(activePageId);
      if (pageSummaryRes.ok) {
        setPageSummaries(fetchedPageSummaries);
        setPageSummaryError('');
      } else {
        setPageSummaryError('Không tải được tổng quan Page. Hãy khởi động lại backend rồi làm mới.');
      }
      setPageSummaryLoading(false);

      const publishedFeed = fetchedFeed.filter((c) => c.content_status === 'PUBLISHED');
      if (publishedFeed.length > 0) {
        setEmbedComments(publishedFeed);
        const latestVideoId = publishedFeed[0].video_id;
        if (latestVideoId && /^[a-zA-Z0-9_-]{11}$/.test(latestVideoId)) {
          setVideoId(latestVideoId);
        }
      }

      if (showFeedback) {
        setNotice(`Đã đồng bộ: ${fetchedFeed.length} bình luận đã hiển thị, ${fetchedCases.length} case cần kiểm duyệt.`);
      }
    } catch {
      if (!isCurrent()) return;
      appliedSync.current = sequence;
      setBackendOnline(false);
      setAnalyzerHealth(null);
      setPageSummaryError('Không kết nối được backend để tải tổng quan Page.');
      setPageSummaryLoading(false);
    }
  }, [onLogout, queueOrder, activePageId, syncScope]);

  const retryFailedLlm = useCallback(async (commentId: string) => {
    if (!backendOnline || retryingLlmCommentId !== null) return;
    setRetryingLlmCommentId(commentId);
    try {
      const response = await apiFetch(`${BACKEND_URL}/api/pipeline/comments/${encodeURIComponent(commentId)}/retry-llm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 404 && typeof payload.message === 'string' && payload.message.startsWith('Unknown route:')) {
          setNotice('Backend chưa nạp tính năng chạy lại LLM. Hãy khởi động lại backend ở cổng 8001 rồi thử lại.');
          return;
        }
        setNotice(typeof payload.message === 'string' ? payload.message : 'Backend chưa thể chạy lại LLM cho comment này.');
        return;
      }
      setNotice('Đã đưa comment vào hàng chờ LLM. Kết quả sẽ tự cập nhật.');
      await syncWithBackend(false);
    } catch {
      setNotice('Không kết nối được backend; comment chưa được đưa vào hàng chờ LLM.');
    } finally {
      setRetryingLlmCommentId(null);
    }
  }, [backendOnline, retryingLlmCommentId, syncWithBackend]);

  async function reviewAppeal(appealId: string, action: 'APPROVE' | 'HIDE', explanation: string): Promise<boolean> {
    try {
      const response = await apiFetch(`${BACKEND_URL}/api/moderation/appeals/${encodeURIComponent(appealId)}/decision`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, explanation }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(payload.message || 'Chưa lưu được kết quả xem lại kháng nghị.');
        await syncWithBackend(false);
        return false;
      }
      setNotice(action === 'APPROVE'
        ? 'Đã khôi phục bình luận và cho hiển thị trở lại.'
        : 'Đã giữ nguyên trạng thái ẩn sau khi xem xét kháng nghị.');
      await syncWithBackend(false);
      return true;
    } catch {
      setNotice('Không kết nối được backend; kết quả kháng nghị chưa được lưu.');
      return false;
    }
  }

  useEffect(() => {
    void syncWithBackend(false);
    const timer = window.setInterval(() => {
      void syncWithBackend(false);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [syncWithBackend]);

  const cases = useMemo(() => {
    if (!activePageId) return [];
    const activePlatform = moderatorPages.find((membership) => membership.page_id === activePageId)?.platform;
    const pageSamples = sampleCasesHidden ? [] : localCases.filter((item) => {
      const isYoutubeSample = item.id.startsWith('YT-');
      return activePlatform === 'youtube' ? isYoutubeSample : !isYoutubeSample;
    });
    return [...liveCases.filter((item) => item.page_id === activePageId), ...pageSamples];
  }, [activePageId, liveCases, localCases, moderatorPages, sampleCasesHidden]);
  const visiblePipelineComments = pipelinePageId === activePageId
    ? pipelineComments.filter((item) => item.page_id === activePageId)
    : [];
  const visiblePipelineTotal = pipelinePageId === activePageId ? pipelineTotal : 0;
  const visibleTotalIngested = totalIngestedPageId === activePageId ? totalIngested : 0;

  const visibleCases = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = cases.filter((item) => {
      const matchesFilter = filter === 'all'
        || (filter === 'needs-review' && item.status === 'needs-review')
        || (filter === 'appeals' && Boolean(item.appeal_id))
        || (filter === 'high-priority' && item.priority === 'High' && item.status === 'needs-review')
        || (filter === 'decided' && item.status === 'decided');
      const matchesQuery = !term || `${item.id} ${item.author} ${item.source} ${item.body}`.toLowerCase().includes(term);
      return matchesFilter && matchesQuery;
    });
    if (filter !== 'appeals') return filtered;
    return [...filtered].sort((left, right) => {
      const leftPending = left.appeal_status && left.appeal_status !== 'RESOLVED' ? 0 : 1;
      const rightPending = right.appeal_status && right.appeal_status !== 'RESOLVED' ? 0 : 1;
      return leftPending - rightPending;
    });
  }, [cases, filter, query]);
  const selectedCase = visibleCases.find((item) => item.id === selectedId) ?? visibleCases[0];
  const currentDraft = decisionDraft?.caseId === selectedCase?.id ? decisionDraft : null;
  const decisionAction = currentDraft?.action ?? null;
  const decisionExplanation = currentDraft?.explanation ?? '';
  function setDecisionAction(action: Decision) {
    if (selectedCase) setDecisionDraft({ caseId: selectedCase.id, action, explanation: '' });
  }
  function setDecisionExplanation(explanation: string) {
    if (selectedCase) setDecisionDraft({ caseId: selectedCase.id, action: decisionAction, explanation });
  }
  const viewMotion = useWorkspaceTransition(`${workspaceMode}/${page}/${activePageId}`);
  const selectedAuthorHiddenCount = selectedCase?.author_hidden_count ?? 0;
  useEffect(() => {
    setBanReason('');
    setBanReasonError('');
    setBanFormOpen(false);
  }, [selectedCase?.id, activePageId]);
  async function banSelectedAuthor() {
    if (!selectedCase?.author_user_id || banningAuthor) return;
    const reason = banReason.trim();
    if (!reason) {
      setBanReasonError('Vui lòng nhập lý do trước khi chặn Author khỏi Page.');
      document.getElementById('ban-reason')?.focus({ preventScroll: true });
      return;
    }
    setBanReasonError('');
    const existingComments = selectedCase.author_comment_count ?? 0;
    if (!window.confirm(`Chặn ${selectedCase.author} khỏi Page này và ẩn ${existingComments} bình luận hiện có trên Page?`)) return;
    setBanningAuthor(true);
    try {
      const response = await apiFetch(`/api/moderation/cases/${encodeURIComponent(selectedCase.id)}/ban-author`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
      const payload = await response.json();
      if (response.ok) {
        setBanReason('');
        setBanReasonError('');
        setBanFormOpen(false);
        setNotice(`Đã chặn Author khỏi Page và ẩn ${Number(payload.hidden_count ?? 0)} bình luận.`);
        await syncWithBackend(false);
      } else {
        setNotice(payload.message || 'Chưa thể chặn Author.');
      }
    } catch { setNotice('Không kết nối được backend.'); }
    finally { setBanningAuthor(false); }
  }
  const selectedModelLabels = selectedCase?.flagged_labels ?? [];
  const selectedLlmLabels = selectedCase?.llm_labels
    ? TOXICITY_LABELS.filter((label) => selectedCase.llm_labels?.[label])
    : [];
  const llmAgreesWithModel = selectedModelLabels.length === selectedLlmLabels.length
    && selectedModelLabels.every((label) => selectedLlmLabels.includes(label));
  const explanationSuggestions = selectedCase && decisionAction
    ? decisionExplanationSuggestions(
      decisionAction,
      selectedModelLabels,
      selectedLlmLabels,
      selectedCase.llm_evidence,
      selectedCase.llm_moderator_checks,
    )
    : [];

  async function decide() {
    if (!decisionAction) {
      setNotice('Hãy chọn kết quả kiểm duyệt trước.');
      return;
    }
    const explanation = decisionExplanation.trim();
    if (!explanation) {
      setNotice('Hãy giải thích ngắn gọn quyết định của bạn.');
      return;
    }
    if (!selectedCase) return;
    const action = decisionAction;

    if (selectedCase.id.startsWith('YT-')) {
      if (!backendOnline) {
        setNotice('Backend hiện không kết nối; quyết định chưa được lưu.');
        return;
      }
      try {
      const res = await apiFetch(`${BACKEND_URL}/api/moderation/cases/${selectedCase.id}/decision`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `dec-${selectedCase.id}-${Date.now()}`,
          },
          body: JSON.stringify({
            action,
            explanation,
            expected_version: selectedCase.row_version,
          }),
        });
        if (res.ok) {
          await syncWithBackend(false);
          setNotice(`${selectedCase.id}: ${decisionLabel(action)} đã được lưu trong SafeSpace.`);
          setDecisionDraft((draft) => draft === currentDraft ? null : draft);
          return;
        }
        if (res.status === 409) {
          await syncWithBackend(false);
          setNotice('Case vừa được cập nhật ở nơi khác. Đã tải lại dữ liệu; hãy kiểm tra trước khi quyết định tiếp.');
        } else {
          const errorData = await res.json().catch(() => null);
          setNotice(errorData?.message || 'Backend chưa lưu được quyết định. Vui lòng thử lại.');
        }
        return;
      } catch {
        setNotice('Không kết nối được Backend; quyết định chưa được lưu.');
        return;
      }
    }

    setLocalCases((previous) => previous.map((item) => item.id === selectedCase.id
      ? { ...item, status: 'decided', decision: action, reason: explanation, decision_explanation: explanation }
      : item));
    setNotice(`${selectedCase.id}: ${decisionLabel(action)} chỉ được lưu trong phiên minh họa.`);
    setDecisionDraft(null);
  }

  async function clearOldCommentData() {
    if (!backendOnline || clearingData) return;
    const confirmed = window.confirm(
      'Xóa toàn bộ bình luận, điểm model, hàng duyệt và quyết định đã lưu trên máy này? Không thể hoàn tác. Hãy dừng quét extension trước khi xóa. Các mục mẫu SS chỉ bị ẩn khỏi danh sách và có thể bật lại.'
    );
    if (!confirmed) return;

    setClearingData(true);
    try {
      const res = await apiFetch(`${BACKEND_URL}/api/comments`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'CLEAR_LOCAL_TEST_DATA' }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(payload?.message || 'Backend chưa xóa được dữ liệu. Vui lòng thử lại.');
        return;
      }

      window.localStorage.setItem(SAMPLE_CASES_HIDDEN_KEY, 'true');
      setSampleCasesHidden(true);
      setFilter('all');
      setQuery('');
      setSelectedId('');
      await syncWithBackend(false);
      setNotice(`Đã xóa ${payload.deleted_comments} bình luận, ${payload.deleted_cases} case và ${payload.deleted_decisions} quyết định. Có thể bắt đầu quét video mới.`);
    } catch {
      setNotice('Không kết nối được backend; dữ liệu chưa được xóa.');
    } finally {
      setClearingData(false);
    }
  }

  function restoreSampleCases() {
    window.localStorage.removeItem(SAMPLE_CASES_HIDDEN_KEY);
    setSampleCasesHidden(false);
  }

  function hideSampleCases() {
    window.localStorage.setItem(SAMPLE_CASES_HIDDEN_KEY, 'true');
    setSampleCasesHidden(true);
  }

  async function exportYoutubeDecisions() {
    if (!activePageId || exportingYoutube) return;
    setExportingYoutube(true);
    try {
      const response = await apiFetch(`/api/moderation/export/youtube?page_id=${encodeURIComponent(activePageId)}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(payload.message || 'Không xuất được danh sách quyết định.'); return; }
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (!items.length) { setNotice('Page này chưa có quyết định cuối cùng để xuất.'); return; }
      const columns: [string, string][] = [
        ['case_id', 'case_id'], ['comment_id', 'comment_id'], ['video_id', 'video_id'],
        ['external_author', 'external_author'], ['body', 'comment'], ['decision', 'decision'],
        ['reason', 'reason'], ['decision_explanation', 'decision_explanation'], ['decided_at', 'decided_at'],
      ];
      const cell = (value: unknown) => {
        let text = String(value ?? '').replace(/[\r\n]+/g, ' ');
        if (/^[=+@\-\t]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const csv = ['\uFEFF' + columns.map(([, label]) => cell(label)).join(','), ...items.map((item: Record<string, unknown>) => columns.map(([key]) => cell(item[key])).join(','))].join('\r\n');
      const objectUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `safespace-youtube-decisions-${activePageId}.csv`;
      link.click();
      URL.revokeObjectURL(objectUrl);
      setNotice(`Đã xuất ${items.length} comment đã quyết định ẩn. Dùng danh sách này để thao tác thủ công trên YouTube.`);
    } catch {
      setNotice('Không kết nối được backend; chưa xuất được danh sách.');
    } finally {
      setExportingYoutube(false);
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = comment.trim();
    if (!body) return;

    if (backendOnline) {
      try {
        const res = await apiFetch(`${BACKEND_URL}/api/comments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `manual-${Date.now()}`,
          },
          body: JSON.stringify({
            body,
            author: 'You · Embed Lab',
            source: `YouTube (${videoId})`,
            video_id: videoId,
            time: 'Just now',
          }),
        });
        if (res.ok) {
          const payload = await res.json();
          setComment('');
          await syncWithBackend(false);
          if (payload.analysis_status === 'PENDING' || payload.content_status === 'PENDING') {
            setNotice('Backend đã nhận bình luận và xếp vào hàng chờ phân tích. Kết quả sẽ tự cập nhật sau.');
          } else if (payload.content_status === 'HELD') {
            setNotice('Bình luận có dấu hiệu vi phạm (HELD) -> Đã chuyển sang Review Queue để Moderator duyệt!');
          } else {
            setNotice('Bình luận an toàn (PUBLISHED) -> Đã hiển thị trong thảo luận!');
          }
          return;
        }
        const errorData = await res.json().catch(() => null);
        setNotice(errorData?.message || 'Backend chưa nhận được bình luận. Vui lòng thử lại.');
        return;
      } catch {
        setNotice('Không kết nối được Backend; bình luận chưa được gửi.');
        return;
      }
    }

    setEmbedComments((previous) => [{ author: 'You · local demo', body, time: 'Just now' }, ...previous]);
    setComment('');
    setNotice('Sample comment added locally.');
  }

  const safeVideoId = /^[a-zA-Z0-9_-]{11}$/.test(videoId) ? videoId : '';
  const openCases = cases.filter((item) => item.status === 'needs-review').length;
  const openAppealsCount = cases.filter((item) => Boolean(item.appeal_id && item.appeal_status !== 'RESOLVED')).length;
  const highPriority = cases.filter((item) => item.status === 'needs-review' && item.priority === 'High').length;
  const totalPendingCommentsAcrossPages = pageSummaries.reduce((total, summary) => total + summary.pending_comments, 0);

  return (
    <div className={`app-shell moderator-shell ${workspaceMode === 'moderation' ? 'ops-workspace' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar" aria-label="Điều hướng moderator">
        <div className="brand-lockup">
          <div className="brand-mark"><ShieldCheck size={21} strokeWidth={2.2} /></div>
          <div className="brand-copy"><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div>
          <button className="icon-button collapse-button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-avatar">S</div>
          <div className="workspace-copy"><small>WORKSPACE</small><strong>SafeSpace Studio</strong></div>
        </div>

        {SYSTEM_CONTROL_ENABLED && <div className="mode-switcher" role="group" aria-label="Chọn khu vực làm việc">
          <button type="button" aria-label="Mở dashboard kiểm duyệt" title="Dashboard kiểm duyệt" aria-pressed={workspaceMode === 'moderation'} className={workspaceMode === 'moderation' ? 'selected' : ''} onClick={() => switchWorkspaceMode('moderation')}>
            <LayoutDashboard size={16} /><span>Kiểm duyệt</span>
          </button>
          <button type="button" aria-label="Mở dashboard điều khiển hệ thống" title="Dashboard điều khiển hệ thống" aria-pressed={workspaceMode === 'system'} className={workspaceMode === 'system' ? 'selected' : ''} onClick={() => switchWorkspaceMode('system')}>
            <Settings2 size={16} /><span>Điều khiển hệ thống</span>
          </button>
        </div>}

        <div className="nav-label">{workspaceMode === 'system' ? 'ĐIỀU KHIỂN HỆ THỐNG' : 'KIỂM DUYỆT'}</div>
        <nav className="primary-nav" aria-label={workspaceMode === 'system' ? 'Điều hướng điều khiển hệ thống' : 'Điều hướng kiểm duyệt'}>
          {workspaceMode === 'moderation' ? <>
            <button className={`nav-item ${page === 'queue' ? 'active' : ''}`} onClick={() => setPage('queue')} aria-current={page === 'queue' ? 'page' : undefined}>
              <LayoutDashboard size={18} /><span>Kiểm duyệt bình luận</span><span className="nav-count">{openCases + openAppealsCount}</span>
            </button>
            <button className={`nav-item ${page === 'posts' ? 'active' : ''}`} onClick={() => setPage('posts')} aria-current={page === 'posts' ? 'page' : undefined}>
              <FileText size={18} /><span>Bài viết Website</span><span className="nav-count">{moderatorWebPages.length}</span>
            </button>
            <button className={`nav-item ${page === 'authors' ? 'active' : ''}`} onClick={() => setPage('authors')} aria-current={page === 'authors' ? 'page' : undefined}>
              <Users size={18} /><span>Kiểm duyệt Author</span>
            </button>
          </> : <>
            <button className={`nav-item ${page === 'pipeline' ? 'active' : ''}`} onClick={() => setPage('pipeline')} aria-current={page === 'pipeline' ? 'page' : undefined}>
              <Inbox size={18} /><span>Pipeline bình luận</span><span className="nav-beta">DEMO</span>
            </button>
            <button className={`nav-item ${page === 'model-test' ? 'active' : ''}`} onClick={() => setPage('model-test')} aria-current={page === 'model-test' ? 'page' : undefined}>
              <BrainCircuit size={18} /><span>Kiểm tra mô hình</span><span className="nav-beta">LLM</span>
            </button>
          </>}
        </nav>

        <div className="sidebar-bottom">
          {workspaceMode === 'moderation' && moderatorPages.find((membership) => membership.page_id === activePageId)?.platform === 'youtube' && <div className="help-card">
            <div className="help-icon"><FileText size={16} /></div>
            <strong>Tiện ích YouTube</strong>
            <p>Mở video YouTube và bấm Quét trên Extension để đẩy cmt về đây.</p>
            <button onClick={() => void syncWithBackend(true)}>Đồng bộ ngay <ArrowUpRight size={13} /></button>
          </div>}
          <div className="profile-row workspace-account-row">
            <div className="profile-avatar workspace-account-avatar">{userInitials(user.display_name)}</div>
            <div className="profile-copy workspace-account-copy"><strong>{user.display_name}</strong><small>Moderator</small></div>
            <button className="profile-logout workspace-account-logout" type="button" onClick={onLogout} aria-label="Đăng xuất" title="Đăng xuất"><LogOut size={16} aria-hidden="true" /></button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>SafeSpace Studio</span><span className="crumb-slash">/</span><strong>{workspaceMode === 'system' ? 'Điều khiển hệ thống' : page === 'queue' ? 'Kiểm duyệt bình luận' : page === 'posts' ? 'Bài viết Website' : page === 'authors' ? 'Kiểm duyệt Author' : 'Thử nghiệm nhúng'}</strong></div>
          <div className="topbar-actions">
            <span className="env-pill">
              <span className="status-dot" />
              {backendOnline ? `Backend đang chạy · ${visibleTotalIngested} bình luận` : 'Môi trường mẫu'}
            </span>
            {workspaceMode === 'system' && moderatorPages.length > 0 && <label className="page-scope-label"><span>Page đang theo dõi</span><select className="page-scope-select" aria-label="Chọn Page đang theo dõi pipeline" value={activePageId} onChange={(event) => setActivePageId(event.target.value)}>{moderatorPages.map((membership) => <option key={membership.page_id} value={membership.page_id}>{membership.page_name} · {platformLabel(membership.platform)}</option>)}</select></label>}
            {(user.roles?.length ?? 0) > 1 && <button type="button" className="workspace-switch-button" onClick={onSwitchRole}>Đổi vai trò</button>}
            <button
              type="button"
              className="theme-toggle"
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              aria-pressed={theme === 'light'}
              title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
              <span>{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
            </button>
            <div className="top-avatar" aria-label={`Signed in as ${user.display_name}`}>{userInitials(user.display_name)}</div>
          </div>
        </header>

        <div ref={viewMotion} className="page-content">
          {SYSTEM_CONTROL_ENABLED && <div className="mobile-mode-switcher" role="group" aria-label="Chọn khu vực làm việc">
            <button type="button" aria-pressed={workspaceMode === 'moderation'} className={workspaceMode === 'moderation' ? 'selected' : ''} onClick={() => switchWorkspaceMode('moderation')}><LayoutDashboard size={16} /> Kiểm duyệt</button>
            <button type="button" aria-pressed={workspaceMode === 'system'} className={workspaceMode === 'system' ? 'selected' : ''} onClick={() => switchWorkspaceMode('system')}><Settings2 size={16} /> Điều khiển hệ thống</button>
          </div>}
          {workspaceMode === 'moderation' && (page === 'queue' || page === 'posts' || page === 'authors') && <div className="moderation-page-picker">
            <span className="moderation-page-picker-label">Page được phân công</span>
            <div className="moderation-page-switch" role="group" aria-label={`Chọn Page ${page === 'queue' ? 'kiểm duyệt bình luận' : page === 'posts' ? 'đăng bài viết Website' : 'kiểm duyệt Author'}`}>
              {moderatorPages.map((membership) => <button key={membership.page_id} type="button" aria-pressed={membership.page_id === activePageId} className={membership.page_id === activePageId ? 'selected' : ''} onClick={() => setActivePageId(membership.page_id)}>
                <strong>{membership.page_name}</strong>
                <small>{platformLabel(membership.platform)}</small>
              </button>)}
              {!moderatorPages.length && <span className="moderation-page-empty">Chưa được phân công Page</span>}
            </div>
          </div>}
          {workspaceMode === 'moderation' && page === 'queue' && <div className="moderation-page-context" role="status" aria-live="polite">
            <Users size={15} aria-hidden="true" />
            <span>Đang kiểm duyệt Page</span>
            <strong>{activeModeratorPage ? `${activeModeratorPage.page_name} · ${platformLabel(activeModeratorPage.platform)}` : 'Chưa được phân công Page'}</strong>
            {activeModeratorPage?.platform === 'web' && (
              <button type="button" className="moderation-context-post-link" onClick={() => setPage('posts')}>
                <FileText size={14} aria-hidden="true" /> Đăng &amp; xem bài viết
              </button>
            )}
          </div>}
          {workspaceMode === 'moderation' && page === 'queue' && <section className="moderator-page-overview panel" aria-labelledby="moderator-page-overview-title">
            <div className="moderator-page-overview-heading">
              <div>
                <h2 id="moderator-page-overview-title">Tổng quan các Page được giao</h2>
                <p>Số case đang chờ moderator quyết định và các moderator phụ trách Page.</p>
              </div>
              <span className="moderator-page-overview-total" role="status" aria-live="polite" aria-atomic="true">
                {pageSummaryLoading ? 'Đang cập nhật' : pageSummaryError ? 'Số liệu chưa cập nhật' : `${totalPendingCommentsAcrossPages} bình luận chờ · ${pageSummaries.length} Page`}
              </span>
            </div>
            {pageSummaryError && pageSummaries.length > 0 && <p className="moderator-page-overview-empty" role="status">Đang hiển thị số liệu từ lần tải thành công gần nhất.</p>}
            {pageSummaryError && pageSummaries.length === 0 ? <div className="moderator-page-overview-empty" role="status">{pageSummaryError}</div>
              : pageSummaryLoading && pageSummaries.length === 0 ? <div className="moderator-page-overview-empty" role="status">Đang tải số liệu các Page…</div>
                : pageSummaries.length === 0 ? <div className="moderator-page-overview-empty">Chưa được phân công vào Page nào.</div>
                  : <div className="moderator-page-overview-scroll" role="region" aria-label="Bảng tổng quan Page; có thể cuộn ngang trên màn hình nhỏ" tabIndex={0}>
                    <table className="moderator-page-overview-table">
                      <thead><tr><th scope="col">Page</th><th scope="col">Còn chờ xem xét</th><th scope="col">Moderator phụ trách</th></tr></thead>
                      <tbody>{pageSummaries.map((summary) => <tr key={summary.page_id} className={summary.page_id === activePageId ? 'current-page' : ''}>
                        <td><div className="moderator-overview-page-cell"><button type="button" onClick={() => setActivePageId(summary.page_id)} aria-current={summary.page_id === activePageId ? 'page' : undefined}>{summary.page_name}</button><span>{platformLabel(summary.platform)}</span>{summary.page_id === activePageId && <small className="moderator-overview-current">Đang xem</small>}</div></td>
                        <td><span className={`moderator-open-count ${summary.pending_comments > 0 ? 'has-open' : 'is-clear'}`}>{summary.pending_comments}</span><small>bình luận cần duyệt</small></td>
                        <td>{summary.moderators?.length ? <div className="moderator-assigned-cell">{summary.moderators.map((member) => <span className="moderator-assigned-chip" key={member.user_id}>{member.display_name}</span>)}</div> : <span className="moderator-primary-missing">Chưa phân công</span>}</td>
                      </tr>)}</tbody>
                    </table>
                  </div>}
          </section>}
          {workspaceMode === 'system' ? <div className="prototype-notice system-control-notice" role="note">
            <div className="notice-mark"><ShieldAlert size={17} /></div>
            <div>
              <strong>Pipeline có thể xem bình luận thật từ backend</strong>
              <span>Chọn “Bình luận thật” để xem các comment trong database cùng trạng thái model, LLM và moderator. Chế độ demo bên cạnh chỉ minh họa, không thay đổi dữ liệu.</span>
            </div>
            <span className="inactive-pill"><span /> {backendOnline ? 'Backend kết nối' : 'Backend chưa chạy'}</span>
          </div> : page === 'queue' ? <div className="prototype-notice" role="note">
            <div className="notice-mark"><ShieldAlert size={17} /></div>
            <div>
              <strong>
                {backendOnline
                  ? `Đã nhận ${visibleTotalIngested} bình luận · ${pendingAnalysis} chờ phân tích · ${openCases + openAppealsCount} bình luận cần duyệt`
                  : 'Chế độ minh họa · dữ liệu mẫu'}
              </strong>
              <span>
                {backendOnline
                  ? `Backend nhận bình luận ngay rồi model xử lý nền. Model đang phân tích ${processingAnalysis}; LLM có ${pendingLlm} chờ và ${processingLlm} đang chạy.`
                  : 'Các bình luận và điểm số ở đây là dữ liệu minh họa. Khởi động backend ở cổng 8000 để nhận bình luận YouTube thật.'}
              </span>
            </div>
            <span className="inactive-pill"><span /> {backendOnline ? 'Backend đã kết nối' : 'Backend chưa chạy'}</span>
          </div> : null}

          {workspaceMode === 'system' ? <>
            <div className="page-heading system-control-heading">
              <div><div className="eyebrow"><span className="eyebrow-line" /> VẬN HÀNH HỆ THỐNG</div><h1>Điều khiển hệ thống</h1><p>Theo dõi luồng xử lý bình luận và kiểm tra chất lượng model.</p></div>
              <span className="system-access-note"><Shield size={15} /> Khu vực Moderator</span>
            </div>
            <section className="metric-grid system-metric-grid" aria-label="Trạng thái hệ thống">
              <Metric icon={<Inbox size={17} />} label="Backend" value={backendOnline ? 'ON' : 'OFF'} detail={backendOnline ? 'API đang kết nối' : 'Khởi động backend để tiếp tục'} tone="green" />
              <Metric icon={<MessageCircle size={17} />} label="Bình luận đã nhận" value={String(visibleTotalIngested)} detail={activeModeratorPage ? `Bình luận trên ${activeModeratorPage.page_name}` : 'Bình luận trên Page đang chọn'} tone="blue" />
              <Metric icon={<Clock3 size={17} />} label="Đang chờ / xử lý" value={`${pendingAnalysis} / ${processingAnalysis}`} detail="Hàng đợi model hiện tại" tone="amber" />
              <Metric icon={<BrainCircuit size={17} />} label="LLM kiểm duyệt" value={llmConfigured ? 'ON' : 'OFF'} detail={`Chỉ case bị gắn cờ · ${pendingLlm} chờ · ${processingLlm} đang chạy`} tone="violet" />
            </section>
            <section className={`active-model-card ${backendOnline ? 'is-online' : 'is-offline'} ${analyzerHealth?.mode === 'heuristic_fallback' ? 'is-fallback' : ''}`} aria-label="Model đang chạy">
              <div className="active-model-icon"><BrainCircuit size={20} aria-hidden="true" /></div>
              <div className="active-model-copy">
                <span>MODEL ĐANG CHẤM BÌNH LUẬN</span>
                <strong>{backendOnline ? analyzerName(analyzerHealth?.displayName, analyzerHealth?.mode) : 'Chưa lấy được trạng thái model'}</strong>
                <p>{!backendOnline
                  ? 'Kết nối backend để xem model và phiên bản đang chạy.'
                  : analyzerHealth?.mode === 'heuristic_fallback'
                    ? 'Backend đang dùng heuristic dự phòng; chưa nạp model ML.'
                    : 'Model trả điểm sáu nhãn; comment bị gắn cờ sẽ đi tiếp qua LLM và moderator.'}</p>
              </div>
              <div className="active-model-meta">
                <span className="active-model-status"><i />{!backendOnline ? 'Backend chưa chạy' : analyzerHealth?.mode === 'heuristic_fallback' ? 'Đang dùng dự phòng' : 'Đang hoạt động'}</span>
                {analyzerHealth?.releaseId && <code title="Mã phiên bản model">{analyzerHealth.releaseId}</code>}
                {analyzerHealth?.device && /^(cpu|cuda(?::\d+)?)$/i.test(analyzerHealth.device) && <small>{analyzerHealth.device.toUpperCase()}</small>}
              </div>
            </section>
            {page === 'pipeline' ? <PipelineDemoPage backendOnline={backendOnline} llmConfigured={llmConfigured} comments={visiblePipelineComments} totalCount={visiblePipelineTotal} onRetryLlm={(commentId) => void retryFailedLlm(commentId)} retryingLlmCommentId={retryingLlmCommentId} /> : <ModelTestPage backendOnline={backendOnline} />}
          </> : page === 'queue' ? (
            <>
              <div className="page-heading">
                <div><div className="eyebrow"><span className="eyebrow-line" /> KHÔNG GIAN KIỂM DUYỆT</div><h1>Hàng đợi kiểm duyệt</h1><p>Xem từng bình luận bị gắn cờ và ghi lại quyết định có căn cứ.</p></div>
                <div className="page-heading-actions">
                  {sampleCasesHidden ? <button className="button-secondary" onClick={restoreSampleCases}><Sparkles size={14} /> Hiện case mẫu</button> : <button className="button-secondary" onClick={hideSampleCases}><Sparkles size={14} /> Ẩn case mẫu</button>}
                  <button className="button-secondary export-button" onClick={() => void syncWithBackend(true)} disabled={!activePageId}><ArrowDownUp size={15} /> Đồng bộ Page</button>
                  {moderatorPages.find((membership) => membership.page_id === activePageId)?.platform === 'youtube' && <button className="button-secondary export-button" onClick={() => void exportYoutubeDecisions()} disabled={!backendOnline || exportingYoutube}><ArrowUpRight size={14} />{exportingYoutube ? 'Đang xuất…' : 'Xuất danh sách cần ẩn/ban'}</button>}
                  {user.roles?.includes('community_admin') && <button className="button-danger clear-data-button" onClick={() => void clearOldCommentData()} disabled={!backendOnline || clearingData} title="Xóa toàn bộ dữ liệu bình luận thử nghiệm trong backend cục bộ">
                    <Trash2 size={14} /> {clearingData ? 'Đang xóa…' : 'Xóa dữ liệu cũ'}
                  </button>}
                </div>
              </div>

              <section className="metric-grid" aria-label="Tóm tắt hàng đợi kiểm duyệt">
                <Metric icon={<Inbox size={17} />} label="Cần xem xét" value={String(openCases).padStart(2, '0')} detail={`${liveCases.filter((c) => c.status === 'needs-review').length} từ backend${openAppealsCount > 0 ? ` · ${openAppealsCount} kháng nghị` : ''}`} tone="blue" />
                <Metric icon={<Flag size={17} />} label="Ưu tiên cao" value={String(highPriority).padStart(2, '0')} detail="Severe / Threat / Hate" tone="amber" />
                <Metric icon={<UserRound size={17} />} label="Bình luận đã nhận" value={String(visibleTotalIngested).padStart(2, '0')} detail={activeModeratorPage ? `Trên ${activeModeratorPage.page_name}` : 'Bình luận của Page đang chọn'} tone="violet" />
                <Metric icon={<Clock3 size={17} />} label="Backend API" value={backendOnline ? 'Bật' : 'Tắt'} detail={`${pendingAnalysis} chờ · ${processingAnalysis} đang xử lý`} tone="green" />
              </section>

              <div className="workbench">
                <section className="queue-panel panel" aria-label="Danh sách bình luận cần kiểm duyệt">
                  <div className="panel-heading queue-heading">
                    <div><div className="panel-title-row"><h2>Bình luận cần kiểm duyệt</h2><span className="count-bubble">{visibleCases.length}</span></div><p>Bình luận được chuyển từ YouTube, SafeSpace và dữ liệu mẫu</p></div>
                    <button className="icon-button subtle" aria-label="Chỉ xem bình luận cần duyệt" onClick={() => setFilter('needs-review')}><Filter size={16} /></button>
                  </div>
                  <div className="queue-controls">
                    <label className="search-box"><Search size={15} /><input aria-label="Tìm bình luận cần kiểm duyệt" placeholder="Tìm theo tên, nội dung hoặc mã..." value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></label>
                    <label className="queue-sort">Thứ tự
                      <select aria-label="Thứ tự bình luận" value={queueOrder} onChange={(event) => setQueueOrder(event.target.value as QueueOrder)}>
                        <option value="priority">Ưu tiên</option>
                        <option value="oldest">Cũ trước</option>
                        <option value="newest">Mới trước</option>
                      </select>
                    </label>
                    <div className="filter-tabs" role="group" aria-label="Lọc bình luận">
                      {filters.map((item) => <button key={item.id} aria-pressed={filter === item.id} className={filter === item.id ? 'selected' : ''} onClick={() => setFilter(item.id)}>
                        {item.label}
                        {item.id === 'needs-review' && <span>{openCases}</span>}
                        {item.id === 'appeals' && <span className={openAppealsCount > 0 ? 'appeal-count' : undefined}>{openAppealsCount}</span>}
                      </button>)}
                    </div>
                  </div>
                  <div ref={queueMotion} className="case-list" aria-label="Danh sách bình luận">
                    {!activePageId ? <div className="empty-state"><Users size={20} /><strong>Chưa được phân công vào Page</strong><span>Hãy nhờ Community Admin cấp quyền Moderator cho ít nhất một Page.</span></div> : visibleCases.length ? visibleCases.map((item) => (
                      <button key={item.id} aria-pressed={selectedCase?.id === item.id} className={`case-row ${selectedCase?.id === item.id ? 'selected' : ''}`} onClick={() => { setSelectedId(item.id); setDecisionDraft(null); setNotice(''); }}>
                        <div className={`case-avatar avatar-${item.initials.charCodeAt(0) % 4}`}>{item.initials}</div>
                        <div className="case-main">
                          <div className="case-meta"><strong>{item.author}</strong><span>{item.time}</span></div>
                          <div className="case-source"><MessageCircle size={12} /> {item.source}</div>
                          {item.post_id && <div className="case-post-ref"><FileText size={11} aria-hidden="true" /> {postDisplayTitle({ title: item.post_title, body: item.post_body })}</div>}
                          <p>{commentPreview(item.body)}</p>
                          <div className="case-tags">
                            <span className={item.priority === 'High' && item.status !== 'decided' ? 'priority-tag high' : 'priority-tag'}>{item.priority === 'High' && item.status !== 'decided' ? <CircleAlert size={11} /> : <Clock3 size={11} />}{item.status === 'decided' ? decisionLabel(item.decision) : item.priority === 'High' ? 'Ưu tiên cao' : 'Cần xem xét'}</span>
                            {item.appeal_id && (
                              <span className={`priority-tag ${item.appeal_status === 'RESOLVED' ? 'appeal-resolved' : 'appeal'}`}>
                                <Scale size={11} aria-hidden="true" />
                                {item.appeal_status === 'RESOLVED'
                                  ? (item.appeal_outcome === 'CancelledByBan' ? 'Kháng nghị đã đóng do chặn' : item.appeal_outcome === 'Approved' ? 'Đã khôi phục' : 'Kháng nghị · Giữ ẩn')
                                  : 'Kháng nghị chờ duyệt'}
                              </span>
                            )}
                            <span className="case-id">{item.id}</span>
                          </div>
                        </div>
                      </button>
                    )) : <div className="empty-state"><Search size={20} /><strong>Không tìm thấy bình luận</strong><span>Thử đổi từ khóa hoặc bộ lọc.</span></div>}
                  </div>
                  <div className="queue-footer"><span>Đang hiển thị {visibleCases.length}/{cases.length} bình luận ({liveCases.length} từ backend)</span><button onClick={() => void syncWithBackend(true)}>Làm mới <ArrowDownUp size={12} /></button></div>
                </section>

                {selectedCase ? <section className="detail-panel panel" aria-label={`Chi tiết bình luận ${selectedCase.id}`}>
                  <div key={selectedCase.id} className="detail-topline workspace-reveal"><span className="case-id-large">{selectedCase.id}</span><div className="detail-tools"><span className="review-state"><span />{selectedCase.status === 'decided' ? 'Đã ghi quyết định' : 'Đang chờ duyệt'}</span></div></div>
                  <div className="detail-author">
                    <div className={`author-avatar avatar-${selectedCase.initials.charCodeAt(0) % 4}`}>{selectedCase.initials}</div>
                    <div className="detail-author-copy">
                      <div className="detail-author-heading">
                        <strong>{selectedCase.author}</strong>
                        {selectedCase.author_user_id && selectedCase.author_user_id !== user.user_id && <button
                          type="button"
                          className={`author-hidden-count ${selectedAuthorHiddenCount > 3 ? 'is-attention' : ''}`}
                          aria-label={`Trên Page này đã ẩn ${selectedAuthorHiddenCount} bình luận của ${selectedCase.author}. ${banFormOpen ? 'Đóng' : 'Mở'} form chặn Author.`}
                          aria-expanded={banFormOpen}
                          aria-controls="moderator-ban-form"
                          onClick={() => setBanFormOpen((open) => !open)}
                        >
                          {selectedAuthorHiddenCount > 3 && <CircleAlert size={14} aria-hidden="true" />}
                          <span>Ẩn {selectedAuthorHiddenCount} cmt</span>
                          <ChevronDown size={14} aria-hidden="true" />
                        </button>}
                      </div>
                      <span>Người gửi bình luận <i /> {selectedCase.time}</span>
                    </div>
                  </div>
                  {selectedCase.author_user_id && selectedCase.author_user_id !== user.user_id && <div id="moderator-ban-form" className="moderator-ban-control" hidden={!banFormOpen}>
                    <label className="moderator-ban-label" htmlFor="ban-reason">
                      <span>Lý do chặn Author <abbr className="moderator-ban-asterisk" aria-hidden="true">*</abbr></span>
                      <span className="moderator-ban-required">Bắt buộc</span>
                    </label>
                    <textarea
                      id="ban-reason"
                      value={banReason}
                      onChange={(event) => {
                        setBanReason(event.target.value);
                        if (event.target.value.trim()) setBanReasonError('');
                      }}
                      maxLength={2000}
                      rows={2}
                      required
                      aria-required="true"
                      aria-invalid={Boolean(banReasonError)}
                      aria-describedby={banReasonError ? 'ban-reason-hint ban-reason-error' : 'ban-reason-hint'}
                      placeholder="Nêu lý do chặn khỏi Page…"
                    />
                    <p className="moderator-ban-hint" id="ban-reason-hint">Lý do sẽ được lưu cùng thao tác chặn.</p>
                    {banReasonError && <p className="moderator-ban-error" id="ban-reason-error" role="alert"><CircleAlert size={14} aria-hidden="true" />{banReasonError}</p>}
                    <button type="button" className="button-danger" disabled={banningAuthor} aria-busy={banningAuthor} onClick={() => void banSelectedAuthor()}>{banningAuthor ? 'Đang xử lý…' : 'Chặn Author khỏi Page'}</button>
                  </div>}
                  <div className="source-card"><div className="source-icon"><Play size={13} fill="currentColor" /></div><div><small>{selectedCase.source === 'SafeSpace Dashboard' ? 'NGUỒN BÌNH LUẬN' : 'BÌNH LUẬN TRÊN'}</small><strong>{selectedCase.source}</strong></div></div>
                  {selectedCase.post_id && (
                    <section className="moderator-post-context" aria-label="Ngữ cảnh bài viết được bình luận">
                      <div className="moderator-post-context-label"><FileText size={13} aria-hidden="true" /> BÀI VIẾT ĐƯỢC BÌNH LUẬN</div>
                      <strong>{postDisplayTitle({ title: selectedCase.post_title, body: selectedCase.post_body })}</strong>
                      {selectedCase.post_body && <p>{selectedCase.post_body}</p>}
                    </section>
                  )}

                  <section className="content-section"><div className="section-heading"><div><h3>Nội dung bình luận</h3></div></div><blockquote>{selectedCase.body}</blockquote></section>

                  <section className="signals-section"><div className="section-heading"><div><h3>Điểm 6 nhãn độc hại</h3><span>{selectedCase.score_source ? `Kết quả model (${selectedCase.score_source})` : 'Điểm minh họa · chưa phải kết quả model'}</span></div><span className="synthetic-tag"><Sparkles size={11} />{selectedCase.source === 'SafeSpace Dashboard' ? 'DASHBOARD' : selectedCase.score_source ? 'LIVE' : 'MẪU'}</span></div>
                    <div className="signal-list">{Object.entries(selectedCase.signals).map(([label, value]) => <div className="signal-row" key={label}><span>{label}</span><div className="signal-track"><i className={value >= 0.50 ? 'signal-high' : value >= 0.20 ? 'signal-mid' : ''} style={{ width: `${Math.max(2, value * 100)}%` }} /></div><strong>{value.toFixed(2)}</strong></div>)}</div>
                    <p className="signal-footnote"><CircleAlert size={13} /> Điểm số chỉ hỗ trợ phân luồng; Moderator đưa ra quyết định cuối cùng.</p>
                  </section>

                  {selectedCase.score_source ? <section className="llm-opinion-panel" aria-label="Ý kiến thứ hai từ LLM">
                    <div className="llm-opinion-heading"><div><h3>Ý kiến thứ hai từ LLM</h3><span>Chỉ chạy sau khi model gắn cờ · không tự quyết định</span></div><BrainCircuit size={18} /></div>
                    {selectedCase.llm_status === 'COMPLETED' ? <>
                      <div className="llm-comparison-grid"><div><span>Nhãn model</span><strong>{labelsToText(selectedModelLabels)}</strong></div><div><span>Nhãn LLM</span><strong>{labelsToText(selectedLlmLabels)}</strong></div></div>
                      <div className={`llm-agreement ${llmAgreesWithModel ? 'agrees' : 'differs'}`}>{llmAgreesWithModel ? 'Model và LLM đang đồng ý về nhãn.' : 'Model và LLM đang có ý kiến khác nhau.'} Moderator vẫn là người quyết định.</div>
                      <LlmExplanation evidence={selectedCase.llm_evidence} policyReferences={selectedCase.llm_policy_references} reason={selectedCase.llm_reason} moderatorChecks={selectedCase.llm_moderator_checks} hasPositiveLabels={selectedLlmLabels.length > 0} showAdvisory />
                      {selectedCase.content_status === 'HELD' && !selectedCase.decision && selectedCase.comment_id && (selectedCase.llm_moderator_checks == null || selectedCase.llm_policy_references == null) && <div className="pipeline-llm-retry">
                        <button type="button" disabled={!backendOnline || !llmConfigured || retryingLlmCommentId !== null} onClick={() => void retryFailedLlm(selectedCase.comment_id!)}>
                          <Sparkles size={13} aria-hidden="true" />
                          {retryingLlmCommentId === selectedCase.comment_id ? 'Đang xếp hàng…' : 'Cập nhật giải thích LLM'}
                        </button>
                        <small>{!backendOnline ? 'Backend chưa kết nối.' : !llmConfigured ? 'Cần cấu hình OpenRouter rồi khởi động lại backend.' : 'Chạy lại phần LLM để bổ sung các mục kiểm tra cho moderator.'}</small>
                      </div>}
                    </> : <p className="llm-opinion-state">{selectedCase.llm_status === 'PENDING' ? 'Đang chờ LLM trong hàng đợi.' : selectedCase.llm_status === 'PROCESSING' ? 'LLM đang kiểm tra bình luận.' : selectedCase.llm_status === 'FAILED' ? `${llmErrorMessage(selectedCase.llm_error_code)} Bình luận vẫn được giữ để moderator xem.` : selectedCase.llm_status === 'CANCELLED' ? 'Moderator đã ra quyết định trước khi LLM bắt đầu.' : selectedCase.llm_status === 'NOT_REQUESTED' ? 'Model chưa chuyển bình luận này sang bước LLM.' : selectedCase.analysis_status === 'FAILED' ? 'Model chưa chấm thành công nên không chuyển sang LLM. Cần moderator xem thủ công.' : 'Model đã giữ bình luận; đang chờ bước kiểm tra tiếp theo.'}</p>}
                  </section> : <section className="llm-opinion-panel llm-opinion-placeholder" aria-label="Kết quả LLM">
                    <div className="llm-opinion-heading"><div><h3>Ý kiến thứ hai từ LLM</h3><span>Chỉ có sau khi model chấm bình luận thật và gắn cờ</span></div><BrainCircuit size={18} /></div>
                    <div className="llm-empty-state" role="status">
                      <span className="llm-empty-icon"><Sparkles size={17} aria-hidden="true" /></span>
                      <div><strong>Case mẫu chưa có kết quả LLM</strong><p>Điểm phía trên là dữ liệu minh họa, chưa được model hoặc LLM chấm. Chọn một bình luận thật từ backend đã được model gắn cờ để xem phần nhận định và bằng chứng.</p></div>
                      <span className="synthetic-tag">MẪU</span>
                    </div>
                  </section>}

                  {selectedCase.appeal_id && (
                    <CaseAppealPanel
                      key={selectedCase.appeal_id}
                      item={selectedCase}
                      currentUserId={user.user_id}
                      backendOnline={backendOnline}
                      onDecide={(action, explanation) => reviewAppeal(selectedCase.appeal_id!, action, explanation)}
                    />
                  )}

                  <div className="decision-box"><div className="decision-header"><div><h3>Quyết định của Moderator</h3><span>Chọn kết quả và ghi rõ lý do.</span></div><BadgeCheck size={19} /></div>
                    {selectedCase.status === 'decided' ? <div className="decision-done"><CheckCheck size={17} /><div><strong>{decisionLabel(selectedCase.decision)}</strong>{selectedCase.decision_explanation && <p>{selectedCase.decision_explanation}</p>}</div>{!selectedCase.comment_id && <button onClick={() => { setLocalCases((previous) => previous.map((item) => item.id === selectedCase.id ? { ...item, status: 'needs-review', decision: undefined, decision_explanation: undefined } : item)); setDecisionDraft(null); setNotice('Đã đưa case mẫu lại vào hàng chờ.'); }}>Mở lại case mẫu</button>}</div> : <>
                      <p className="reason-label decision-outcome-label">Chọn quyết định <span>Bắt buộc</span></p>
                      <div className="decision-actions" role="group" aria-label="Chọn quyết định của moderator">
                        <button type="button" aria-pressed={decisionAction === 'Approved'} className={`button-outline ${decisionAction === 'Approved' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Approved'); }}><ThumbsUp size={14} /> Duyệt</button>
                        <button type="button" aria-pressed={decisionAction === 'Hidden'} className={`button-danger ${decisionAction === 'Hidden' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Hidden'); }}><EyeOff size={14} /> Ẩn</button>
                        <button type="button" aria-pressed={decisionAction === 'Needs further review'} className={`button-secondary ${decisionAction === 'Needs further review' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Needs further review'); }}><Flag size={14} /> Chuyển xem xét</button>
                      </div>
                      {decisionAction && <section className="decision-suggestions" aria-label="Gợi ý giải thích">
                        <div><strong>Gợi ý giải thích</strong><small>Tham khảo nhãn model (${labelsToText(selectedModelLabels)}) và LLM (${labelsToText(selectedLlmLabels)}). Chọn mẫu phù hợp rồi chỉnh sửa nếu cần.</small></div>
                        <div className="decision-suggestion-list">{explanationSuggestions.map((suggestion, index) => <button type="button" key={`${suggestion}-${index}`} aria-pressed={decisionExplanation === suggestion} className={decisionExplanation === suggestion ? 'selected' : ''} onClick={() => setDecisionExplanation(suggestion)}><span>{suggestion}</span><small>{decisionExplanation === suggestion ? 'Đã chọn' : 'Dùng mẫu'}</small></button>)}</div>
                      </section>}
                      <label className="reason-label" htmlFor="decision-explanation">Giải thích quyết định <span>Bắt buộc · {decisionExplanation.trim().length}/2.000</span></label>
                      <textarea id="decision-explanation" className="decision-explanation" value={decisionExplanation} onChange={(event) => setDecisionExplanation(event.target.value.slice(0, 2000))} maxLength={2000} rows={3} placeholder="Vì sao bạn chọn kết quả này? Nêu bằng chứng hoặc ngữ cảnh liên quan." aria-describedby="decision-explanation-hint" aria-required="true" required />
                      <small id="decision-explanation-hint" className="decision-explanation-hint">Giải thích này sẽ được lưu cùng quyết định để có thể xem lại.</small>
                      <button type="button" className={`decision-submit ${decisionAction === 'Hidden' ? 'button-danger' : decisionAction === 'Approved' ? 'button-outline' : 'button-secondary'}`} disabled={!decisionAction || !decisionExplanation.trim()} onClick={() => void decide()}>
                        <BadgeCheck size={15} /> {decisionAction ? `Lưu quyết định: ${decisionAction === 'Approved' ? 'Duyệt' : decisionAction === 'Hidden' ? 'Ẩn' : 'Chuyển xem xét'}` : 'Chọn quyết định để lưu'}
                      </button>
                      <div className="local-only"><Shield size={13} /> {selectedCase.id.startsWith('YT-') && backendOnline ? 'Đã lưu trong backend SafeSpace.' : 'Chỉ lưu trong phiên minh họa.'}</div>
                    </>}
                  </div>
                </section> : null}
              </div>
            </>
          ) : page === 'posts' ? (
            <section className="moderator-posts-page" aria-labelledby="moderator-posts-title">
              <div className="page-heading">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> BÀI VIẾT WEBSITE</div>
                  <h1 id="moderator-posts-title">Đăng bài viết trên Page Website</h1>
                  <p>Chỉ các Page nền tảng Website được phép đăng bài viết để Author chọn bài và bình luận.</p>
                </div>
              </div>
              {activeModeratorPage?.platform === 'web' && activePageId ? (
                <PagePosts
                  pageId={activePageId}
                  pageName={activeModeratorPage.page_name}
                  canPublish
                  roleLabel="Moderator"
                />
              ) : (
                <section className="panel moderator-posts-nonweb">
                  <FileText size={22} aria-hidden="true" />
                  <strong>
                    {activeModeratorPage
                      ? `Page “${activeModeratorPage.page_name}” thuộc nền tảng ${platformLabel(activeModeratorPage.platform)}`
                      : 'Chưa có Page Website nào được phân công'}
                  </strong>
                  <p>
                    {moderatorWebPages.length > 0
                      ? 'Chức năng đăng bài viết chỉ áp dụng cho các Page nền tảng Website. Chọn một Page Website bên dưới để đăng và quản lý bài viết.'
                      : 'Tài khoản Moderator của bạn hiện chưa được phân công Page nền tảng Website nào. Hãy nhờ Community Admin phân công Page Website để đăng bài.'}
                  </p>
                  {moderatorWebPages.length > 0 && (
                    <div className="moderator-posts-web-shortcuts">
                      {moderatorWebPages.map((membership) => (
                        <button
                          key={membership.page_id}
                          type="button"
                          className="button-secondary"
                          onClick={() => setActivePageId(membership.page_id)}
                        >
                          <FileText size={14} aria-hidden="true" /> Mở {membership.page_name}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </section>
          ) : page === 'authors' ? (
            <ModeratorAuthorsPage
              pageId={activePageId}
              pageName={activeModeratorPage?.page_name ?? ''}
              currentUserId={user.user_id}
              onLogout={onLogout}
              onNotice={setNotice}
            />
          ) : page === 'embed' ? (
            <EmbedLab videoId={videoId} setVideoId={setVideoId} safeVideoId={safeVideoId} embedComments={embedComments} comment={comment} setComment={setComment} submitComment={submitComment} setNotice={setNotice} />
          ) : null}
          <footer className="page-footer"><span>SafeSpace <i /> YouTube Extension + Moderation Console</span><span>Made for safer conversations</span></footer>
        </div>
      </main>
      {notice && <div className="toast" role="status" aria-live="polite"><Check size={15} />{notice}<button aria-label="Dismiss message" onClick={() => setNotice('')}><X size={14} /></button></div>}
    </div>
  );
}

function commentPreview(body: string) {
  const characters = Array.from(body.replace(/\s+/g, ' ').trim());
  const limit = 160;
  return characters.length > limit ? `${characters.slice(0, limit).join('').trimEnd()}…` : characters.join('');
}

function CaseAppealPanel({ item, currentUserId, backendOnline, onDecide }: {
  item: ReviewCase;
  currentUserId: string;
  backendOnline: boolean;
  onDecide: (action: 'APPROVE' | 'HIDE', explanation: string) => Promise<boolean>;
}) {
  const [explanation, setExplanation] = useState('');
  const [actionPending, setActionPending] = useState<'APPROVE' | 'HIDE' | null>(null);
  const resolved = item.appeal_status === 'RESOLVED';
  const cancelledByBan = item.appeal_outcome === 'CancelledByBan';
  const isOwnComment = Boolean(item.author_user_id && item.author_user_id === currentUserId);

  async function submit(action: 'APPROVE' | 'HIDE') {
    const clean = explanation.trim();
    if (!clean || actionPending !== null) return;
    setActionPending(action);
    const ok = await onDecide(action, clean);
    if (ok) setExplanation('');
    setActionPending(null);
  }

  return (
    <section className="case-appeal-panel" aria-label="Kháng nghị từ Author">
      <div className="case-appeal-header">
        <div>
          <h3><Scale size={17} aria-hidden="true" /> Kháng nghị của Author</h3>
          {item.appeal_created_at && <time className="case-appeal-time" dateTime={item.appeal_created_at}>Gửi lúc {new Date(item.appeal_created_at).toLocaleString('vi-VN')}</time>}
        </div>
        <span className={`case-appeal-badge ${resolved ? (item.appeal_outcome === 'Approved' ? 'is-approved' : 'is-hidden') : 'is-pending'}`}>
          {resolved
            ? (cancelledByBan ? 'Đã đóng do chặn' : item.appeal_outcome === 'Approved' ? 'Đã khôi phục' : 'Giữ ẩn')
            : item.appeal_status === 'PENDING_ASSIGNMENT' ? 'Chờ phân công' : 'Đã phân công'}
        </span>
      </div>

      {item.appeal_status && <AppealProgress status={item.appeal_status} closed={cancelledByBan} />}

      <div className="case-appeal-context">

      {item.appeal_reason && (
        <div className="moderator-appeal-reason">
          <strong>Lý do kháng nghị của {item.author}</strong>
          <p>{item.appeal_reason}</p>
        </div>
      )}

      {(item.appeal_original_decision || item.appeal_original_explanation) && (
        <div className="moderator-appeal-reason original">
          <strong>Quyết định ban đầu ({decisionLabel(item.appeal_original_decision ?? item.decision)})</strong>
          {item.appeal_original_explanation && <p>{item.appeal_original_explanation}</p>}
        </div>
      )}

      </div>
      {resolved ? (
        <div className="case-appeal-outcome workspace-reveal" role="status">
          <strong>
            {cancelledByBan ? 'Kháng nghị đã đóng do Author bị chặn khỏi Page'
              : item.appeal_outcome === 'Approved'
                ? 'Kết quả: Đã khôi phục và hiển thị bình luận trở lại'
                : 'Kết quả: Giữ nguyên trạng thái ẩn'}
            {!cancelledByBan && item.appeal_reviewer_name ? ` · ${item.appeal_reviewer_name}` : ''}
          </strong>
          {item.appeal_explanation && <p>{item.appeal_explanation}</p>}
          <small>Mỗi bình luận chỉ được kháng nghị một lần.</small>
        </div>
      ) : item.appeal_status === 'PENDING_ASSIGNMENT' ? (
        <p className="case-appeal-self-note">Đang chờ Admin phân công Moderator xem lại.</p>
      ) : item.appeal_assigned_to !== currentUserId ? (
        <p className="case-appeal-self-note">Người xử lý: {item.appeal_reviewer_name || 'Moderator được phân công'}.</p>
      ) : isOwnComment ? (
        <p className="case-appeal-self-note">Bạn là tác giả bình luận này nên không thể tự xử lý kháng nghị.</p>
      ) : (
        <div className="case-appeal-form" aria-busy={actionPending !== null}>
          <label htmlFor={`case-appeal-reason-${item.appeal_id}`}>
            Lý do quyết định kháng nghị <span>Bắt buộc · {explanation.trim().length}/2.000</span>
          </label>
          <textarea
            id={`case-appeal-reason-${item.appeal_id}`}
            value={explanation}
            onChange={(event) => setExplanation(event.target.value.slice(0, 2000))}
            maxLength={2000}
            rows={3}
            readOnly={actionPending !== null}
            placeholder="Nêu căn cứ bạn chọn khôi phục bình luận hoặc giữ nguyên trạng thái ẩn…"
          />
          <div className="moderator-appeal-actions">
            <button
              type="button"
              disabled={!backendOnline || !explanation.trim() || actionPending !== null}
              onClick={() => void submit('APPROVE')}
            >
              <ThumbsUp size={13} aria-hidden="true" />
              {actionPending === 'APPROVE' ? 'Đang khôi phục…' : 'Khôi phục bình luận'}
            </button>
            <button
              type="button"
              className="hide"
              disabled={!backendOnline || !explanation.trim() || actionPending !== null}
              onClick={() => void submit('HIDE')}
            >
              <EyeOff size={13} aria-hidden="true" />
              {actionPending === 'HIDE' ? 'Đang lưu…' : 'Giữ nguyên trạng thái ẩn'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function ModelTestPage({ backendOnline }: { backendOnline: boolean }) {
  const [health, setHealth] = useState<{ llm_test_configured: boolean; llm_test_model: string; analyzer_mode: string; analyzer_display_name?: string; release_id?: string } | null>(null);
  const [samples, setSamples] = useState<ModelTestSample[]>([]);
  const [datasetTotalRows, setDatasetTotalRows] = useState(0);
  const [datasetSkippedRows, setDatasetSkippedRows] = useState(0);
  const [fileName, setFileName] = useState('');
  const [job, setJob] = useState<ModelTestJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    void apiFetch(`${BACKEND_URL}/health`)
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('Backend chưa sẵn sàng.')))
      .then((payload) => {
        if (mounted) setHealth(payload);
      })
      .catch(() => {
        if (mounted) setHealth(null);
      });
    return () => { mounted = false; };
  }, [backendOnline]);

  async function readDataset(file?: File) {
    setError('');
    setJob(null);
    setDatasetTotalRows(0);
    setDatasetSkippedRows(0);
    if (!file) { setSamples([]); setFileName(''); return; }
    try {
      const parsed = parseLabeledCsv(await file.text());
      setSamples(parsed.samples);
      setDatasetTotalRows(parsed.totalRows);
      setDatasetSkippedRows(parsed.skippedRows);
      setFileName(file.name);
    } catch (caught) {
      setSamples([]);
      setFileName('');
      setDatasetSkippedRows(0);
      setError(caught instanceof Error ? caught.message : 'Không đọc được file CSV.');
    }
  }

  async function runBenchmark() {
    if (!samples.length || busy) return;
    setBusy(true);
    setError('');
    setJob(null);
    try {
      const startResponse = await apiFetch(`${BACKEND_URL}/api/model-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ samples }),
      });
      const initial = await startResponse.json();
      if (!startResponse.ok) throw new Error(initial.message || 'Không thể khởi chạy kiểm tra mô hình.');
      let current: ModelTestJob = initial;
      setJob(current);
      while (current.status === 'queued' || current.status === 'running') {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const pollResponse = await apiFetch(`${BACKEND_URL}/api/model-tests/${current.job_id}`);
        const update = await pollResponse.json();
        if (!pollResponse.ok) throw new Error(update.message || 'Không lấy được tiến độ kiểm tra mô hình.');
        current = update;
        setJob(current);
      }
      if (current.status === 'failed') throw new Error(current.error || 'Kiểm tra mô hình bị lỗi.');
      if (current.result?.summary.llm_failed) {
        setError(`Hoàn tất một phần: ${current.result.summary.llm_failed}/${current.result.summary.llm_calls_for_hybrid} bình luận chưa nhận được kết quả LLM. Xem lỗi OpenRouter ở danh sách bên dưới.`);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Lỗi khi chạy Model Test.');
    } finally {
      setBusy(false);
    }
  }

  const summary = job?.result?.summary;
  const methods = summary?.methods;
  const modelReady = Boolean(health?.analyzer_mode && health.analyzer_mode !== 'heuristic_fallback');
  const changedRows = job?.result?.rows.filter((row) => TOXICITY_LABELS.some((label) => row.model_labels[label] !== row.hybrid_labels[label])) ?? [];
  const completed = job?.status === 'completed';

  return <>
    <div className="page-heading model-test-heading">
              <div><div className="eyebrow"><span className="eyebrow-line" /> KIỂM THỬ NGOẠI TUYẾN</div><h1>Kiểm tra mô hình</h1><p>So sánh model hiện tại, OpenRouter LLM và cách kết hợp trên cùng một bộ dữ liệu có nhãn.</p></div>
      <span className="sandbox-tag"><BrainCircuit size={14} /> Không đổi Review Queue</span>
    </div>

    <div className="model-test-privacy"><Shield size={16} /><div><strong>Benchmark chạy riêng khi bạn bấm bắt đầu</strong><span>Kết quả dataset không ghi vào moderation. Ở luồng kiểm duyệt thật, comment YouTube và dashboard qua model trước; chỉ comment bị gắn cờ mới được chuyển sang LLM chạy nền để moderator tham khảo.</span></div></div>

    <div className="model-test-grid">
      <section className="panel model-test-setup">
        <div className="panel-heading"><div><div className="panel-title-row"><h2>Dataset kiểm thử</h2></div><p>CSV cần comment_text và đủ sáu cột nhãn 0/1 hoặc true/false.</p></div><FileText size={17} className="heading-icon" /></div>
        <label className="model-test-file" htmlFor="model-test-csv"><FileText size={18} /><strong>{fileName || 'Chọn file CSV'}</strong><span>{samples.length ? `${samples.length.toLocaleString()} comment đủ nhãn · ${datasetTotalRows.toLocaleString()} dòng tổng${datasetSkippedRows ? ` · đã bỏ ${datasetSkippedRows.toLocaleString()} dòng thiếu nhãn/nội dung` : ''}` : 'CSV đã ghép comment với sáu cột nhãn'}</span><input id="model-test-csv" type="file" accept=".csv,text/csv" onChange={(event) => void readDataset(event.target.files?.[0])} disabled={busy} /></label>
        <div className="model-test-labels">{TOXICITY_LABELS.map((label) => <span key={label}>{label}</span>)}</div>
        <div className="model-test-config">
          <div><span>Backend</span><strong className={backendOnline ? 'config-ready' : 'config-missing'}>{backendOnline ? 'Đang kết nối' : 'Chưa chạy'}</strong></div>
          <div><span>OpenRouter API key</span><strong className={health?.llm_test_configured ? 'config-ready' : 'config-missing'}>{health?.llm_test_configured ? 'Đã cấu hình' : 'Chưa cấu hình'}</strong></div>
          <div><span>Model hiện tại</span><strong title={health?.release_id}>{health ? analyzerName(health.analyzer_display_name, health.analyzer_mode) : '—'}</strong></div>
          <div><span>LLM được chọn</span><strong>{health?.llm_test_model || '—'}</strong></div>
        </div>
        <button className="model-test-run" onClick={() => void runBenchmark()} disabled={!samples.length || busy || !backendOnline || !health?.llm_test_configured || !modelReady}>
          <Play size={15} fill="currentColor" /> {busy ? `Đang chấm ${job?.completed ?? 0}/${job?.total ?? samples.length}…` : 'Chạy toàn bộ'}
        </button>
        {busy && <div className="model-test-progress"><i style={{ width: `${job?.progress ?? 0}%` }} /></div>}
        {!health?.llm_test_configured && <p className="model-test-hint">Điền OPENROUTER_API_KEY trong file .env rồi khởi động lại backend.</p>}
        {health?.analyzer_mode === 'heuristic_fallback' && <p className="model-test-hint">Backend chưa nạp Detoxify/DistilBERT mà đang dùng heuristic dự phòng. Hãy cấu hình đường dẫn model rồi khởi động lại backend để benchmark đúng model.</p>}
        {error && <p className="model-test-error" role="alert"><CircleAlert size={14} />{error}</p>}
      </section>

      <section className="panel model-test-methods">
        <div className="panel-heading"><div><div className="panel-title-row"><h2>Hai cấu hình được so sánh</h2></div><p>Cùng dataset, cùng nhãn chuẩn.</p></div><Scale size={17} className="heading-icon" /></div>
        <article><span className="method-index">01</span><div><strong>Model hiện tại</strong><p>Dùng điểm sáu nhãn và ngưỡng routing đang có.</p></div></article>
        <article><span className="method-index">02</span><div><strong>Model + LLM</strong><p>Model xử lý trước; LLM chỉ chấm comment có nhãn sát ngưỡng ±{summary?.uncertainty_margin ?? 0.15}.</p></div></article>
        <div className="model-test-limit"><CircleAlert size={14} /><span>Chạy toàn bộ comment có đủ sáu nhãn. Backend chấm từng lô 200, giữ tối đa 100 comment chờ LLM và chỉ gửi 2 yêu cầu cùng lúc.</span></div>
      </section>
    </div>

    {job?.status === 'queued' || job?.status === 'running' ? <section className="panel model-test-running"><div className="spinner" /><div><strong>Đang chạy benchmark</strong><span>{job.completed.toLocaleString()}/{job.total.toLocaleString()} comment · tối đa 100 comment chờ và 2 lượt gọi LLM cùng lúc.</span></div></section> : null}

    {completed && methods && summary ? <>
      <div className="model-test-results-heading"><div><h2>Kết quả benchmark</h2><p>{summary.total.toLocaleString()} comment đủ nhãn{datasetSkippedRows ? ` · đã bỏ ${datasetSkippedRows.toLocaleString()} dòng thiếu nhãn/nội dung` : ''} · model {job.model_id} · LLM chấm {summary.llm_succeeded.toLocaleString()}/{summary.llm_calls_for_hybrid.toLocaleString()} comment chưa chắc · bỏ qua {summary.llm_skipped.toLocaleString()} comment model đã chắc.</p><p>Điểm được tính trên toàn bộ comment đủ nhãn; chi phí dưới đây là chi phí OpenRouter thực tế.</p></div><span>{summary.cost_usd == null ? 'OpenRouter không trả thông tin chi phí' : `Chi phí OpenRouter: $${summary.cost_usd.toFixed(6)}`}</span></div>
      <div className="model-test-score-grid">
        {([
          ['Model hiện tại', methods.model_only, 'model'],
          ['Model + LLM', methods.model_plus_llm, 'hybrid'],
        ] as const).map(([title, metrics, tone]) => <article className={`model-score-card ${tone}`} key={tone}><span>{title}</span><strong>{metrics.sample_count ? formatPercent(metrics.macro_f1) : '—'}</strong><small>Macro F1</small><div><span>Khớp toàn bộ comment</span><b>{metrics.sample_count ? formatPercent(metrics.exact_match) : '—'}</b></div><div><span>Comment được tính</span><b>{metrics.sample_count}</b></div></article>)}
      </div>

      <section className="panel model-metrics-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Kết quả theo nhãn</h2></div><p>Recall thấp đồng nghĩa có thể bỏ sót comment mang nhãn đó.</p></div></div>
        <div className="model-table-wrap"><table className="model-test-table"><thead><tr><th>Nhãn</th><th>Model F1</th><th>Model + LLM F1</th><th>Bỏ sót (kết hợp)</th><th>Support</th></tr></thead><tbody>{TOXICITY_LABELS.map((label) => <tr key={label}><td>{LABEL_TITLES[label]}</td><td>{formatPercent(methods.model_only.per_label[label].f1)}</td><td className="hybrid-cell">{formatPercent(methods.model_plus_llm.per_label[label].f1)}</td><td>{methods.model_plus_llm.per_label[label].false_negatives}</td><td>{methods.model_plus_llm.per_label[label].support}</td></tr>)}</tbody></table></div>
        <p className="model-test-accuracy">Độ đúng trên từng nhãn: model {formatPercent(methods.model_only.label_accuracy)} · kết hợp {formatPercent(methods.model_plus_llm.label_accuracy)}.</p>
      </section>

      {changedRows.length > 0 && <section className="panel model-differences-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Comment mà LLM làm thay đổi nhãn</h2><span className="count-bubble">{changedRows.length}</span></div><p>Hiển thị tối đa 10 comment đầu tiên để bạn kiểm tra.</p></div></div><div className="model-difference-list">{changedRows.slice(0, 10).map((row) => <article key={row.index}><p>{row.text}</p><div><span>Chuẩn: {formatLabels(row.truth)}</span><span>Model: {formatLabels(row.model_labels)}</span><span>Kết hợp: {formatLabels(row.hybrid_labels)}</span></div></article>)}</div></section>}
      {(job.result?.rows ?? []).some((row) => row.llm_error) && <section className="panel model-differences-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Lỗi khi gọi LLM</h2><span className="count-bubble">{summary.llm_failed}</span></div></div></div><div className="model-difference-list">{(job.result?.rows ?? []).filter((row) => row.llm_error).slice(0, 8).map((row) => <article key={row.index}><p>Dòng {row.index + 1}: {row.text}</p><div><span>{row.llm_error?.code}</span><span>{row.llm_error?.message}</span></div></article>)}</div></section>}
    </> : null}
  </>;
}

function parseLabeledCsv(source: string): { samples: ModelTestSample[]; totalRows: number; skippedRows: number } {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const csv = source.replace(/^\uFEFF/, '');
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n') { row.push(cell); records.push(row); row = []; cell = ''; }
    else if (char !== '\r') cell += char;
  }
  if (cell.length || row.length) { row.push(cell); records.push(row); }
  if (quoted) throw new Error('CSV có dấu ngoặc kép chưa được đóng.');
  if (records.length < 2) throw new Error('CSV cần có hàng tiêu đề và ít nhất một dòng dữ liệu.');

  const headers = records[0].map((value) => value.trim().toLowerCase());
  const commentColumn = ['comment_text', 'text', 'body', 'comment'].map((name) => headers.indexOf(name)).find((index) => index >= 0);
  if (commentColumn === undefined) throw new Error('Không thấy cột comment_text, text, body hoặc comment.');
  const labelColumns = Object.fromEntries(TOXICITY_LABELS.map((label) => [label, headers.indexOf(label)])) as Record<ToxicityLabel, number>;
  const missing = TOXICITY_LABELS.filter((label) => labelColumns[label] < 0);
  if (missing.length) throw new Error(`Thiếu cột nhãn: ${missing.join(', ')}. Hãy ghép test.csv với test_labels.csv trước khi tải lên.`);

  const samples: ModelTestSample[] = [];
  let totalRows = 0;
  let skippedRows = 0;
  for (let rowIndex = 1; rowIndex < records.length; rowIndex += 1) {
    const values = records[rowIndex];
    if (values.every((value) => !value.trim())) continue;
    totalRows += 1;
    const text = values[commentColumn]?.trim() ?? '';
    if (!text) { skippedRows += 1; continue; }
    const labels = {} as Record<ToxicityLabel, boolean>;
    let hasCompleteLabels = true;
    for (const label of TOXICITY_LABELS) {
      const value = values[labelColumns[label]]?.trim().toLowerCase();
      if (['1', 'true', 'yes'].includes(value ?? '')) labels[label] = true;
      else if (['0', 'false', 'no'].includes(value ?? '')) labels[label] = false;
      else hasCompleteLabels = false;
    }
    if (!hasCompleteLabels) { skippedRows += 1; continue; }
    if (text.length > 5000) throw new Error(`Comment ở dòng ${rowIndex + 1} vượt giới hạn 5.000 ký tự.`);
    samples.push({ text, labels });
  }
  if (!samples.length) throw new Error('CSV không có comment hợp lệ.');
  return { samples, totalRows, skippedRows };
}

function formatPercent(value: number) { return `${(value * 100).toFixed(1)}%`; }

function formatLabels(labels: Record<ToxicityLabel, boolean>) {
  const selected = TOXICITY_LABELS.filter((label) => labels[label]).map((label) => LABEL_TITLES[label]);
  return selected.length ? selected.join(', ') : 'Không gắn nhãn';
}

function Metric({ icon, label, value, detail, tone }: { icon: ReactNode; label: string; value: string; detail: string; tone: string }) {
  return <article className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-value">{value}</div><div className="metric-label">{label}</div><div className="metric-detail">{detail}</div></article>;
}

function EmbedLab({
  videoId, setVideoId, safeVideoId, embedComments, comment, setComment, submitComment, setNotice,
}: {
  videoId: string;
  setVideoId: (value: string) => void;
  safeVideoId: string;
  embedComments: FeedComment[];
  comment: string;
  setComment: (value: string) => void;
  submitComment: (event: FormEvent<HTMLFormElement>) => void;
  setNotice: (value: string) => void;
}) {
  return <>
    <div className="page-heading embed-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> KHU VỰC THỬ NGHIỆM TÍCH HỢP</div><h1>Thử nghiệm nhúng</h1><p>Xem cách trình phát video kết hợp với phần thảo luận do SafeSpace quản lý.</p></div><span className="sandbox-tag"><Code2 size={14} /> Bản thử nghiệm</span></div>
    <div className="embed-intro"><div className="intro-icon"><Play size={18} fill="currentColor" /></div><div><strong>Trình phát và thảo luận</strong><p>Khung YouTube chỉ phát video. Phần thảo luận bên dưới hiển thị bình luận đã được SafeSpace duyệt.</p></div></div>
    <div className="embed-grid">
      <section className="panel video-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Xem trước video</h2><span className="external-service"><span /> Trình phát YouTube</span></div><p>Nhập mã video YouTube gồm 11 ký tự để xem trước.</p></div><Play size={17} className="heading-icon" /></div>
        <label className="field-label" htmlFor="video-id">Mã video YouTube</label><div className="video-id-row"><input id="video-id" value={videoId} onChange={(event) => setVideoId(event.target.value)} maxLength={40} placeholder="Ví dụ: M7lc1UVf-VE" /><a href={safeVideoId ? `https://www.youtube.com/watch?v=${safeVideoId}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!safeVideoId} className={!safeVideoId ? 'disabled-link' : ''} onClick={(event) => !safeVideoId && event.preventDefault()}><ExternalLink size={14} /> Mở video</a></div>
        <div className="video-frame">{safeVideoId ? <iframe src={`https://www.youtube-nocookie.com/embed/${safeVideoId}`} title={`Xem trước video YouTube ${safeVideoId}`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen /> : <div className="invalid-video"><CircleAlert size={22} /><strong>Nhập mã video hợp lệ</strong><span>Mã video có 11 chữ cái, chữ số, dấu gạch ngang hoặc gạch dưới.</span></div>}</div>
        <div className="player-note"><Shield size={14} /><span>Khung này chỉ phát video. Dùng tiện ích SafeSpace trên Chrome/Edge để quét bình luận YouTube về hệ thống.</span></div>
      </section>

      <section className="panel discussion-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Community discussion</h2><span className="discussion-count">{embedComments.length}</span></div><p>Comments with status PUBLISHED after ML routing</p></div><MessageCircle size={17} className="heading-icon" /></div>
        <div className="thread-context"><div className="thread-thumb"><Play size={15} fill="currentColor" /></div><div><small>DISCUSSION ATTACHED TO</small><strong>{safeVideoId ? `youtube.com/watch?v=${safeVideoId}` : 'Your video preview'}</strong></div><span className="thread-status">LIVE FEED</span></div>
        <form className="comment-form" onSubmit={submitComment}><label className="sr-only" htmlFor="sample-comment">Viết bình luận thử</label><textarea id="sample-comment" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Thử gửi bình luận qua hệ thống SafeSpace…" maxLength={500} rows={3} /><div className="form-bottom"><span>{comment.length}/500 · Được phân tích bởi backend SafeSpace</span><button type="submit" disabled={!comment.trim()}><Send size={13} /> Gửi qua kiểm duyệt</button></div></form>
        <div className="thread-comments" aria-label="Bình luận mẫu">{embedComments.map((item, index) => <article className="thread-comment" key={`${item.author}-${index}`}><div className={`comment-avatar color-${index % 3}`}>{item.author.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div><div><div className="comment-author">{item.author}{item.author.startsWith('You') && <span className="you-badge">BẠN</span>}<time>{item.time}</time></div><p>{item.body}</p><div className="comment-actions"><button onClick={() => setNotice('Đã ghi nhận phản hồi.')}><ThumbsUp size={13} /> Hữu ích</button><button onClick={() => setNotice('Đã gửi báo cáo để Moderator xem xét.')}><Flag size={13} /> Báo cáo</button></div></div></article>)}</div>
        <div className="thread-disclaimer"><ShieldCheck size={14} /><span>SafeSpace-moderated discussion feed</span></div>
      </section>
    </div>

  </>;
}

export default App;
