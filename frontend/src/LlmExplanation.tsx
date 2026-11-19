import { BrainCircuit, ChevronDown, ShieldCheck } from 'lucide-react';

export type LlmEvidenceItem = {
  quote: string;
  labels: string[];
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
  reason,
  moderatorChecks,
  hasPositiveLabels = false,
  compact = false,
  showAdvisory = false,
}: {
  evidence?: LlmEvidenceItem[] | null;
  reason?: string | null;
  moderatorChecks?: string[] | null;
  hasPositiveLabels?: boolean;
  compact?: boolean;
  showAdvisory?: boolean;
}) {
  const usableEvidence = evidence?.filter((item) => item.quote && item.explanation) ?? [];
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
        {hasModeratorChecks && <details className="llm-review-checks-disclosure">
          <summary>
            <span>Điểm cần moderator kiểm tra</span>
            <span className="llm-evidence-count">{usableModeratorChecks.length}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          {usableModeratorChecks.length ? <ul>{usableModeratorChecks.map((check, index) => <li key={`${check}-${index}`}>{check}</li>)}</ul> : <p>Không có điểm kiểm tra bổ sung từ nội dung bình luận.</p>}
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
        <section className="llm-review-checks" aria-label="Điểm cần moderator kiểm tra">
          <h4>Điểm cần moderator kiểm tra</h4>
          {hasModeratorChecks
            ? usableModeratorChecks.length
              ? <ul>{usableModeratorChecks.map((check, index) => <li key={`${check}-${index}`}>{check}</li>)}</ul>
              : <p>Không có điểm kiểm tra bổ sung từ nội dung bình luận.</p>
            : <p>Lượt LLM cũ chưa lưu mục kiểm tra này. Có thể chạy lại để cập nhật.</p>}
        </section>
        <p className="llm-policy-note">Chưa kết nối kho chính sách; LLM không trích mã điều khoản.</p>
      </>}
      {showAdvisory && <div className="llm-advisory-note"><ShieldCheck size={15} aria-hidden="true" /><span>LLM chỉ hỗ trợ xem xét. Moderator đưa ra quyết định cuối cùng.</span></div>}
    </div>
  );
}
