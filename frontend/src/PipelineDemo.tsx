import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BrainCircuit,
  Check,
  CircleAlert,
  Clock3,
  Inbox,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { PipelineLiveView, type PipelineComment } from './PipelineLive';

type DemoDecision = 'Cho hiển thị' | 'Ẩn bình luận';
type DemoScenario = 'flagged' | 'clean';

type PipelineStep = {
  title: string;
  detail: string;
  kind?: 'skip' | 'final';
};

type Scenario = {
  commentId: string;
  author: string;
  source: string;
  time: string;
  body: string;
  modelResult: string;
  llmResult: string;
  steps: PipelineStep[];
};

const scenarios: Record<DemoScenario, Scenario> = {
  flagged: {
    commentId: 'YT-DEMO-2048',
    author: 'Maya Chen',
    source: 'YouTube Extension',
    time: 'vừa nhận',
    body: "You're useless; nobody asked for your opinion. Stop pretending you know what you're talking about.",
    modelResult: 'Mô phỏng nhãn: Toxic · Insult',
    llmResult: 'Mô phỏng ý kiến LLM: đồng ý với nhãn Toxic · Insult. Lý do: công kích cá nhân.',
    steps: [
      { title: 'Nhận bình luận', detail: 'Extension gửi comment từ video YouTube.' },
      { title: 'Lưu vào backend', detail: 'Lưu comment trước khi bắt đầu phân tích.' },
      { title: 'Chờ model', detail: 'Xếp theo thứ tự nhận (FIFO); hàng chờ model tối đa 100 comment.' },
      { title: 'Model phân tích', detail: 'Model chấm sáu nhãn; demo này giả lập kết quả, không gọi model.' },
      { title: 'Giữ lại và tạo case', detail: 'Model gắn cờ nên comment ở trạng thái HELD, chờ xử lý.' },
      { title: 'LLM xem xét thêm', detail: 'Đưa vào hàng chờ; tối đa hai yêu cầu OpenRouter chạy cùng lúc.' },
      { title: 'Gửi ý kiến thứ hai', detail: 'LLM trả nhãn và lý do ngắn, không tự quyết định ẩn hay đăng.' },
      { title: 'Moderator quyết định', detail: 'Moderator chọn cho hiển thị hoặc ẩn bình luận.' , kind: 'final' },
    ],
  },
  clean: {
    commentId: 'USER-DEMO-1052',
    author: 'Linh Nguyễn',
    source: 'Dashboard người dùng',
    time: 'vừa nhận',
    body: 'Cảm ơn phần giải thích rất rõ. Mình thích ví dụ ở đoạn cuối!',
    modelResult: 'Mô phỏng nhãn: không có nhãn vượt ngưỡng',
    llmResult: 'LLM được bỏ qua vì model không gắn cờ bình luận này.',
    steps: [
      { title: 'Nhận bình luận', detail: 'Người dùng gửi comment từ dashboard.' },
      { title: 'Lưu vào backend', detail: 'Lưu comment trước khi bắt đầu phân tích.' },
      { title: 'Chờ model', detail: 'Xếp theo thứ tự nhận (FIFO); hàng chờ model tối đa 100 comment.' },
      { title: 'Model phân tích', detail: 'Model chấm sáu nhãn; demo này giả lập kết quả, không gọi model.' },
      { title: 'Bỏ qua LLM', detail: 'Model không gắn cờ nên không cần gửi comment sang LLM.', kind: 'skip' },
      { title: 'Đăng bình luận', detail: 'Comment sạch được publish tự động theo luồng hiện tại.', kind: 'final' },
    ],
  },
};

const overviewSteps = [
  { title: 'Nguồn bình luận', detail: 'YouTube Extension hoặc /user', icon: <MessageCircle size={18} /> },
  { title: 'Backend lưu comment', detail: 'Lưu trước khi xử lý', icon: <Inbox size={18} /> },
  { title: 'Hàng chờ model', detail: 'FIFO · tối đa 100 chờ', icon: <Clock3 size={18} /> },
  { title: 'Model local', detail: 'Chấm tối đa 16 mỗi lượt', icon: <BrainCircuit size={18} /> },
];

export function PipelineDemoPage({ backendOnline, llmConfigured, comments, totalCount, onRetryLlm, retryingLlmCommentId }: {
  backendOnline: boolean;
  llmConfigured: boolean;
  comments: PipelineComment[];
  totalCount: number;
  onRetryLlm: (commentId: string) => void;
  retryingLlmCommentId: string | null;
}) {
  const [view, setView] = useState<'live' | 'demo'>('live');
  const [scenarioKey, setScenarioKey] = useState<DemoScenario>('flagged');
  const [activeStep, setActiveStep] = useState(0);
  const [decision, setDecision] = useState<DemoDecision | null>(null);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<number | null>(null);
  const scenario = scenarios[scenarioKey];
  const finished = activeStep >= scenario.steps.length;
  const currentStep = Math.min(activeStep + 1, scenario.steps.length);
  const waitingForDecision = scenarioKey === 'flagged' && finished && !decision;

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  function chooseScenario(nextScenario: DemoScenario) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setScenarioKey(nextScenario);
    setActiveStep(0);
    setDecision(null);
    setRunning(false);
  }

  function resetDemo() {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    setActiveStep(0);
    setDecision(null);
    setRunning(false);
  }

  function runPipeline() {
    if (running) return;
    resetDemo();
    setRunning(true);

    let nextStep = 0;
    const advance = () => {
      nextStep += 1;
      setActiveStep(nextStep);
      if (nextStep >= scenario.steps.length) {
        timerRef.current = null;
        setRunning(false);
        return;
      }
      timerRef.current = window.setTimeout(advance, 720);
    };

    timerRef.current = window.setTimeout(advance, 350);
  }

  return <>
    <div className="page-heading pipeline-heading">
      <div>
        <div className="eyebrow"><span className="eyebrow-line" /> COMMENT PIPELINE</div>
        <h1>Comment được xử lý như thế nào?</h1>
        <p>Xem bình luận thật đang ở bước nào, hoặc mở demo để tìm hiểu luồng xử lý.</p>
      </div>
      <div className="pipeline-view-switch" role="group" aria-label="Chọn dữ liệu pipeline">
        <button type="button" className={view === 'live' ? 'selected' : ''} aria-pressed={view === 'live'} onClick={() => setView('live')}><MessageCircle size={14} /> Bình luận thật</button>
        <button type="button" className={view === 'demo' ? 'selected' : ''} aria-pressed={view === 'demo'} onClick={() => setView('demo')}><Sparkles size={14} /> Demo luồng</button>
      </div>
    </div>

    {view === 'live' ? <PipelineLiveView backendOnline={backendOnline} llmConfigured={llmConfigured} comments={comments} totalCount={totalCount} onRetryLlm={onRetryLlm} retryingLlmCommentId={retryingLlmCommentId} /> : <>
    <div className="pipeline-demo-warning" role="note">
      <CircleAlert size={17} aria-hidden="true" />
      <p><strong>Đây là mô phỏng bằng dữ liệu mẫu.</strong> Các nút bên dưới không gọi model/LLM và không thay đổi dữ liệu trong backend.</p>
    </div>

    <section className="pipeline-map panel" aria-labelledby="pipeline-map-heading">
      <div className="panel-heading pipeline-panel-heading">
        <div><div className="panel-title-row"><h3 id="pipeline-map-heading">Luồng xử lý</h3><span className="count-bubble">MODEL → LLM → MODERATOR</span></div><p>LLM chỉ xem lại bình luận bị model gắn cờ; moderator quyết định cuối cùng.</p></div>
        <ShieldCheck size={18} className="heading-icon" aria-hidden="true" />
      </div>

      <div className="pipeline-overview-flow" aria-label="Các bước nhận và phân tích bình luận">
        {overviewSteps.map((step, index) => <div className="pipeline-overview-step" key={step.title}>
          <span className="pipeline-node-index">0{index + 1}</span>
          <span className="pipeline-node-icon" aria-hidden="true">{step.icon}</span>
          <strong>{step.title}</strong>
          <small>{step.detail}</small>
        </div>)}
      </div>

      <div className="pipeline-branch-label"><span /> Kết quả model sẽ rẽ theo hai hướng <span /></div>
      <div className="pipeline-route-grid">
        <article className="pipeline-route-card route-clean">
          <div className="pipeline-route-heading"><span className="route-icon"><Check size={17} aria-hidden="true" /></span><div><strong>Model không gắn cờ</strong><small>Đường đi ngắn</small></div></div>
          <div className="pipeline-route-body">
            <div><span className="route-status-dot" /><strong>Publish bình luận</strong></div>
            <p>Không cần gọi LLM. Comment sạch được đưa lên feed.</p>
          </div>
          <span className="pipeline-route-tag">LLM được bỏ qua</span>
        </article>

        <article className="pipeline-route-card route-flagged">
          <div className="pipeline-route-heading"><span className="route-icon"><CircleAlert size={17} aria-hidden="true" /></span><div><strong>Model gắn cờ</strong><small>Giữ lại để xem xét thêm</small></div></div>
          <div className="pipeline-flagged-flow">
            <div><span>1</span><strong>Giữ lại</strong><small>Tạo case</small></div>
            <div><span>2</span><strong>LLM góp ý</strong><small>Tối đa 2 lượt cùng lúc</small></div>
            <div><span>3</span><strong>Moderator</strong><small>Chọn đăng hoặc ẩn</small></div>
          </div>
          <p className="pipeline-human-note"><UserRound size={14} aria-hidden="true" /> LLM chỉ đưa ý kiến thứ hai, không tự xử phạt bình luận.</p>
        </article>
      </div>
    </section>

    <section className="pipeline-trace panel" aria-labelledby="pipeline-trace-heading">
      <div className="panel-heading pipeline-panel-heading">
        <div><div className="panel-title-row"><h3 id="pipeline-trace-heading">Thử từng bước với một comment</h3><span className="pipeline-sample-tag">COMMENT MẪU</span></div><p>Chọn một tình huống rồi bấm “Chạy bước tiếp” để xem comment đi qua pipeline.</p></div>
        <MessageCircle size={18} className="heading-icon" aria-hidden="true" />
      </div>

      <div className="pipeline-scenario-switch" role="group" aria-label="Chọn tình huống mô phỏng">
        <button type="button" className={scenarioKey === 'flagged' ? 'selected' : ''} aria-pressed={scenarioKey === 'flagged'} onClick={() => chooseScenario('flagged')} disabled={running}>
          <CircleAlert size={15} aria-hidden="true" /> Comment bị gắn cờ
        </button>
        <button type="button" className={scenarioKey === 'clean' ? 'selected' : ''} aria-pressed={scenarioKey === 'clean'} onClick={() => chooseScenario('clean')} disabled={running}>
          <Check size={15} aria-hidden="true" /> Comment sạch
        </button>
      </div>

      <div className="pipeline-trace-grid">
        <article className="pipeline-sample-comment">
          <div className="pipeline-comment-meta"><span className="pipeline-avatar">{scenario.author.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span><div><strong>{scenario.author}</strong><span>{scenario.source} · {scenario.time}</span></div></div>
          <span className="pipeline-comment-id">{scenario.commentId}</span>
          <p className="pipeline-comment-body">{scenario.body}</p>
          {activeStep > 3 || finished ? <div className="pipeline-model-result"><BrainCircuit size={15} aria-hidden="true" /><span>{scenario.modelResult}</span></div> : null}
          {(scenarioKey === 'clean' ? activeStep > 4 || finished : activeStep > 6 || finished) && <div className="pipeline-llm-result"><Sparkles size={15} aria-hidden="true" /><span>{scenario.llmResult}</span></div>}
          {scenarioKey === 'flagged' && finished && <div className="pipeline-demo-decision">
            <strong>{decision ? `Quyết định demo: ${decision}` : 'Moderator chọn kết quả (chỉ trong demo)'}</strong>
            <div>
              <button type="button" className={decision === 'Cho hiển thị' ? 'chosen' : ''} aria-pressed={decision === 'Cho hiển thị'} onClick={() => setDecision('Cho hiển thị')}>Cho hiển thị</button>
              <button type="button" className={decision === 'Ẩn bình luận' ? 'chosen' : ''} aria-pressed={decision === 'Ẩn bình luận'} onClick={() => setDecision('Ẩn bình luận')}>Ẩn bình luận</button>
            </div>
          </div>}
        </article>

        <div className="pipeline-timeline">
          <div className="pipeline-timeline-heading"><strong>Tiến trình comment</strong><span>{finished ? 'Đã hoàn tất' : `Bước ${currentStep}/${scenario.steps.length}`}</span></div>
          <div className="pipeline-progress-track" role="progressbar" aria-label="Tiến độ mô phỏng" aria-valuemin={0} aria-valuemax={scenario.steps.length} aria-valuenow={Math.min(activeStep, scenario.steps.length)}><span style={{ width: `${(Math.min(activeStep, scenario.steps.length) / scenario.steps.length) * 100}%` }} /></div>
          <ol className="pipeline-timeline-list">
            {scenario.steps.map((step, index) => {
              const stepState = waitingForDecision && index === scenario.steps.length - 1
                ? 'active'
                : index < activeStep ? 'done' : index === activeStep && !finished ? 'active' : 'upcoming';
              return <li className={`pipeline-timeline-step ${stepState} ${step.kind ?? ''}`} key={step.title} aria-current={stepState === 'active' ? 'step' : undefined}>
                <span className="pipeline-timeline-marker">{stepState === 'done' ? <Check size={12} aria-hidden="true" /> : <span>{String(index + 1).padStart(2, '0')}</span>}</span>
                <div><strong>{step.title}</strong><p>{step.detail}</p></div>
                {stepState === 'active' && <span className="pipeline-step-state">{waitingForDecision ? 'Chờ bạn quyết định' : running ? 'Đang chạy' : 'Sắp chạy'}</span>}
              </li>;
            })}
          </ol>
          <div className="pipeline-demo-controls">
            <button type="button" className="button-secondary" onClick={resetDemo}>{running ? 'Dừng demo' : 'Đặt lại'}</button>
            <button type="button" className="pipeline-next-button" onClick={runPipeline} disabled={running || waitingForDecision}>
              {running ? `Đang chạy · ${currentStep}/${scenario.steps.length}` : waitingForDecision ? 'Chờ moderator quyết định' : finished ? 'Chạy lại toàn bộ' : 'Chạy toàn bộ pipeline'} <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
          <p className="pipeline-demo-status" role="status" aria-live="polite">
            {running
              ? `Đang chạy bước ${currentStep}: ${scenario.steps[Math.min(activeStep, scenario.steps.length - 1)].title}.`
              : waitingForDecision
                ? 'Model và LLM đã xong. Chọn cho hiển thị hoặc ẩn để kết thúc luồng demo.'
                : finished
                  ? `Demo hoàn tất${decision ? ` · moderator chọn: ${decision}` : ''}. Bấm “Chạy lại toàn bộ” để xem lại.`
                  : `Sẵn sàng chạy toàn bộ · bắt đầu ở bước ${currentStep}: ${scenario.steps[activeStep].title}.`}
          </p>
        </div>
      </div>
    </section>
    </>}
  </>;
}
