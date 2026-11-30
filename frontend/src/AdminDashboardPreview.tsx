import { Clock3, LayoutGrid, Moon, Search, ShieldCheck, Sun, Users } from 'lucide-react';
import { useState } from 'react';
import './moderator-dashboard-preview.css';

const pages = [
  { id: 'web', name: 'SafeSpace · Cộng đồng', platform: 'Website', locked: false, owners: ['Linh Nguyễn', 'Minh Trần'], people: ['Bảo An', 'Gia Hân', 'Hoàng Nam'], requests: [] },
  { id: 'yt', name: 'YouTube · Demo', platform: 'YouTube', locked: false, owners: ['Minh Trần'], people: ['Hoàng Nam', 'Mai Phương'], requests: [] },
  { id: 'ig', name: 'Instagram · Studio', platform: 'Instagram', locked: true, owners: ['An Lê'], people: ['Gia Hân'], requests: ['Khánh Vy', 'Tuấn Anh'] },
];

export function AdminDashboardPreview() {
  const [dark, setDark] = useState(() => localStorage.getItem('safespace-theme') === 'dark');
  const [view, setView] = useState<'pages' | 'members'>('pages');
  const [activeId, setActiveId] = useState('ig');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Partial<Record<string, 'Duyệt' | 'Từ chối'>>>({});
  const remaining = (page: typeof pages[number]) => page.requests.filter((name) => !results[name]).length;
  const members = (page: typeof pages[number]) => [...page.people, ...page.requests.filter((name) => results[name] === 'Duyệt')];
  const filtered = pages.filter((page) => `${page.name} ${page.platform}`.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  const active = filtered.find((page) => page.id === activeId) ?? filtered[0];
  const metrics = [
    { label: 'Page quản lý', value: pages.length, icon: <LayoutGrid size={17} /> },
    { label: 'Lượt tham gia', value: pages.reduce((total, page) => total + members(page).length, 0), icon: <Users size={17} /> },
    { label: 'Moderator', value: new Set(pages.flatMap((page) => page.owners)).size, icon: <ShieldCheck size={17} /> },
    { label: 'Yêu cầu đang chờ', value: pages.reduce((total, page) => total + remaining(page), 0), icon: <Clock3 size={17} /> },
  ];

  return <div className="dd-preview" data-preview-theme={dark ? 'dark' : 'light'}>
    <aside className="dd-sidebar">
      <a className="dd-brand" href="/preview/admin"><i><ShieldCheck size={21} /></i><div>Safe<span>Space</span><small>Community Admin</small></div></a>
      <nav aria-label="Quản lý cộng đồng">
        <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}><LayoutGrid size={17} /> Quản lý Page</button>
        <button type="button" aria-pressed={view === 'members'} onClick={() => setView('members')}><Users size={17} /> Quản lý thành viên</button>
      </nav>
      <div className="dd-profile"><span>MA</span><div><strong>Minh Anh</strong><small>Community Admin</small></div></div>
    </aside>
    <main className="dd-main">
      <header className="dd-top"><span>SafeSpace Studio / <strong>Community Admin</strong></span><div><span className="dd-demo-tag">Dữ liệu mẫu</span><button type="button" aria-label={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} onClick={() => setDark(!dark)}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button></div></header>
      <div className="dd-content">
        <div className="dd-heading"><h1>{view === 'pages' ? 'Quản lý Page' : 'Quản lý thành viên'}</h1><p>Theo dõi quyền truy cập, thành viên và Moderator phụ trách từng Page.</p></div>
        <div className="dd-metrics">{metrics.map((metric) => <div className="dd-metric" key={metric.label}><span>{metric.icon}{metric.label}</span><strong>{metric.value}</strong></div>)}</div>
        <div className="dd-filters dd-admin-mobile" role="group" aria-label="Khu vực quản lý">
          <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}>Quản lý Page</button>
          <button type="button" aria-pressed={view === 'members'} onClick={() => setView('members')}>Quản lý thành viên</button>
        </div>
        <section className="dd-panel" aria-labelledby="dd-admin-pages">
          <header className="dd-panel-heading"><h2 id="dd-admin-pages">Page được giao</h2><label className="dd-search"><Search size={15} /><input aria-label="Tìm Page" placeholder="Tìm Page…" value={query} onChange={(event) => setQuery(event.target.value)} /></label></header>
          <div className="dd-table-scroll"><table className="dd-pages-table">
            <thead><tr><th scope="col">Page</th><th scope="col">Truy cập</th><th scope="col">Author</th><th scope="col">Moderator chính</th><th scope="col">Chờ tham gia</th></tr></thead>
            <tbody>{filtered.map((page) => <tr key={page.id} className={active?.id === page.id ? 'dd-row-selected' : ''}>
              <th scope="row"><button type="button" className="dd-page-link" aria-pressed={active?.id === page.id} onClick={() => setActiveId(page.id)}><strong>{page.name}</strong><small>{page.platform}</small></button></th>
              <td><span className={`dd-badge ${page.locked ? 'dd-amber' : 'dd-green'}`}>{page.locked ? 'Yêu cầu duyệt' : 'Mở'}</span></td>
              <td>{members(page).length}</td><td>{page.owners[0]}</td><td><span className={`dd-badge ${remaining(page) ? 'dd-amber' : ''}`}>{remaining(page)}</span></td>
            </tr>)}</tbody>
          </table></div>
          {!filtered.length && <p className="dd-empty">Không tìm thấy Page.</p>}
        </section>
        {active && <div className="dd-workbench">
          <section className="dd-panel" aria-label="Chi tiết Page">
            <header className="dd-panel-heading"><div><h2>{active.name}</h2><small>{active.platform}</small></div><span className="dd-badge dd-green">Đang xem</span></header>
            <div className="dd-detail-body">
              <div className="dd-evidence"><h3>Moderator quản lý</h3>{active.owners.map((name, index) => <div className="dd-admin-row" key={name}><strong>{name}</strong><span className={`dd-badge ${index === 0 ? 'dd-green' : ''}`}>{index === 0 ? 'Moderator chính' : 'Moderator'}</span></div>)}</div>
              {view === 'members' ? <div className="dd-evidence"><h3>Thành viên Page</h3>{members(active).map((name) => <div className="dd-admin-row" key={name}>{name}<span className="dd-badge">Author</span></div>)}</div> :
                <div className="dd-evidence"><h3>Quy tắc cộng đồng</h3><p>Giữ trao đổi tôn trọng và tập trung vào nội dung. Tránh xúc phạm cá nhân hoặc quấy rối.</p></div>}
            </div>
          </section>
          <section className="dd-panel" aria-label="Yêu cầu tham gia">
            <header className="dd-panel-heading"><h2>Yêu cầu tham gia</h2><span className="dd-badge dd-amber">{remaining(active)} đang chờ</span></header>
            <div className="dd-detail-body">
              {!active.requests.length && <p className="dd-empty">Page này chưa có yêu cầu tham gia.</p>}
              {active.requests.map((name) => <div className="dd-decision dd-admin-row" key={name}><strong>{name}</strong>{results[name] ? <span className="dd-badge">{results[name] === 'Duyệt' ? 'Đã duyệt' : 'Đã từ chối'}</span> : <div>{(['Duyệt', 'Từ chối'] as const).map((action) => <button type="button" key={action} onClick={() => setResults((current) => ({ ...current, [name]: action }))}>{action}</button>)}</div>}</div>)}
            </div>
          </section>
        </div>}
      </div>
    </main>
  </div>;
}
