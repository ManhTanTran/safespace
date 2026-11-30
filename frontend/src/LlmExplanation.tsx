import { BrainCircuit, ChevronDown, ShieldCheck } from 'lucide-react';

export type LlmEvidenceItem = {
  quote: string;
  labels: string[];
  explanation: string;
};

export type LlmPolicyReference = {
  policy_quote: string;
  comment_quote: string;
  explanation: string;
};

const LABEL_NAMES: Record<string, string> = {
  toxic: 'Toxicity',
  severe_toxic: 'Severe toxicity',
  obscene: 'Obscene',
  threat: 'Threat',
  insult: 'Insult',
  identity_hate: 'Identity hate',
};

export function LlmExplanation({
  evidence,
  policyReferences,
  reason,
  moderatorChecks,
  hasPositiveLabels = false,
  compact = false,
  showAdvisory = false,
  showModeratorChecks = true,
}: {
  evidence?: LlmEvidenceItem[] | null;
  policyReferences?: LlmPolicyReference[] | null;
  reason?: string | null;
  moderatorChecks?: string[] | null;
  hasPositiveLabels?: boolean;
  compact?: boolean;
  showAdvisory?: boolean;
  showModeratorChecks?: boolean;
}) {
  const usableEvidence = evidence?.filter((item) => item.quote && item.explanation) ?? [];
  const usablePolicyReferences = policyReferences?.filter((item) => item.policy_quote && item.comment_quote && item.explanation) ?? [];
  const hasStructuredResult = evidence !== undefined && evidence !== null;
  const hasResult = hasStructuredResult || Boolean(reason?.trim());
  const compactSummary = reason?.trim() || usableEvidence[0]?.explanation?.trim();
  const usableModeratorChecks = moderatorChecks?.filter((check) => check.trim()) ?? [];
  const hasModeratorChecks = moderatorChecks !== undefined && moderatorChecks !== null;

  const evidenceList = usableEvidence.length ? (
    <ol>
      {usableEvidence.map((item, index) => (
        <li key={`${item.quote}-${index}`}>
          <span className="llm-quote-caption">TRÍCH DẪN NGUYÊN VĂN</span>
          <blockquote>“{item.quote}”</blockquote>
          <div className="llm-evidence-labels" aria-label="Nhãn liên quan">
            {item.labels.map((label) => <span key={label}>{LABEL_NAMES[label] ?? label}</span>)}
          </div>
          {(!compact || index > 0) && <p>{item.explanation}</p>}
        </li>
      ))}
    </ol>
  ) : (
    <p className="llm-no-evidence">
      {hasStructuredResult
        ? hasPositiveLabels
          ? 'LLM chưa trích được bằng chứng nguyên văn cho nhãn này; moderator cần kiểm tra kỹ.'
          : 'LLM không gắn nhãn nào nên không có cụm từ cần trích dẫn.'
        : 'Lượt LLM cũ chưa lưu đoạn trích bằng chứng.'}
    </p>
  );

  if (!hasResult) return null;

  return (
    <div className={`llm-explanation${compact ? ' compact' : ''}`} role="group" aria-label="Giải thích của LLM">
      {compact ? <>
        <section className="llm-compact-summary" aria-label="Nhận xét ngắn của LLM">
          <span className="llm-compact-icon"><BrainCircuit size={15} aria-hidden="true" /></span>
          <div><h4>LLM nhận xét</h4>{compactSummary && <p>{compactSummary}</p>}</div>
        </section>
        {usableEvidence.length > 0 ? <details className="llm-evidence-disclosure">
          <summary>
            <span>Xem bằng chứng</span>
            <span className="llm-evidence-count">{usableEvidence.length}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          {evidenceList}
        </details> : <section className="llm-evidence" aria-label="Bằng chứng và giải thích">
          {evidenceList}
        </section>}
        {showModeratorChecks && hasModeratorChecks && <details className="llm-review-checks-disclosure">
          <summary>
            <span>Điểm cần moderator kiểm tra</span>
            <span className="llm-evidence-count">{usableModeratorChecks.length}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          {usableModeratorChecks.length ? <ul>{usableModeratorChecks.map((check, index) => <li key={`${check}-${index}`}>{check}</li>)}</ul> : <p>Không có điểm kiểm tra bổ sung từ nội dung bình luận.</p>}
        </details>}
        {policyReferences !== undefined && policyReferences !== null && <details className="llm-policy-disclosure">
          <summary><span>Đối chiếu quy tắc Page</span><span className="llm-evidence-count">{usablePolicyReferences.length}</span><ChevronDown size={15} aria-hidden="true" /></summary>
          {usablePolicyReferences.length ? <ol>{usablePolicyReferences.map((item, index) => <li key={`${item.policy_quote}-${index}`}><strong>Quy tắc Page</strong><blockquote>{item.policy_quote}</blockquote><strong>Bằng chứng trong bình luận</strong><blockquote>“{item.comment_quote}”</blockquote><p>{item.explanation}</p></li>)}</ol> : <p>Lượt LLM này không có dẫn chiếu quy tắc Page cụ thể.</p>}
        </details>}
      </> : <>
        {reason?.trim() && <section className="llm-ai-assessment" aria-label="Nhận định của AI">
          <div className="llm-ai-assessment-heading">
            <span><BrainCircuit size={16} aria-hidden="true" /></span>
            <div><h4>Nhận định của LLM</h4><small>Giải thích bằng tiếng Việt</small></div>
          </div>
          <p>{reason}</p>
        </section>}

        <section className="llm-evidence" aria-label="Bằng chứng và giải thích">
          <h4>Bằng chứng quan sát được</h4>
          {evidenceList}
        </section>
        {showModeratorChecks && <section className="llm-review-checks" aria-label="Điểm cần moderator kiểm tra">
          <h4>Điểm cần moderator kiểm tra</h4>
          {hasModeratorChecks
            ? usableModeratorChecks.length
              ? <ul>{usableModeratorChecks.map((check, index) => <li key={`${check}-${index}`}>{check}</li>)}</ul>
              : <p>Không có điểm kiểm tra bổ sung từ nội dung bình luận.</p>
            : <p>Lượt LLM cũ chưa lưu mục kiểm tra này. Có thể chạy lại để cập nhật.</p>}
        </section>}
        {policyReferences !== undefined && policyReferences !== null ? <section className="llm-policy-references" aria-label="Đối chiếu quy tắc Page">
          <h4>Đối chiếu quy tắc Page</h4>
          {usablePolicyReferences.length ? <ol>{usablePolicyReferences.map((item, index) => <li key={`${item.policy_quote}-${index}`}><blockquote>{item.policy_quote}</blockquote><strong>Bằng chứng trong bình luận</strong><blockquote>“{item.comment_quote}”</blockquote><p>{item.explanation}</p></li>)}</ol> : <p>Lượt LLM này không có dẫn chiếu quy tắc Page cụ thể.</p>}
        </section> : <p className="llm-policy-note">Lượt LLM cũ chưa lưu phần đối chiếu quy tắc Page.</p>}
      </>}
      {showAdvisory && <div className="llm-advisory-note"><ShieldCheck size={15} aria-hidden="true" /><span>LLM chỉ hỗ trợ xem xét. Moderator đưa ra quyết định cuối cùng.</span></div>}
    </div>
  );
}
