import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDownUp,
  ArrowUpRight,
  BadgeCheck,
  BrainCircuit,
  Check,
  CheckCheck,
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
  MoreHorizontal,
  PanelLeftClose,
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
import { apiFetch, AuthScreen, AuthorWorkspace, THEME_STORAGE_KEY, userInitials, type AuthUser } from './AuthWorkspace';
import { PipelineDemoPage } from './PipelineDemo';
import { llmErrorMessage, type PipelineComment } from './PipelineLive';
import { LlmExplanation, type LlmEvidenceItem } from './LlmExplanation';

type Status = 'needs-review' | 'decided';
type FilterKey = 'all' | 'needs-review' | 'high-priority' | 'decided';
type QueueOrder = 'priority' | 'oldest' | 'newest';
type Decision = 'Approved' | 'Hidden' | 'Needs further review';
type WorkspaceMode = 'moderation' | 'system';

function workspaceModeFromPath(pathname: string): WorkspaceMode {
  return pathname.replace(/\/+$/, '') === '/builder' ? 'system' : 'moderation';
}

function workspacePath(mode: WorkspaceMode): string {
  return mode === 'system' ? '/builder' : '/user';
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
  llm_moderator_checks?: string[] | null;
  llm_cost_usd?: number | null;
  llm_error_code?: string | null;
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

const BACKEND_URL = (import.meta.env.VITE_BACKEND_URL || `http://${window.location.hostname}:8000`).replace(/\/+$/, '');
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
  { id: 'all', label: 'All cases' },
  { id: 'needs-review', label: 'Needs review' },
  { id: 'high-priority', label: 'High priority' },
  { id: 'decided', label: 'Decided' },
];

function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let active = true;
    void apiFetch('/api/auth/me')
      .then(async (response) => response.ok ? (await response.json()).user as AuthUser : null)
      .catch(() => null)
      .then((user) => {
        if (!active) return;
        setAuthUser(user);
        setCheckingSession(false);
      });
    return () => { active = false; };
  }, []);

  function openWorkspace(user: AuthUser) {
    const path = user.role === 'author'
      ? '/author'
      : window.location.pathname === '/builder' ? '/builder' : '/user';
    window.history.replaceState({}, '', path);
    setAuthUser(user);
  }

  async function logout() {
    try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch { /* Session expires if backend is offline. */ }
    window.history.replaceState({}, '', '/user');
    setAuthUser(null);
  }

  if (checkingSession) return <div className="auth-loading" role="status">Đang kiểm tra phiên đăng nhập…</div>;
  if (!authUser) return <AuthScreen onAuthenticated={openWorkspace} />;
  if (authUser.role === 'author') {
    if (window.location.pathname !== '/author') window.history.replaceState({}, '', '/author');
    return <AuthorWorkspace user={authUser} onLogout={() => void logout()} />;
  }
  if (window.location.pathname === '/author') window.history.replaceState({}, '', '/user');
  return <ModeratorWorkspace user={authUser} onLogout={() => void logout()} />;
}

function ModeratorWorkspace({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() => workspaceModeFromPath(window.location.pathname));
  const [page, setPage] = useState<'queue' | 'embed' | 'pipeline' | 'model-test'>(() => workspaceModeFromPath(window.location.pathname) === 'system' ? 'pipeline' : 'queue');
  const [localCases, setLocalCases] = useState<ReviewCase[]>(seedCases);
  const [sampleCasesHidden, setSampleCasesHidden] = useState(() => window.localStorage.getItem(SAMPLE_CASES_HIDDEN_KEY) === 'true');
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
  const [pendingAnalysis, setPendingAnalysis] = useState(0);
  const [processingAnalysis, setProcessingAnalysis] = useState(0);
  const [pendingLlm, setPendingLlm] = useState(0);
  const [processingLlm, setProcessingLlm] = useState(0);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [selectedId, setSelectedId] = useState(seedCases[0].id);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [queueOrder, setQueueOrder] = useState<QueueOrder>('priority');
  const [query, setQuery] = useState('');
  const [decisionAction, setDecisionAction] = useState<Decision | null>(null);
  const [decisionExplanation, setDecisionExplanation] = useState('');
  const [notice, setNotice] = useState('');
  const [videoId, setVideoId] = useState('M7lc1UVf-VE');
  const [comment, setComment] = useState('');
  const [dashboardComment, setDashboardComment] = useState('');
  const [postingDashboardComment, setPostingDashboardComment] = useState(false);
  const [pipelineComments, setPipelineComments] = useState<PipelineComment[]>([]);
  const [pipelineTotal, setPipelineTotal] = useState(0);
  const [retryingLlmCommentId, setRetryingLlmCommentId] = useState<string | null>(null);
  const [embedComments, setEmbedComments] = useState<FeedComment[]>([
    { author: 'Nina Park', body: 'The example at 02:14 made the whole idea click. Thank you!', time: '3d ago' },
    { author: 'Chris Patel', body: 'Would love a follow-up on how you test this with a keyboard.', time: '5d ago' },
  ]);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  function switchWorkspaceMode(nextMode: WorkspaceMode) {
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

  const syncWithBackend = useCallback(async (showFeedback = false) => {
    try {
      const [queueRes, feedRes, healthRes, pipelineRes] = await Promise.all([
        apiFetch(`${BACKEND_URL}/api/moderation/queue?order=${queueOrder}`),
        apiFetch(`${BACKEND_URL}/api/comments/feed`),
        apiFetch(`${BACKEND_URL}/health`),
        apiFetch(`${BACKEND_URL}/api/pipeline/comments?limit=200&order=newest`),
      ]);
      if (queueRes.status === 401) { onLogout(); return; }
      if (!queueRes.ok || !feedRes.ok || !healthRes.ok) {
        setBackendOnline(false);
        return;
      }
      const queueData = await queueRes.json();
      const feedData = await feedRes.json();
      const healthData = await healthRes.json();
      const pipelineData = pipelineRes.ok ? await pipelineRes.json() : { items: [], total_count: 0 };
      const fetchedCases: ReviewCase[] = Array.isArray(queueData.items) ? queueData.items : [];
      const fetchedFeed: FeedComment[] = Array.isArray(feedData.items) ? feedData.items : [];
      const fetchedPipelineComments: PipelineComment[] = Array.isArray(pipelineData.items) ? pipelineData.items : [];

      setBackendOnline(true);
      setAnalyzerHealth({
        mode: String(healthData.analyzer_mode ?? ''),
        displayName: String(healthData.analyzer_display_name ?? ''),
        releaseId: String(healthData.release_id ?? ''),
        device: String(healthData.analyzer_device ?? ''),
      });
      setLiveCases(fetchedCases);
      setTotalIngested(Number(healthData.total_comments ?? feedData.total_count ?? fetchedFeed.length));
      setPendingAnalysis(Number(healthData.pending_analysis || 0));
      setProcessingAnalysis(Number(healthData.processing_analysis || 0));
      setPendingLlm(Number(healthData.pending_llm || 0));
      setProcessingLlm(Number(healthData.processing_llm || 0));
      setLlmConfigured(Boolean(healthData.llm_test_configured));
      setPipelineComments(fetchedPipelineComments);
      setPipelineTotal(Number(pipelineData.total_count ?? fetchedPipelineComments.length));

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
      setBackendOnline(false);
      setAnalyzerHealth(null);
    }
  }, [onLogout, queueOrder]);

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

  useEffect(() => {
    void syncWithBackend(false);
    const timer = window.setInterval(() => {
      void syncWithBackend(false);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [syncWithBackend]);

  const cases = useMemo(() => {
    return [...liveCases, ...(sampleCasesHidden ? [] : localCases)];
  }, [liveCases, localCases, sampleCasesHidden]);

  const visibleCases = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cases.filter((item) => {
      const matchesFilter = filter === 'all'
        || (filter === 'needs-review' && item.status === 'needs-review')
        || (filter === 'high-priority' && item.priority === 'High' && item.status === 'needs-review')
        || (filter === 'decided' && item.status === 'decided');
      const matchesQuery = !term || `${item.id} ${item.author} ${item.source} ${item.body}`.toLowerCase().includes(term);
      return matchesFilter && matchesQuery;
    });
  }, [cases, filter, query]);
  const selectedCase = visibleCases.find((item) => item.id === selectedId) ?? visibleCases[0];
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
          setNotice(`${selectedCase.id}: ${action} đã lưu vào SafeSpace Backend.`);
          setDecisionAction(null);
          setDecisionExplanation('');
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
    setNotice(`${selectedCase.id}: ${action.toLowerCase()} in this session.`);
    setDecisionAction(null);
    setDecisionExplanation('');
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

  async function submitDashboardComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = dashboardComment.trim();
    if (!body || postingDashboardComment) return;
    if (!backendOnline) {
      setNotice('Backend chưa chạy nên chưa thể chấm bình luận bằng model.');
      return;
    }

    setPostingDashboardComment(true);
    try {
      const res = await apiFetch(`${BACKEND_URL}/api/comments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `dashboard-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({
          body,
          author: 'You · Dashboard',
          source: 'SafeSpace Dashboard',
          video_id: 'safespace-dashboard',
          time: 'Vừa xong',
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(payload?.message || 'Backend chưa nhận được bình luận. Vui lòng thử lại.');
        return;
      }
      setDashboardComment('');
      await syncWithBackend(false);
      setNotice('Đã nhận bình luận. Model sẽ chấm trước; nếu bị gắn cờ, comment được giữ lại và chuyển sang LLM chạy nền.');
    } catch {
      setNotice('Không kết nối được Backend; bình luận chưa được gửi.');
    } finally {
      setPostingDashboardComment(false);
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
  const highPriority = cases.filter((item) => item.status === 'needs-review' && item.priority === 'High').length;

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand-lockup">
          <div className="brand-mark"><ShieldCheck size={21} strokeWidth={2.2} /></div>
          <div className="brand-copy"><strong>safe<span>space</span></strong><small>TRUST & SAFETY</small></div>
          <button className="icon-button collapse-button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => setCollapsed(!collapsed)}>
            <PanelLeftClose size={17} />
          </button>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-avatar">S</div>
          <div className="workspace-copy"><small>WORKSPACE</small><strong>SafeSpace Studio</strong></div>
        </div>

        <div className="mode-switcher" role="group" aria-label="Chọn khu vực làm việc">
          <button type="button" aria-label="Mở dashboard kiểm duyệt" title="Dashboard kiểm duyệt" aria-pressed={workspaceMode === 'moderation'} className={workspaceMode === 'moderation' ? 'selected' : ''} onClick={() => switchWorkspaceMode('moderation')}>
            <LayoutDashboard size={16} /><span>Kiểm duyệt</span>
          </button>
          <button type="button" aria-label="Mở dashboard điều khiển hệ thống" title="Dashboard điều khiển hệ thống" aria-pressed={workspaceMode === 'system'} className={workspaceMode === 'system' ? 'selected' : ''} onClick={() => switchWorkspaceMode('system')}>
            <Settings2 size={16} /><span>Điều khiển hệ thống</span>
          </button>
        </div>

        <div className="nav-label">{workspaceMode === 'system' ? 'SYSTEM CONTROL' : 'MODERATION'}</div>
        <nav className="primary-nav">
          {workspaceMode === 'moderation' ? <>
            <button className={`nav-item ${page === 'queue' ? 'active' : ''}`} onClick={() => setPage('queue')} aria-current={page === 'queue' ? 'page' : undefined}>
              <LayoutDashboard size={18} /><span>Review queue</span><span className="nav-count">{openCases}</span>
            </button>
            <button className={`nav-item ${page === 'embed' ? 'active' : ''}`} onClick={() => setPage('embed')} aria-current={page === 'embed' ? 'page' : undefined}>
              <Code2 size={18} /><span>Embed lab</span><span className="nav-beta">DEMO</span>
            </button>
          </> : <>
            <button className={`nav-item ${page === 'pipeline' ? 'active' : ''}`} onClick={() => setPage('pipeline')} aria-current={page === 'pipeline' ? 'page' : undefined}>
              <Inbox size={18} /><span>Pipeline bình luận</span><span className="nav-beta">DEMO</span>
            </button>
            <button className={`nav-item ${page === 'model-test' ? 'active' : ''}`} onClick={() => setPage('model-test')} aria-current={page === 'model-test' ? 'page' : undefined}>
              <BrainCircuit size={18} /><span>Model Test</span><span className="nav-beta">LLM</span>
            </button>
          </>}
        </nav>

        <div className="sidebar-bottom">
          {workspaceMode === 'moderation' && <div className="help-card">
            <div className="help-icon"><FileText size={16} /></div>
            <strong>YouTube Extension</strong>
            <p>Mở video YouTube và bấm Quét trên Extension để đẩy cmt về đây.</p>
            <button onClick={() => void syncWithBackend(true)}>Đồng bộ ngay <ArrowUpRight size={13} /></button>
          </div>}
          <div className="profile-row">
            <div className="profile-avatar">{userInitials(user.display_name)}</div>
            <div className="profile-copy"><strong>{user.display_name}</strong><small>{workspaceMode === 'system' ? 'System operator · Moderator' : 'Moderator'}</small></div>
            <button className="profile-logout" type="button" onClick={onLogout} aria-label="Đăng xuất" title="Đăng xuất"><MoreHorizontal size={18} /></button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>SafeSpace Studio</span><span className="crumb-slash">/</span><strong>{workspaceMode === 'system' ? 'Điều khiển hệ thống' : page === 'queue' ? 'Moderation' : 'Embed lab'}</strong></div>
          <div className="topbar-actions">
            <span className="env-pill">
              <span className="status-dot" />
              {backendOnline ? `Backend Live (${totalIngested} comment)` : 'Prototype environment'}
            </span>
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
            {workspaceMode === 'moderation' && <button className="help-link" onClick={() => setPage('embed')}><ExternalLink size={14} /> Integration guide</button>}
            <div className="top-avatar" aria-label={`Signed in as ${user.display_name}`}>{userInitials(user.display_name)}</div>
          </div>
        </header>

        <div className="page-content">
          <div className="mobile-mode-switcher" role="group" aria-label="Chọn khu vực làm việc">
            <button type="button" aria-pressed={workspaceMode === 'moderation'} className={workspaceMode === 'moderation' ? 'selected' : ''} onClick={() => switchWorkspaceMode('moderation')}><LayoutDashboard size={16} /> Kiểm duyệt</button>
            <button type="button" aria-pressed={workspaceMode === 'system'} className={workspaceMode === 'system' ? 'selected' : ''} onClick={() => switchWorkspaceMode('system')}><Settings2 size={16} /> Điều khiển hệ thống</button>
          </div>
          {workspaceMode === 'system' ? <div className="prototype-notice system-control-notice" role="note">
            <div className="notice-mark"><ShieldAlert size={17} /></div>
            <div>
              <strong>Pipeline có thể xem bình luận thật từ backend</strong>
              <span>Chọn “Bình luận thật” để xem các comment trong database cùng trạng thái model, LLM và moderator. Chế độ demo bên cạnh chỉ minh họa, không thay đổi dữ liệu.</span>
            </div>
            <span className="inactive-pill"><span /> {backendOnline ? 'Backend kết nối' : 'Backend chưa chạy'}</span>
          </div> : <div className="prototype-notice" role="note">
            <div className="notice-mark"><ShieldAlert size={17} /></div>
            <div>
              <strong>
                {backendOnline
                  ? `Đã nhận ${totalIngested} bình luận · ${pendingAnalysis} chờ phân tích · ${liveCases.length} case cần duyệt`
                  : 'Interactive prototype · sample data only'}
              </strong>
              <span>
                {backendOnline
                  ? `Backend nhận bình luận ngay rồi model xử lý nền. Model đang phân tích ${processingAnalysis}; LLM có ${pendingLlm} chờ và ${processingLlm} đang chạy.`
                  : 'Cases and signals are synthetic. Start backend on port 8000 to receive live YouTube comments.'}
              </span>
            </div>
            <span className="inactive-pill"><span /> {backendOnline ? 'API Connected' : 'Model inactive'}</span>
          </div>}

          {workspaceMode === 'system' ? <>
            <div className="page-heading system-control-heading">
              <div><div className="eyebrow"><span className="eyebrow-line" /> SYSTEM OPERATIONS</div><h1>Điều khiển hệ thống</h1><p>Theo dõi luồng xử lý bình luận và kiểm tra chất lượng model.</p></div>
              <span className="system-access-note"><Shield size={15} /> Chưa bật phân quyền</span>
            </div>
            <section className="metric-grid system-metric-grid" aria-label="Trạng thái hệ thống">
              <Metric icon={<Inbox size={17} />} label="Backend" value={backendOnline ? 'ON' : 'OFF'} detail={backendOnline ? 'API đang kết nối' : 'Khởi động backend để tiếp tục'} tone="green" />
              <Metric icon={<MessageCircle size={17} />} label="Bình luận đã nhận" value={String(totalIngested)} detail="Tổng bình luận trong backend" tone="blue" />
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
                <span className="active-model-status"><i />{!backendOnline ? 'Backend offline' : analyzerHealth?.mode === 'heuristic_fallback' ? 'Đang dùng dự phòng' : 'Đang hoạt động'}</span>
                {analyzerHealth?.releaseId && <code title="Mã phiên bản model">{analyzerHealth.releaseId}</code>}
                {analyzerHealth?.device && /^(cpu|cuda(?::\d+)?)$/i.test(analyzerHealth.device) && <small>{analyzerHealth.device.toUpperCase()}</small>}
              </div>
            </section>
            {page === 'pipeline' ? <PipelineDemoPage backendOnline={backendOnline} llmConfigured={llmConfigured} comments={pipelineComments} totalCount={pipelineTotal} onRetryLlm={(commentId) => void retryFailedLlm(commentId)} retryingLlmCommentId={retryingLlmCommentId} /> : <ModelTestPage backendOnline={backendOnline} />}
          </> : page === 'queue' ? (
            <>
              <div className="page-heading">
                <div><div className="eyebrow"><span className="eyebrow-line" /> MODERATION WORKSPACE</div><h1>Review queue</h1><p>Give every report a thoughtful, consistent review.</p></div>
                <div className="page-heading-actions">
                  {sampleCasesHidden && <button className="button-secondary" onClick={restoreSampleCases}><Sparkles size={14} /> Hiện case mẫu</button>}
                  <button className="button-secondary export-button" onClick={() => void syncWithBackend(true)}><ArrowDownUp size={15} /> Đồng bộ YouTube</button>
                  <button className="button-danger clear-data-button" onClick={() => void clearOldCommentData()} disabled={!backendOnline || clearingData} title="Xóa toàn bộ dữ liệu bình luận thử nghiệm trong backend cục bộ">
                    <Trash2 size={14} /> {clearingData ? 'Đang xóa…' : 'Xóa dữ liệu cũ'}
                  </button>
                </div>
              </div>

              <section className="metric-grid" aria-label="Sample queue summary">
                <Metric icon={<Inbox size={17} />} label="Open cases" value={String(openCases).padStart(2, '0')} detail={`${liveCases.filter((c) => c.status === 'needs-review').length} từ backend`} tone="blue" />
                <Metric icon={<Flag size={17} />} label="High priority" value={String(highPriority).padStart(2, '0')} detail="Severe / Threat / Hate" tone="amber" />
                <Metric icon={<UserRound size={17} />} label="Comments received" value={String(totalIngested).padStart(2, '0')} detail="Tổng comment từ các nguồn" tone="violet" />
                <Metric icon={<Clock3 size={17} />} label="Backend API" value={backendOnline ? 'ON' : 'OFF'} detail={`${pendingAnalysis} chờ · ${processingAnalysis} đang xử lý`} tone="green" />
              </section>

              <section className="dashboard-comment-panel panel" aria-label="Đăng bình luận để chấm">
                <div className="panel-heading dashboard-comment-heading">
                  <div><div className="panel-title-row"><h2>Thử comment qua model</h2><span className="count-bubble">MODEL → LLM</span></div><p>Comment đăng tại đây sẽ đi cùng luồng với YouTube: model chấm trước, chỉ comment bị gắn cờ mới được LLM xem lại.</p></div>
                  <MessageCircle size={19} />
                </div>
                <form className="dashboard-comment-form" onSubmit={(event) => void submitDashboardComment(event)}>
                  <label htmlFor="dashboard-comment">Nội dung bình luận</label>
                  <textarea id="dashboard-comment" maxLength={5000} value={dashboardComment} onChange={(event) => setDashboardComment(event.target.value)} placeholder="Viết bình luận để đưa qua luồng kiểm tra…" />
                  <div className="dashboard-comment-form-footer"><span>Comment sạch sẽ được hiển thị trên dashboard. Comment bị giữ sẽ chờ moderator duyệt.</span><span>{dashboardComment.length}/5000</span></div>
                  <button type="submit" className="dashboard-comment-submit" disabled={!backendOnline || postingDashboardComment || !dashboardComment.trim()}><Send size={14} />{postingDashboardComment ? 'Đang gửi…' : 'Gửi qua model'}</button>
                  {!backendOnline && <p className="dashboard-comment-hint">Khởi động backend để gửi comment qua model.</p>}
                  {backendOnline && !llmConfigured && <p className="dashboard-comment-hint">LLM chưa cấu hình; comment bị model gắn cờ vẫn được giữ để moderator duyệt thủ công.</p>}
                </form>
              </section>

              <div className="workbench">
                <section className="queue-panel panel" aria-label="Review cases">
                  <div className="panel-heading queue-heading">
                    <div><div className="panel-title-row"><h2>Cases</h2><span className="count-bubble">{visibleCases.length}</span></div><p>Bình luận bị gắn cờ từ YouTube, dashboard và mẫu kiểm thử</p></div>
                    <button className="icon-button subtle" aria-label="Filter queue" onClick={() => setFilter('needs-review')}><Filter size={16} /></button>
                  </div>
                  <div className="queue-controls">
                    <label className="search-box"><Search size={15} /><input aria-label="Search cases" placeholder="Search cases..." value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></label>
                    <label className="queue-sort">Thứ tự
                      <select aria-label="Thứ tự bình luận" value={queueOrder} onChange={(event) => setQueueOrder(event.target.value as QueueOrder)}>
                        <option value="priority">Ưu tiên</option>
                        <option value="oldest">Cũ trước</option>
                        <option value="newest">Mới trước</option>
                      </select>
                    </label>
                    <div className="filter-tabs" role="group" aria-label="Filter cases">
                      {filters.map((item) => <button key={item.id} aria-pressed={filter === item.id} className={filter === item.id ? 'selected' : ''} onClick={() => setFilter(item.id)}>{item.label}{item.id === 'needs-review' && <span>{openCases}</span>}</button>)}
                    </div>
                  </div>
                  <div className="case-list" role="listbox" aria-label="Cases">
                    {visibleCases.length ? visibleCases.map((item) => (
                      <button key={item.id} role="option" aria-selected={selectedCase?.id === item.id} className={`case-row ${selectedCase?.id === item.id ? 'selected' : ''}`} onClick={() => { setSelectedId(item.id); setDecisionAction(null); setDecisionExplanation(''); setNotice(''); }}>
                        <div className={`case-avatar avatar-${item.initials.charCodeAt(0) % 4}`}>{item.initials}</div>
                        <div className="case-main">
                          <div className="case-meta"><strong>{item.author}</strong><span>{item.time}</span></div>
                          <div className="case-source"><MessageCircle size={12} /> {item.source}</div>
                          <p>{item.body}</p>
                          <div className="case-tags">
                            <span className={item.priority === 'High' && item.status !== 'decided' ? 'priority-tag high' : 'priority-tag'}>{item.priority === 'High' && item.status !== 'decided' ? <CircleAlert size={11} /> : <Clock3 size={11} />}{item.status === 'decided' ? item.decision : item.priority === 'High' ? 'High priority' : 'Needs review'}</span>
                            <span className="case-id">{item.id}</span>
                          </div>
                        </div>
                      </button>
                    )) : <div className="empty-state"><Search size={20} /><strong>No matching cases</strong><span>Try another filter or search term.</span></div>}
                  </div>
                  <div className="queue-footer"><span>Showing {visibleCases.length} of {cases.length} cases ({liveCases.length} từ backend)</span><button onClick={() => void syncWithBackend(true)}>Refresh <ArrowDownUp size={12} /></button></div>
                </section>

                {selectedCase ? <section className="detail-panel panel" aria-label={`Details for ${selectedCase.id}`}>
                  <div className="detail-topline"><span className="case-id-large">{selectedCase.id}</span><div className="detail-tools"><span className="review-state"><span />{selectedCase.status === 'decided' ? 'Decision recorded' : 'Awaiting review'}</span><button className="icon-button subtle" aria-label="More case actions" onClick={() => setNotice('More case actions are not available in this prototype.')}><MoreHorizontal size={17} /></button></div></div>
                  <div className="detail-author"><div className={`author-avatar avatar-${selectedCase.initials.charCodeAt(0) % 4}`}>{selectedCase.initials}</div><div><strong>{selectedCase.author}</strong><span>Comment author <i /> {selectedCase.time}</span></div><button className="button-quiet" onClick={() => setNotice('Author history is sample data only.')}><Users size={14} /> History</button></div>
                  <div className="source-card"><div className="source-icon"><Play size={13} fill="currentColor" /></div><div><small>{selectedCase.source === 'SafeSpace Dashboard' ? 'COMMENT SOURCE' : 'COMMENT ON'}</small><strong>{selectedCase.source}</strong></div><button aria-label="Open source preview" onClick={() => { if (selectedCase.video_id && /^[a-zA-Z0-9_-]{11}$/.test(selectedCase.video_id)) { setVideoId(selectedCase.video_id); setPage('embed'); } else { setNotice(selectedCase.source === 'SafeSpace Dashboard' ? 'Comment này được gửi trực tiếp từ dashboard.' : 'Source content is synthetic.'); } }}><ExternalLink size={14} /></button></div>

                  <section className="content-section"><div className="section-heading"><div><h3>Comment content</h3><span>Original text · English</span></div><button className="icon-button subtle" aria-label="Hide comment content" onClick={() => setNotice('Content stays visible in this view.')}><EyeOff size={15} /></button></div><blockquote>{selectedCase.body}</blockquote></section>

                  <section className="signals-section"><div className="section-heading"><div><h3>6-Label Toxicity Signals</h3><span>{selectedCase.score_source ? `Model đã chấm (${selectedCase.score_source})` : 'Synthetic values · not model output'}</span></div><span className="synthetic-tag"><Sparkles size={11} />{selectedCase.source === 'SafeSpace Dashboard' ? 'DASHBOARD' : selectedCase.score_source ? 'LIVE' : 'SAMPLE'}</span></div>
                    <div className="signal-list">{Object.entries(selectedCase.signals).map(([label, value]) => <div className="signal-row" key={label}><span>{label}</span><div className="signal-track"><i className={value >= 0.50 ? 'signal-high' : value >= 0.20 ? 'signal-mid' : ''} style={{ width: `${Math.max(2, value * 100)}%` }} /></div><strong>{value.toFixed(2)}</strong></div>)}</div>
                    <p className="signal-footnote"><CircleAlert size={13} /> Routing signals only. Human moderator makes the final decision.</p>
                  </section>

                  {selectedCase.score_source ? <section className="llm-opinion-panel" aria-label="Ý kiến thứ hai từ LLM">
                    <div className="llm-opinion-heading"><div><h3>Ý kiến thứ hai từ LLM</h3><span>Chỉ chạy sau khi model gắn cờ · không tự quyết định</span></div><BrainCircuit size={18} /></div>
                    {selectedCase.llm_status === 'COMPLETED' ? <>
                      <div className="llm-comparison-grid"><div><span>Nhãn model</span><strong>{labelsToText(selectedModelLabels)}</strong></div><div><span>Nhãn LLM</span><strong>{labelsToText(selectedLlmLabels)}</strong></div></div>
                      <div className={`llm-agreement ${llmAgreesWithModel ? 'agrees' : 'differs'}`}>{llmAgreesWithModel ? 'Model và LLM đang đồng ý về nhãn.' : 'Model và LLM đang có ý kiến khác nhau.'} Moderator vẫn là người quyết định.</div>
                      <LlmExplanation evidence={selectedCase.llm_evidence} reason={selectedCase.llm_reason} moderatorChecks={selectedCase.llm_moderator_checks} hasPositiveLabels={selectedLlmLabels.length > 0} showAdvisory />
                      {selectedCase.content_status === 'HELD' && !selectedCase.decision && selectedCase.comment_id && selectedCase.llm_moderator_checks == null && <div className="pipeline-llm-retry">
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

                  <div className="decision-box"><div className="decision-header"><div><h3>Human decision</h3><span>Chọn kết quả và ghi rõ lý do.</span></div><BadgeCheck size={19} /></div>
                    {selectedCase.status === 'decided' ? <div className="decision-done"><CheckCheck size={17} /><div><strong>{selectedCase.decision}</strong>{selectedCase.decision_explanation && <p>{selectedCase.decision_explanation}</p>}</div><button onClick={() => { setLocalCases((previous) => previous.map((item) => item.id === selectedCase.id ? { ...item, status: 'needs-review', decision: undefined, decision_explanation: undefined } : item)); setDecisionAction(null); setDecisionExplanation(''); setNotice('Case returned to the review queue.'); }}>Reopen</button></div> : <>
                      <p className="reason-label decision-outcome-label">Chọn quyết định <span>Bắt buộc</span></p>
                      <div className="decision-actions" role="group" aria-label="Chọn quyết định của moderator">
                        <button type="button" aria-pressed={decisionAction === 'Approved'} className={`button-outline ${decisionAction === 'Approved' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Approved'); setDecisionExplanation(''); }}><ThumbsUp size={14} /> Approve</button>
                        <button type="button" aria-pressed={decisionAction === 'Hidden'} className={`button-danger ${decisionAction === 'Hidden' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Hidden'); setDecisionExplanation(''); }}><EyeOff size={14} /> Hide</button>
                        <button type="button" aria-pressed={decisionAction === 'Needs further review'} className={`button-secondary ${decisionAction === 'Needs further review' ? 'selected' : ''}`} onClick={() => { setDecisionAction('Needs further review'); setDecisionExplanation(''); }}><Flag size={14} /> Escalate</button>
                      </div>
                      {decisionAction && <section className="decision-suggestions" aria-label="Gợi ý giải thích">
                        <div><strong>Gợi ý giải thích</strong><small>Tham khảo nhãn model (${labelsToText(selectedModelLabels)}) và LLM (${labelsToText(selectedLlmLabels)}). Chọn mẫu phù hợp rồi chỉnh sửa nếu cần.</small></div>
                        <div className="decision-suggestion-list">{explanationSuggestions.map((suggestion, index) => <button type="button" key={`${suggestion}-${index}`} aria-pressed={decisionExplanation === suggestion} className={decisionExplanation === suggestion ? 'selected' : ''} onClick={() => setDecisionExplanation(suggestion)}><span>{suggestion}</span><small>{decisionExplanation === suggestion ? 'Đã chọn' : 'Dùng mẫu'}</small></button>)}</div>
                      </section>}
                      <label className="reason-label" htmlFor="decision-explanation">Giải thích quyết định <span>Bắt buộc · {decisionExplanation.trim().length}/2.000</span></label>
                      <textarea id="decision-explanation" className="decision-explanation" value={decisionExplanation} onChange={(event) => setDecisionExplanation(event.target.value.slice(0, 2000))} maxLength={2000} rows={3} placeholder="Vì sao bạn chọn kết quả này? Nêu bằng chứng hoặc ngữ cảnh liên quan." aria-describedby="decision-explanation-hint" aria-required="true" required />
                      <small id="decision-explanation-hint" className="decision-explanation-hint">Giải thích này sẽ được lưu cùng quyết định để có thể xem lại.</small>
                      <button type="button" className={`decision-submit ${decisionAction === 'Hidden' ? 'button-danger' : decisionAction === 'Approved' ? 'button-outline' : 'button-secondary'}`} disabled={!decisionAction || !decisionExplanation.trim()} onClick={() => void decide()}>
                        <BadgeCheck size={15} /> {decisionAction ? `Lưu quyết định: ${decisionAction === 'Approved' ? 'Approve' : decisionAction === 'Hidden' ? 'Hide' : 'Escalate'}` : 'Chọn quyết định để lưu'}
                      </button>
                      <div className="local-only"><Shield size={13} /> {selectedCase.id.startsWith('YT-') && backendOnline ? 'Persisted to SafeSpace SQLite Backend.' : 'Local prototype session.'}</div>
                    </>}
                  </div>
                </section> : null}
              </div>
            </>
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
      if (!startResponse.ok) throw new Error(initial.message || 'Không thể khởi chạy Model Test.');
      let current: ModelTestJob = initial;
      setJob(current);
      while (current.status === 'queued' || current.status === 'running') {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const pollResponse = await apiFetch(`${BACKEND_URL}/api/model-tests/${current.job_id}`);
        const update = await pollResponse.json();
        if (!pollResponse.ok) throw new Error(update.message || 'Không lấy được tiến độ Model Test.');
        current = update;
        setJob(current);
      }
      if (current.status === 'failed') throw new Error(current.error || 'Model Test bị lỗi.');
      if (current.result?.summary.llm_failed) {
        setError(`Hoàn tất một phần: ${current.result.summary.llm_failed}/${current.result.summary.llm_calls_for_hybrid} comment chưa chắc không nhận được kết quả LLM. Xem lỗi OpenRouter ở danh sách bên dưới.`);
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
      <div><div className="eyebrow"><span className="eyebrow-line" /> OFFLINE BENCHMARK</div><h1>Model Test</h1><p>So sánh model hiện tại, OpenRouter LLM và cách kết hợp trên cùng một dataset có nhãn.</p></div>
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
    <div className="page-heading embed-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> INTEGRATION SANDBOX</div><h1>Embed lab</h1><p>Explore the boundary between a video player and a SafeSpace-owned discussion.</p></div><span className="sandbox-tag"><Code2 size={14} /> Sandbox</span></div>
    <div className="embed-intro"><div className="intro-icon"><Play size={18} fill="currentColor" /></div><div><strong>Two pieces, one experience</strong><p>The YouTube iframe plays a video. The conversation below shows PUBLISHED comments cleared by SafeSpace moderation.</p></div></div>
    <div className="embed-grid">
      <section className="panel video-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Video preview</h2><span className="external-service"><span /> YouTube iframe</span></div><p>Use an 11-character YouTube video ID to preview the player.</p></div><Play size={17} className="heading-icon" /></div>
        <label className="field-label" htmlFor="video-id">YouTube video ID</label><div className="video-id-row"><input id="video-id" value={videoId} onChange={(event) => setVideoId(event.target.value)} maxLength={40} placeholder="e.g. M7lc1UVf-VE" /><a href={safeVideoId ? `https://www.youtube.com/watch?v=${safeVideoId}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!safeVideoId} className={!safeVideoId ? 'disabled-link' : ''} onClick={(event) => !safeVideoId && event.preventDefault()}><ExternalLink size={14} /> Open video</a></div>
        <div className="video-frame">{safeVideoId ? <iframe src={`https://www.youtube-nocookie.com/embed/${safeVideoId}`} title={`YouTube video preview ${safeVideoId}`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen /> : <div className="invalid-video"><CircleAlert size={22} /><strong>Enter a valid video ID</strong><span>Video IDs are 11 letters, numbers, hyphens, or underscores.</span></div>}</div>
        <div className="player-note"><Shield size={14} /><span>Embedded playback only. Use the SafeSpace Chrome/Edge Extension on YouTube to scan comments into this workspace.</span></div>
      </section>

      <section className="panel discussion-panel"><div className="panel-heading"><div><div className="panel-title-row"><h2>Community discussion</h2><span className="discussion-count">{embedComments.length}</span></div><p>Comments with status PUBLISHED after ML routing</p></div><MessageCircle size={17} className="heading-icon" /></div>
        <div className="thread-context"><div className="thread-thumb"><Play size={15} fill="currentColor" /></div><div><small>DISCUSSION ATTACHED TO</small><strong>{safeVideoId ? `youtube.com/watch?v=${safeVideoId}` : 'Your video preview'}</strong></div><span className="thread-status">LIVE FEED</span></div>
        <form className="comment-form" onSubmit={submitComment}><label className="sr-only" htmlFor="sample-comment">Write a sample comment</label><textarea id="sample-comment" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Test submitting a comment through SafeSpace ML routing..." maxLength={500} rows={3} /><div className="form-bottom"><span>{comment.length}/500 · Analyzed by SafeSpace Backend</span><button type="submit" disabled={!comment.trim()}><Send size={13} /> Submit & Route</button></div></form>
        <div className="thread-comments" aria-label="Sample comments">{embedComments.map((item, index) => <article className="thread-comment" key={`${item.author}-${index}`}><div className={`comment-avatar color-${index % 3}`}>{item.author.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div><div><div className="comment-author">{item.author}{item.author.startsWith('You') && <span className="you-badge">YOU</span>}<time>{item.time}</time></div><p>{item.body}</p><div className="comment-actions"><button onClick={() => setNotice('Reaction recorded.')}><ThumbsUp size={13} /> Helpful</button><button onClick={() => setNotice('Reported for moderator review.')}><Flag size={13} /> Report</button></div></div></article>)}</div>
        <div className="thread-disclaimer"><ShieldCheck size={14} /><span>SafeSpace-moderated discussion feed</span></div>
      </section>
    </div>

  </>;
}

export default App;
