import { useMemo, useState } from 'react';
import { Check, CircleAlert, Clock3, Inbox, MessageCircle, RotateCcw, Search, Sparkles } from 'lucide-react';
import { LlmExplanation, type LlmEvidenceItem, type LlmPolicyReference } from './LlmExplanation';

export type PipelineComment = {
  comment_id: string;
  page_id?: string;
  video_id: string;
  source: string;
  author: string;
  initials: string;
  published_time: string;
  body: string;
  created_at: string;
  content_status: string;
  analysis_status: string;
  routing_reason: string | null;
  release_id: string;
  score_source: string;
  scores: Record<string, number>;
  flagged_labels: string[];
  llm_status: string;
  llm_labels: Record<string, boolean> | null;
  llm_reason: string | null;
  llm_evidence?: LlmEvidenceItem[] | null;
  llm_policy_references?: LlmPolicyReference[] | null;
  llm_moderator_checks?: string[] | null;
  llm_cost_usd: number | null;
  llm_error_code: string | null;
  llm_attempts: number;
  llm_generation_id?: string | null;
  llm_provider?: string | null;
  llm_model?: string | null;
  llm_finish_reason?: string | null;
  llm_prompt_tokens?: number | null;
  llm_completion_tokens?: number | null;
  case_id: string | null;
  priority: string | null;
  review_status: string | null;
  review_ui_status: string | null;
  decision: string | null;
  moderator_reason: string | null;
  case_updated_at: string | null;
};

type StageKey = 'waiting_model' | 'model_running' | 'waiting_llm' | 'llm_running' | 'review' | 'published' | 'hidden' | 'model_failed';
type FilterKey = StageKey | 'llm_failed' | 'all';

const stageLabels: Record<StageKey, string> = {
  waiting_model: 'Chờ model',
  model_running: 'Model đang xử lý',
  waiting_llm: 'Chờ LLM',
  llm_running: 'LLM đang xử lý',
  review: 'Chờ moderator',
  published: 'Đã đăng',
  hidden: 'Đã ẩn',
  model_failed: 'Model lỗi',
};

const labelNames: Record<string, string> = {
  toxic: 'Toxicity',
  severe_toxic: 'Severe toxicity',
  obscene: 'Obscene',
  threat: 'Threat',
  insult: 'Insult',
  identity_hate: 'Identity hate',
};

function getStage(comment: PipelineComment): StageKey {
  if (comment.analysis_status === 'PENDING') return 'waiting_model';
  if (comment.analysis_status === 'PROCESSING') return 'model_running';
  if (comment.analysis_status === 'FAILED') return 'model_failed';
  if (comment.content_status === 'PUBLISHED') return 'published';
  if (comment.content_status === 'HIDDEN') return 'hidden';
  if (comment.content_status === 'HELD') {
    if (comment.llm_status === 'PENDING') return 'waiting_llm';
    if (comment.llm_status === 'PROCESSING') return 'llm_running';
    return 'review';
  }
  return 'review';
}

function formatReceived(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function resultLabels(comment: PipelineComment) {
  return comment.flagged_labels.map((label) => labelNames[label] || label);
}

export function llmErrorMessage(code?: string | null) {
  const messages: Record<string, string> = {
    LLM_NOT_CONFIGURED: 'Chưa cấu hình OpenRouter API key.',
    LLM_EMPTY_RESPONSE: 'OpenRouter không gửi nội dung trả lời.',
    LLM_TRUNCATED_RESPONSE: 'Phản hồi bị cắt vì chạm giới hạn token.',
    LLM_REFUSAL: 'LLM từ chối chấm bình luận này.',
    LLM_INVALID_JSON: 'LLM trả về dữ liệu không phải JSON hợp lệ.',
    LLM_SCHEMA_MISMATCH: 'LLM trả thiếu nhãn hoặc sai định dạng phần giải thích.',
    LLM_PROVIDER_RESPONSE_INVALID: 'Phản hồi từ OpenRouter không đọc được.',
    LLM_STRUCTURED_OUTPUT_UNAVAILABLE: 'Model/provider chưa hỗ trợ định dạng đầu ra cần thiết.',
    LLM_CONNECTION_ERROR: 'Không kết nối được OpenRouter.',
    LLM_RATE_LIMIT: 'OpenRouter đang giới hạn số lượt gọi.',
    LLM_PROVIDER_ERROR: 'Model/provider gặp lỗi khi xử lý.',
    LLM_AUTH_ERROR: 'OpenRouter từ chối API key.',
    LLM_CREDITS_REQUIRED: 'Tài khoản OpenRouter chưa đủ credit.',
    LLM_MODEL_NOT_FOUND: 'Không tìm thấy model đã cấu hình.',
    LLM_REQUEST_ERROR: 'OpenRouter từ chối yêu cầu; cần kiểm tra cấu hình model.',
    LLM_INTERNAL_ERROR: 'Backend gặp lỗi nội bộ khi xử lý LLM.',
    LLM_INVALID_RESPONSE: 'LLM trả lời không hợp lệ hoặc trích dẫn không khớp nguyên văn.',
  };
  return code ? messages[code] || `LLM chưa trả kết quả (${code}).` : 'LLM chưa trả kết quả.';
}

export function PipelineLiveView({ backendOnline, llmConfigured, comments, totalCount, onRetryLlm, retryingLlmCommentId }: {
  backendOnline: boolean;
  llmConfigured: boolean;
  comments: PipelineComment[];
  totalCount: number;
  onRetryLlm: (commentId: string) => void;
  retryingLlmCommentId: string | null;
}) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');

  const stageCounts = useMemo(() => {
    const counts: Record<FilterKey, number> = {
      all: comments.length,
      waiting_model: 0,
      model_running: 0,
      waiting_llm: 0,
      llm_running: 0,
      review: 0,
      published: 0,
      hidden: 0,
      model_failed: 0,
      llm_failed: 0,
    };
    comments.forEach((comment) => {
      counts[getStage(comment)] += 1;
      if (comment.llm_status === 'FAILED') counts.llm_failed += 1;
    });
    return counts;
  }, [comments]);

  const visibleComments = useMemo(() => {
    const term = query.trim().toLowerCase();
    return comments.filter((comment) => {
      const matchesStage = filter === 'all'
        || (filter === 'llm_failed' ? comment.llm_status === 'FAILED' : getStage(comment) === filter);
      const matchesQuery = !term || `${comment.comment_id} ${comment.author} ${comment.source} ${comment.body}`.toLowerCase().includes(term);
      return matchesStage && matchesQuery;
    });
  }, [comments, filter, query]);

  const selectedComment = visibleComments.find((comment) => comment.comment_id === selectedId) || visibleComments[0];
  const selectedStage = selectedComment ? getStage(selectedComment) : null;
  const flagged = Boolean(selectedComment?.flagged_labels.length);
  const modelDone = selectedComment?.analysis_status === 'COMPLETED';
  const llmDone = selectedComment?.llm_status === 'COMPLETED';
  const humanDecisionDone = Boolean(selectedComment?.decision);
  const needsLlmExplanationUpgrade = Boolean(
    selectedComment?.llm_status === 'COMPLETED'
    && selectedComment.content_status === 'HELD'
    && !selectedComment.decision
    && (selectedComment.llm_moderator_checks == null || selectedComment.llm_policy_references == null),
  );

  const filters: FilterKey[] = ['all', 'waiting_model', 'model_running', 'waiting_llm', 'llm_running', 'llm_failed', 'review', 'published', 'hidden', 'model_failed'];

  return <section className="pipeline-live-board panel" aria-labelledby="pipeline-live-heading">
    <div className="panel-heading pipeline-panel-heading">
      <div><div className="panel-title-row"><h3 id="pipeline-live-heading">Comment thật trong backend</h3><span className="pipeline-live-tag"><span /> {backendOnline ? 'LIVE' : 'OFFLINE'}</span></div><p>Cập nhật tự động mỗi 3 giây · đang lưu {totalCount.toLocaleString()} bình luận.</p></div>
      <MessageCircle size={18} className="heading-icon" aria-hidden="true" />
    </div>

    {!backendOnline ? <div className="pipeline-live-empty"><CircleAlert size={19} /><strong>Chưa kết nối được backend.</strong><span>Khởi động SafeSpace Backend rồi tải lại trang để xem trạng thái comment thật.</span></div>
      : comments.length === 0 ? <div className="pipeline-live-empty"><Inbox size={20} /><strong>Chưa có bình luận trong backend.</strong><span>Bật Extension trên video YouTube hoặc đăng comment ở /user để bắt đầu.</span></div>
        : <>
          <div className="pipeline-live-summary" aria-label="Số lượng comment theo bước trong danh sách đang tải">
            <button type="button" className={filter === 'all' ? 'selected' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}><strong>{comments.length}</strong><span>Đang hiển thị</span></button>
            <button type="button" className={filter === 'waiting_model' ? 'selected' : ''} aria-pressed={filter === 'waiting_model'} onClick={() => setFilter('waiting_model')}><strong>{stageCounts.waiting_model}</strong><span>Chờ model</span></button>
            <button type="button" className={filter === 'waiting_llm' ? 'selected' : ''} aria-pressed={filter === 'waiting_llm'} onClick={() => setFilter('waiting_llm')}><strong>{stageCounts.waiting_llm}</strong><span>Chờ LLM</span></button>
            <button type="button" className={filter === 'review' ? 'selected' : ''} aria-pressed={filter === 'review'} onClick={() => setFilter('review')}><strong>{stageCounts.review}</strong><span>Chờ moderator</span></button>
            <button type="button" className={filter === 'published' ? 'selected' : ''} aria-pressed={filter === 'published'} onClick={() => setFilter('published')}><strong>{stageCounts.published}</strong><span>Đã đăng</span></button>
          </div>

          <div className="pipeline-live-filters" role="group" aria-label="Lọc comment theo bước">
            <label className="pipeline-live-search"><Search size={15} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm comment, người đăng hoặc ID" /></label>
            <div className="pipeline-filter-strip">
              {filters.map((key) => <button key={key} type="button" className={filter === key ? 'selected' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {key === 'all' ? 'Tất cả' : key === 'llm_failed' ? 'LLM lỗi' : stageLabels[key]} <span>{stageCounts[key]}</span>
              </button>)}
            </div>
          </div>

          <div className="pipeline-live-content">
            <div className="pipeline-live-list" aria-label="Danh sách bình luận thật">
              {visibleComments.length ? visibleComments.map((comment) => {
                const stage = getStage(comment);
                return <button type="button" className={`pipeline-live-row ${selectedComment?.comment_id === comment.comment_id ? 'selected' : ''}`} key={comment.comment_id} onClick={() => setSelectedId(comment.comment_id)}>
                  <span className="pipeline-avatar">{comment.initials || 'YT'}</span>
                  <span className="pipeline-live-row-main"><span className="pipeline-live-row-title"><strong>{comment.author}</strong><small>{comment.comment_id}</small></span><span className="pipeline-live-row-body">{comment.body}</span><span className="pipeline-live-row-source">{comment.source} · {formatReceived(comment.created_at)}</span></span>
                  <span className={`pipeline-live-status tone-${stage}`}><span />{stageLabels[stage]}</span>
                </button>;
              }) : <div className="pipeline-live-no-results">Không có comment khớp bộ lọc này.</div>}
            </div>

            {selectedComment && <aside className="pipeline-live-detail" aria-label="Trạng thái chi tiết của comment">
              <div className="pipeline-live-detail-head"><div><span className="pipeline-comment-id">{selectedComment.case_id || selectedComment.comment_id}</span><h4>{selectedComment.author}</h4></div><span className={`pipeline-live-status tone-${selectedStage}`}><span />{selectedStage ? stageLabels[selectedStage] : ''}</span></div>
              <p className="pipeline-live-detail-body">{selectedComment.body}</p>
              <div className="pipeline-live-detail-meta"><span>Nguồn</span><strong>{selectedComment.source}</strong><span>Nhận lúc</span><strong>{formatReceived(selectedComment.created_at)}</strong><span>Model</span><strong>{selectedComment.release_id} · {selectedComment.analysis_status}</strong></div>

              <ol className="pipeline-live-timeline">
                <li className="done"><span><Check size={12} /></span><div><strong>Đã nhận và lưu</strong><small>Comment đã được lưu vào backend.</small></div></li>
                <li className={selectedComment.analysis_status === 'PENDING' ? 'active' : selectedComment.analysis_status === 'PROCESSING' ? 'active' : selectedComment.analysis_status === 'FAILED' ? 'error' : 'done'}><span>{selectedComment.analysis_status === 'FAILED' ? <CircleAlert size={12} /> : selectedComment.analysis_status === 'PENDING' || selectedComment.analysis_status === 'PROCESSING' ? <Clock3 size={12} /> : <Check size={12} />}</span><div><strong>{selectedComment.analysis_status === 'PENDING' ? 'Chờ model' : selectedComment.analysis_status === 'PROCESSING' ? 'Model đang chấm' : selectedComment.analysis_status === 'FAILED' ? 'Model gặp lỗi' : 'Model đã chấm'}</strong><small>{selectedComment.routing_reason || `Nguồn chấm: ${selectedComment.score_source}`}</small></div></li>
                {flagged ? <>
                  <li className={modelDone ? 'done' : 'upcoming'}><span>{modelDone ? <Check size={12} /> : <Clock3 size={12} />}</span><div><strong>Giữ lại để xem xét</strong><small>Nhãn model: {resultLabels(selectedComment).join(', ') || 'đang xác định'}.</small></div></li>
                  <li className={selectedComment.llm_status === 'PROCESSING' || selectedComment.llm_status === 'PENDING' ? 'active' : selectedComment.llm_status === 'FAILED' ? 'error' : llmDone ? 'done' : 'upcoming'}>
                    <span>{selectedComment.llm_status === 'FAILED' ? <CircleAlert size={12} /> : selectedComment.llm_status === 'PROCESSING' || selectedComment.llm_status === 'PENDING' ? <Sparkles size={12} /> : llmDone ? <Check size={12} /> : <Clock3 size={12} />}</span>
                    <div>
                      <strong>{selectedComment.llm_status === 'PENDING' ? 'Đang chờ LLM' : selectedComment.llm_status === 'PROCESSING' ? 'LLM đang xem xét' : selectedComment.llm_status === 'FAILED' ? 'LLM không trả kết quả' : llmDone ? 'LLM đã đưa ý kiến' : 'LLM chưa được yêu cầu'}</strong>
                      <small>{selectedComment.llm_status === 'FAILED' ? llmErrorMessage(selectedComment.llm_error_code) : selectedComment.llm_status === 'COMPLETED' ? 'Xem nhãn, bằng chứng và giải thích bên dưới.' : selectedComment.llm_reason || 'LLM chỉ góp ý, không tự quyết định đăng hoặc ẩn.'}</small>
                      {selectedComment.llm_status === 'COMPLETED' && <small className="pipeline-llm-labels">Nhãn LLM: {Object.entries(selectedComment.llm_labels ?? {}).filter(([, value]) => value).map(([label]) => labelNames[label] || label).join(', ') || 'Không có nhãn'}</small>}
                      {selectedComment.llm_status === 'COMPLETED' && <LlmExplanation evidence={selectedComment.llm_evidence} policyReferences={selectedComment.llm_policy_references} reason={selectedComment.llm_reason} moderatorChecks={selectedComment.llm_moderator_checks} hasPositiveLabels={Object.values(selectedComment.llm_labels ?? {}).some(Boolean)} compact showAdvisory />}
                      {selectedComment.llm_status === 'FAILED' && <small>{[
                        selectedComment.llm_attempts ? `Đã thử ${selectedComment.llm_attempts} lượt` : '',
                        selectedComment.llm_provider,
                        selectedComment.llm_model,
                        selectedComment.llm_finish_reason ? `Kết thúc: ${selectedComment.llm_finish_reason}` : '',
                        selectedComment.llm_generation_id ? `Mã lượt: ${selectedComment.llm_generation_id}` : '',
                      ].filter(Boolean).join(' · ')}</small>}
                      {(selectedComment.llm_status === 'FAILED' || needsLlmExplanationUpgrade) && selectedComment.content_status === 'HELD' && <div className="pipeline-llm-retry">
                        <button
                          type="button"
                          aria-label={`${needsLlmExplanationUpgrade ? 'Cập nhật giải thích LLM' : 'Chạy lại LLM'} cho comment ${selectedComment.comment_id}`}
                          disabled={!backendOnline || !llmConfigured || retryingLlmCommentId !== null}
                          title="Chạy lại bước LLM cho riêng comment này. Có thể phát sinh phí OpenRouter."
                          onClick={() => onRetryLlm(selectedComment.comment_id)}
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                          {retryingLlmCommentId === selectedComment.comment_id ? 'Đang xếp hàng…' : needsLlmExplanationUpgrade ? 'Cập nhật giải thích' : 'Chạy lại LLM'}
                        </button>
                        <small>{!backendOnline ? 'Backend chưa kết nối.' : !llmConfigured ? 'Cần cấu hình OpenRouter rồi khởi động lại backend.' : needsLlmExplanationUpgrade ? 'Bổ sung các mục kiểm tra cho moderator.' : 'Chạy lại riêng bước LLM; có thể phát sinh phí OpenRouter.'}</small>
                      </div>}
                    </div>
                  </li>
                </> : <li className="skipped"><span>—</span><div><strong>Bỏ qua LLM</strong><small>Model không gắn cờ nên không cần gọi LLM.</small></div></li>}
                <li className={humanDecisionDone ? 'done' : selectedComment.content_status === 'HELD' || selectedComment.analysis_status === 'FAILED' ? 'active' : 'upcoming'}><span>{humanDecisionDone ? <Check size={12} /> : <Clock3 size={12} />}</span><div><strong>{humanDecisionDone ? `Moderator: ${selectedComment.decision}` : 'Moderator quyết định'}</strong><small>{selectedComment.moderator_reason || (selectedComment.content_status === 'HELD' ? 'Đang chờ moderator.' : 'Moderator là người quyết định cuối cùng.')}</small></div></li>
                <li className={selectedComment.content_status === 'PUBLISHED' || selectedComment.content_status === 'HIDDEN' ? 'done' : 'upcoming'}><span>{selectedComment.content_status === 'PUBLISHED' || selectedComment.content_status === 'HIDDEN' ? <Check size={12} /> : <Clock3 size={12} />}</span><div><strong>{selectedComment.content_status === 'PUBLISHED' ? 'Kết quả: đã đăng' : selectedComment.content_status === 'HIDDEN' ? 'Kết quả: đã ẩn' : 'Chưa có kết quả cuối'}</strong><small>{selectedComment.content_status}</small></div></li>
              </ol>
            </aside>}
          </div>
          <p className="pipeline-live-footnote">Danh sách lấy từ {Math.min(comments.length, 200)} comment mới nhất trong {totalCount.toLocaleString()} comment đã lưu. Các mốc thời gian chỉ hiển thị lúc backend nhận comment; hệ thống hiện chưa lưu thời gian riêng cho từng bước.</p>
        </>}
  </section>;
}
