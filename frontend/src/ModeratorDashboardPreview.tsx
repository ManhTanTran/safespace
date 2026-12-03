import { ArrowUpRight, Check, ChevronDown, Clock3, Flag, Inbox, Moon, Search, ShieldCheck, Sun, Users } from 'lucide-react';
import { useState } from 'react';
import './moderator-dashboard-preview.css';

const pages = [
  { id: 'community', name: 'SafeSpace · Cộng đồng', platform: 'Website', owner: 'Linh Nguyễn', mine: true },
  { id: 'youtube', name: 'YouTube · Demo', platform: 'YouTube', owner: 'Minh Trần', mine: false },
  { id: 'instagram', name: 'Instagram · Studio', platform: 'Instagram', owner: 'An Lê', mine: false },
] as const;

type DemoCase = { id: string; page: string; author: string; text: string; quote: string; label: string; score: number; time: string; urgent: boolean; explanation: string };

const cases: DemoCase[] = [
  { id: 'SS-1042', page: 'community', author: 'alex.design', text: 'You are an idiot. Nobody should listen to you.', quote: 'You are an idiot.', label: 'Insult', score: 0.96, time: '2 phút trước', urgent: true, explanation: 'Tác giả gọi trực tiếp người đối thoại là “an idiot”. Câu sau tiếp tục hạ thấp người đó. Nội dung phù hợp với nhãn Insult.' },
  { id: 'SS-1041', page: 'community', author: 'namnguyen', text: 'This entire project is a damn mess.', quote: 'a damn mess', label: 'Obscene', score: 0.74, time: '7 phút trước', urgent: false, explanation: 'Cụm từ có lời chửi thề hướng vào dự án. Hãy đối chiếu quy tắc của Page về lời tục trong góp ý.' },
  { id: 'SS-1040', page: 'community', author: 'studio.mia', text: 'Your reply is pathetic.', quote: 'pathetic', label: 'Toxicity', score: 0.82, time: '12 phút trước', urgent: false, explanation: 'Từ “pathetic” mang sắc thái miệt thị. Bình luận nhắm vào câu trả lời, nên cần xem thêm ngữ cảnh trước khi quyết định.' },
  { id: 'YT-3209', page: 'youtube', author: 'basketballfan', text: 'That player is trash and always will be.', quote: 'That player is trash', label: 'Insult', score: 0.91, time: '4 phút trước', urgent: true, explanation: 'Cụm trích dẫn dùng lời hạ nhục trực tiếp một cầu thủ. Nhãn Insult phù hợp với cách câu này nhắm vào cá nhân.' },
  { id: 'YT-3208', page: 'youtube', author: 'courtview', text: 'What the hell was that call?', quote: 'the hell', label: 'Obscene', score: 0.68, time: '16 phút trước', urgent: false, explanation: 'Câu cảm thán có lời tục khi nói về quyết định trọng tài.' },
  { id: 'IG-0206', page: 'instagram', author: 'linh.photo', text: 'This edit is garbage.', quote: 'This edit is garbage', label: 'Toxicity', score: 0.76, time: '21 phút trước', urgent: false, explanation: 'Câu nói có giọng điệu gay gắt và đề cập đến bản chỉnh sửa. Moderator có thể cân nhắc ngữ cảnh góp ý.' },
];

const number = new Intl.NumberFormat('vi-VN');
type Decision = 'Duyệt' | 'Ẩn';
type Filter = 'waiting' | 'urgent' | 'done';

export function ModeratorDashboardPreview() {
  const [dark, setDark] = useState(() => localStorage.getItem('safespace-theme') === 'dark');
  const [pageId, setPageId] = useState<string>('all');
  const [selectedId, setSelectedId] = useState(cases[0].id);
  const [filter, setFilter] = useState<Filter>('waiting');
  const [query, setQuery] = useState('');
  const [decisions, setDecisions] = useState<Partial<Record<string, { action: Decision; reason: string }>>>({});
  const [reason, setReason] = useState('');
  const waiting = cases.filter((item) => !decisions[item.id]);
  const urgent = waiting.filter((item) => item.urgent);
  const scoped = cases.filter((item) => pageId === 'all' || item.page === pageId);
  const visible = scoped.filter((item) => {
    const matchesFilter = filter === 'done' ? !!decisions[item.id] : !decisions[item.id] && (filter !== 'urgent' || item.urgent);
    return matchesFilter && `${item.id} ${item.author} ${item.text}`.toLowerCase().includes(query.trim().toLowerCase());
  });
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0];
  const activePage = pages.find((page) => page.id === pageId);
  const selectedPage = pages.find((page) => page.id === selected?.page);
  const decision = selected && decisions[selected.id];

  function choosePage(id: string) {
    setPageId(id);
    setReason('');
  }

  function decide(action: Decision) {
    if (!selected || !reason.trim()) return;
    setDecisions((current) => ({ ...current, [selected.id]: { action, reason: reason.trim() } }));
    setReason('');
  }

  return <div className="dd-preview" data-preview-theme={dark ? 'dark' : 'light'}>
    <aside className="dd-sidebar">
      <a className="dd-brand" href="/preview/moderator"><i><ShieldCheck size={21} /></i><div>Safe<span>Space</span><small>Moderator workspace</small></div></a>
      <nav aria-label="Không gian làm việc">
        <a className="dd-nav-current" href="#dd-queue"><Inbox size={17} /> Kiểm duyệt <b>{waiting.length}</b></a>
        <a href="#dd-pages"><Users size={17} /> Page được giao</a>
      </nav>
      <div className="dd-profile"><span>LN</span><div><strong>Linh Nguyễn</strong><small>Moderator</small></div></div>
    </aside>
    <main className="dd-main">
      <header className="dd-top"><span>SafeSpace Studio <span aria-hidden="true">/</span> <strong>Kiểm duyệt</strong></span><div><span className="dd-demo-tag">Dữ liệu mẫu</span><button type="button" aria-label={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} onClick={() => setDark(!dark)}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button></div></header>
      <div className="dd-content">
        <div className="dd-heading"><h1>Bàn kiểm duyệt</h1><p>Theo dõi hàng chờ và xử lý bình luận trên các Page được giao.</p></div>
        <div className="dd-metrics">
          {[
            { label: 'Còn chờ xem xét', value: waiting.length, icon: <Inbox size={17} /> },
            { label: 'Ưu tiên cao', value: urgent.length, icon: <Flag size={17} /> },
            { label: 'Đã quyết định', value: Object.keys(decisions).length, icon: <Check size={17} /> },
            { label: 'Page được giao', value: pages.length, icon: <Users size={17} /> },
          ].map((metric) => <div className="dd-metric" key={metric.label}><span>{metric.icon}{metric.label}</span><strong>{number.format(metric.value)}</strong></div>)}
        </div>
        <section className="dd-panel" id="dd-pages" aria-labelledby="dd-pages-title">
          <header className="dd-panel-heading"><h2 id="dd-pages-title">Tổng quan Page</h2><button type="button" className="dd-quiet" aria-pressed={pageId === 'all'} onClick={() => choosePage('all')}>Tất cả Page</button></header>
          <div className="dd-table-scroll"><table className="dd-pages-table">
            <thead><tr><th scope="col">Page</th><th scope="col">Còn chờ</th><th scope="col">Ưu tiên cao</th><th scope="col">Moderator phụ trách</th></tr></thead>
            <tbody>{pages.map((page) => <tr key={page.id} className={pageId === page.id ? 'dd-row-selected' : ''}>
              <th scope="row"><button className="dd-page-link" type="button" aria-pressed={pageId === page.id} onClick={() => choosePage(page.id)}><strong>{page.name}</strong><small>{page.platform}</small><ArrowUpRight size={13} /></button></th>
              <td><b>{waiting.filter((item) => item.page === page.id).length}</b></td>
              <td>{urgent.filter((item) => item.page === page.id).length}</td>
              <td>{page.owner}{page.mine && <span className="dd-badge dd-green">Bạn</span>}</td>
            </tr>)}</tbody>
          </table></div>
        </section>
        <div className="dd-workbench" id="dd-queue">
          <section className="dd-panel dd-queue" aria-labelledby="dd-queue-title">
            <header className="dd-panel-heading"><div><h2 id="dd-queue-title">Hàng đợi bình luận</h2><small>{activePage?.name ?? 'Tất cả Page được giao'}</small></div><span className="dd-badge">{visible.length} bình luận</span></header>
            <div className="dd-controls">
              <label className="dd-search"><Search size={16} /><input aria-label="Tìm bình luận" placeholder="Tìm theo nội dung, tác giả hoặc mã…" value={query} onChange={(event) => { setQuery(event.target.value); setReason(''); }} /></label>
              <div className="dd-filters" role="group" aria-label="Lọc hàng đợi">
                {([['waiting', 'Đang chờ'], ['urgent', 'Ưu tiên cao'], ['done', 'Đã quyết định']] as const).map(([key, name]) => <button type="button" key={key} aria-pressed={key === filter} onClick={() => { setFilter(key); setReason(''); }}>{name}</button>)}
              </div>
            </div>
            <div className="dd-case-list">
              {visible.map((item) => <button className="dd-case" key={item.id} type="button" aria-pressed={selected?.id === item.id} onClick={() => { setSelectedId(item.id); setReason(''); }}>
                <span className="dd-case-meta"><strong>{item.author}</strong><small>{item.id} · {item.time}</small></span>
                <span className="dd-case-text">{item.text}</span>
                <span className="dd-case-tags"><span className={`dd-badge ${item.urgent ? 'dd-amber' : ''}`}>{item.urgent ? 'Ưu tiên cao' : item.label}</span><small>{pages.find((page) => page.id === item.page)?.name}</small></span>
              </button>)}
              {!visible.length && <p className="dd-empty">Không có bình luận phù hợp.</p>}
            </div>
          </section>
          <section className="dd-panel dd-detail" aria-label="Chi tiết bình luận">
            {selected ? <>
              <header className="dd-panel-heading"><div><h2>{selected.id}</h2><small>{selectedPage?.name}</small></div><span className={`dd-badge ${decision ? 'dd-green' : 'dd-amber'}`}>{decision ? 'Đã quyết định' : <><Clock3 size={12} /> Chờ xem xét</>}</span></header>
              <div className="dd-detail-body">
                <div><strong>{selected.author}</strong><blockquote>{selected.text}</blockquote></div>
                <div className="dd-evidence"><h3>Ý kiến thứ hai từ LLM</h3><div className="dd-signal"><span className="dd-badge">{selected.label}</span><small>Điểm model {number.format(selected.score)}</small></div><p>{selected.explanation}</p><details><summary>Trích dẫn <ChevronDown size={15} /></summary><q>{selected.quote}</q></details></div>
                {decision ? <div className="dd-decision"><h3>Quyết định của moderator</h3><p><strong>{decision.action === 'Duyệt' ? 'Đã duyệt' : 'Đã ẩn'}</strong> · {decision.reason}</p></div> :
                  <div className="dd-decision"><h3>Quyết định của moderator</h3><label htmlFor="dd-reason">Lý do</label><textarea id="dd-reason" rows={2} placeholder="Ghi lý do quyết định…" value={reason} onChange={(event) => setReason(event.target.value)} /><div><button type="button" disabled={!reason.trim()} onClick={() => decide('Duyệt')}><Check size={15} /> Duyệt</button><button type="button" disabled={!reason.trim()} onClick={() => decide('Ẩn')}>Ẩn bình luận</button></div></div>}
              </div>
            </> : <p className="dd-empty">Chi tiết sẽ hiển thị khi có bình luận phù hợp.</p>}
          </section>
        </div>
      </div>
    </main>
  </div>;
}
