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
  hasPositiveLabels = false,
  compact = false,
}: {
  evidence?: LlmEvidenceItem[] | null;
  reason?: string | null;
  hasPositiveLabels?: boolean;
  compact?: boolean;
}) {
  const usableEvidence = evidence?.filter((item) => item.quote && item.explanation) ?? [];
  const hasStructuredResult = evidence !== undefined && evidence !== null;
  const hasResult = hasStructuredResult || Boolean(reason?.trim());

  if (!hasResult) return null;

  return (
    <div className={`llm-explanation${compact ? ' compact' : ''}`} role="group" aria-label="Giải thích của LLM">
      <section className="llm-evidence" aria-label="Bằng chứng và giải thích">
        <h4>Bằng chứng từ bình luận</h4>
        {usableEvidence.length ? (
          <ol>
            {usableEvidence.map((item, index) => (
              <li key={`${item.quote}-${index}`}>
                <blockquote>“{item.quote}”</blockquote>
                <div className="llm-evidence-labels" aria-label="Nhãn liên quan">
                  {item.labels.map((label) => <span key={label}>{LABEL_NAMES[label] ?? label}</span>)}
                </div>
                <p>{item.explanation}</p>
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
        )}
        {!usableEvidence.length && reason?.trim() && <p className="llm-explanation-legacy"><strong>Lý do LLM:</strong> {reason}</p>}
      </section>
    </div>
  );
}
