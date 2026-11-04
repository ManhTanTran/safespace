import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BrainCircuit,
  CircleAlert,
  FileText,
  FlaskConical,
  Play,
  Scale,
  Shield,
} from 'lucide-react';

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
type BackendHealth = {
  llm_test_configured: boolean;
  llm_test_model: string;
  analyzer_mode: string;
};

const TOXICITY_LABELS: ToxicityLabel[] = ['toxic', 'severe_toxic', 'obscene', 'threat', 'insult', 'identity_hate'];
const LABEL_TITLES: Record<ToxicityLabel, string> = {
  toxic: 'Toxicity', severe_toxic: 'Severe toxic', obscene: 'Obscene',
  threat: 'Threat', insult: 'Insult', identity_hate: 'Identity hate',
};
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL ?? 'http://127.0.0.1:8000';

export default function ModelTestApp() {
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const backendOnline = health !== null;

  useEffect(() => {
    document.title = 'SafeSpace · Model Lab';
    let active = true;
    async function refreshHealth() {
      try {
        const response = await fetch(`${BACKEND_URL}/health`);
        if (!response.ok) throw new Error('Backend offline');
        const data = await response.json();
        if (active) setHealth(data);
      } catch {
        if (active) setHealth(null);
      }
    }
    void refreshHealth();
    const timer = window.setInterval(() => void refreshHealth(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="model-lab-page">
      <header className="model-lab-topbar">
        <a className="model-lab-brand" href="/" aria-label="Trở lại SafeSpace">
          <span className="model-lab-mark"><Shield size={18} /></span>
          <span><strong>SafeSpace</strong><small>MODEL LAB</small></span>
        </a>
        <div className="model-lab-top-actions">
          <span className={`model-lab-connection ${backendOnline ? 'is-online' : ''}`}>
            <i aria-hidden="true" />{backendOnline ? 'Backend connected' : 'Backend offline'}
          </span>
          <a className="model-lab-back" href="/"><ArrowLeft size={15} /> User workspace</a>
        </div>
      </header>

      <main className="model-lab-main">
        <div className="model-lab-title-row">
          <div>
            <div className="model-lab-kicker"><FlaskConical size={14} /> Evaluation workspace</div>
            <h1>Model evaluation</h1>
            <p>Run a labeled benchmark in isolation and inspect where model and LLM predictions differ.</p>
          </div>
          <span className="model-lab-scope"><BrainCircuit size={15} /> Isolated from moderation</span>
        </div>

        <div className="model-lab-notice" role="note">
          <Shield size={17} />
          <p><strong>Evaluation only.</strong> Uploaded comments are sent to the local benchmark endpoint; uncertain rows may be sent to the configured LLM. This workspace does not publish results, change routing thresholds, or activate a model release.</p>
        </div>

        <ModelTestWorkspace backendOnline={backendOnline} health={health} />

        <footer className="model-lab-footer">
          <span>SafeSpace Model Lab</span><span>Benchmark results are for review; they do not change production policy.</span>
        </footer>
      </main>
    </div>
  );
}

function ModelTestWorkspace({ backendOnline, health }: { backendOnline: boolean; health: BackendHealth | null }) {
  const [samples, setSamples] = useState<ModelTestSample[]>([]);
  const [datasetTotalRows, setDatasetTotalRows] = useState(0);
  const [datasetSkippedRows, setDatasetSkippedRows] = useState(0);
  const [fileName, setFileName] = useState('');
  const [job, setJob] = useState<ModelTestJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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
      const startResponse = await fetch(`${BACKEND_URL}/api/model-tests`, {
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
        const pollResponse = await fetch(`${BACKEND_URL}/api/model-tests/${current.job_id}`);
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
    <div className="model-test-grid">
      <section className="panel model-test-setup">
        <div className="panel-heading"><div><div className="panel-title-row"><h2>Dataset kiểm thử</h2></div><p>CSV cần comment_text và đủ sáu cột nhãn 0/1 hoặc true/false.</p></div><FileText size={17} className="heading-icon" /></div>
        <label className="model-test-file" htmlFor="model-test-csv"><FileText size={18} /><strong>{fileName || 'Chọn file CSV'}</strong><span>{samples.length ? `${samples.length.toLocaleString()} comment đủ nhãn · ${datasetTotalRows.toLocaleString()} dòng tổng${datasetSkippedRows ? ` · đã bỏ ${datasetSkippedRows.toLocaleString()} dòng thiếu nhãn/nội dung` : ''}` : 'CSV đã ghép comment với sáu cột nhãn'}</span><input id="model-test-csv" type="file" accept=".csv,text/csv" onChange={(event) => void readDataset(event.target.files?.[0])} disabled={busy} /></label>
        <div className="model-test-labels">{TOXICITY_LABELS.map((label) => <span key={label}>{label}</span>)}</div>
        <div className="model-test-config">
          <div><span>Backend</span><strong className={backendOnline ? 'config-ready' : 'config-missing'}>{backendOnline ? 'Đang kết nối' : 'Chưa chạy'}</strong></div>
          <div><span>OpenRouter API key</span><strong className={health?.llm_test_configured ? 'config-ready' : 'config-missing'}>{health?.llm_test_configured ? 'Đã cấu hình' : 'Chưa cấu hình'}</strong></div>
          <div><span>Model hiện tại</span><strong>{health?.analyzer_mode || '—'}</strong></div>
          <div><span>LLM được chọn</span><strong>{health?.llm_test_model || '—'}</strong></div>
        </div>
        <button className="model-test-run" onClick={() => void runBenchmark()} disabled={!samples.length || busy || !backendOnline || !health?.llm_test_configured || !modelReady}>
          <Play size={15} fill="currentColor" /> {busy ? `Đang chấm ${job?.completed ?? 0}/${job?.total ?? samples.length}…` : 'Chạy benchmark'}
        </button>
        {busy && <div className="model-test-progress" aria-label={`Tiến độ ${job?.progress ?? 0}%`}><i style={{ width: `${job?.progress ?? 0}%` }} /></div>}
        {!health?.llm_test_configured && <p className="model-test-hint">Điền OPENROUTER_API_KEY trong file .env của backend rồi khởi động lại.</p>}
        {health?.analyzer_mode === 'heuristic_fallback' && <p className="model-test-hint">Backend chưa nạp model phân loại mà đang dùng heuristic dự phòng. Hãy cấu hình model trước khi benchmark.</p>}
        {error && <p className="model-test-error" role="alert"><CircleAlert size={14} />{error}</p>}
      </section>

      <section className="panel model-test-methods">
        <div className="panel-heading"><div><div className="panel-title-row"><h2>Phạm vi benchmark</h2></div><p>Hai phương pháp, cùng dataset và nhãn chuẩn.</p></div><Scale size={17} className="heading-icon" /></div>
        <article><span className="method-index">01</span><div><strong>Model hiện tại</strong><p>Dùng điểm sáu nhãn và ngưỡng routing đang có.</p></div></article>
        <article><span className="method-index">02</span><div><strong>Model + LLM</strong><p>Model xử lý trước; LLM chỉ chấm comment có nhãn sát ngưỡng ±{summary?.uncertainty_margin ?? 0.15}.</p></div></article>
        <div className="model-test-limit"><CircleAlert size={14} /><span>Backend xử lý theo lô 200 dòng, giữ tối đa 100 comment chờ LLM và chỉ gửi 2 yêu cầu cùng lúc.</span></div>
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
