import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  BadgeCheck,
  Camera,
  MessageCircle,
  Play,
  Plus,
  Search,
  ShieldCheck,
  UsersRound,
  Video,
  type LucideIcon,
} from 'lucide-react';

type Platform = 'YouTube' | 'Facebook' | 'Instagram' | 'TikTok';
type PlatformFilter = 'Tất cả' | Platform;

type TeamMember = { name: string; initials: string; role?: 'Chính' | 'Hỗ trợ' };
type DemoPage = {
  id: string;
  platform: Platform;
  name: string;
  handle: string;
  sourceLabel: string;
  commentsToday: number;
  awaitingReview: number;
  moderators: TeamMember[];
  authors: TeamMember[];
};

const PLATFORM_ORDER: PlatformFilter[] = ['Tất cả', 'YouTube', 'Facebook', 'Instagram', 'TikTok'];

const PLATFORM_META: Record<Platform, { icon: LucideIcon; description: string; className: string }> = {
  YouTube: { icon: Play, description: 'Kênh video', className: 'youtube' },
  Facebook: { icon: UsersRound, description: 'Trang cộng đồng', className: 'facebook' },
  Instagram: { icon: Camera, description: 'Trang Instagram', className: 'instagram' },
  TikTok: { icon: Video, description: 'Kênh video ngắn', className: 'tiktok' },
};

const INITIAL_PAGES: DemoPage[] = [
  {
    id: 'youtube-gaming', platform: 'YouTube', name: 'SafeSpace Gaming', handle: '@safespacegaming',
    sourceLabel: 'YouTube Extension', commentsToday: 128, awaitingReview: 18,
    moderators: [{ name: 'Linh Nguyễn', initials: 'LN', role: 'Chính' }, { name: 'Alex Trần', initials: 'AT', role: 'Hỗ trợ' }], authors: [],
  },
  {
    id: 'youtube-design', platform: 'YouTube', name: 'SafeSpace Design', handle: '@safespacedesign',
    sourceLabel: 'YouTube Extension', commentsToday: 54, awaitingReview: 7,
    moderators: [{ name: 'Alex Trần', initials: 'AT', role: 'Chính' }, { name: 'Linh Nguyễn', initials: 'LN', role: 'Hỗ trợ' }], authors: [],
  },
  {
    id: 'facebook-community', platform: 'Facebook', name: 'Cộng đồng SafeSpace', handle: 'facebook.com/safespace.community',
    sourceLabel: 'Bài đăng trên Page', commentsToday: 86, awaitingReview: 12,
    moderators: [{ name: 'Linh Nguyễn', initials: 'LN', role: 'Chính' }, { name: 'Trang Lê', initials: 'TL', role: 'Hỗ trợ' }],
    authors: [{ name: 'Mai Anh', initials: 'MA' }, { name: 'Huy Phạm', initials: 'HP' }, { name: 'An Võ', initials: 'AV' }],
  },
  {
    id: 'instagram-design', platform: 'Instagram', name: 'SafeSpace Studio', handle: '@safespace.studio',
    sourceLabel: 'Bài viết và Reels', commentsToday: 42, awaitingReview: 5,
    moderators: [{ name: 'Minh Đỗ', initials: 'MĐ', role: 'Chính' }, { name: 'Linh Nguyễn', initials: 'LN', role: 'Hỗ trợ' }],
    authors: [{ name: 'Mai Anh', initials: 'MA' }, { name: 'Hoa Nguyễn', initials: 'HN' }, { name: 'Duy Trần', initials: 'DT' }],
  },
  {
    id: 'tiktok-clips', platform: 'TikTok', name: 'SafeSpace Clips', handle: '@safespace.clips',
    sourceLabel: 'Video TikTok', commentsToday: 73, awaitingReview: 9,
    moderators: [{ name: 'Alex Trần', initials: 'AT', role: 'Chính' }, { name: 'Minh Đỗ', initials: 'MĐ', role: 'Hỗ trợ' }],
    authors: [{ name: 'Huy Phạm', initials: 'HP' }, { name: 'Hoa Nguyễn', initials: 'HN' }],
  },
];

function makeHandle(value: string) {
  return `@${value.toLocaleLowerCase('vi-VN').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '').slice(0, 22) || 'page'}`;
}

export function PageDirectoryDemo() {
  const [pages, setPages] = useState(INITIAL_PAGES);
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('Tất cả');
  const [search, setSearch] = useState('');
  const [selectedPageId, setSelectedPageId] = useState(() => {
    const requestedPageId = new URLSearchParams(window.location.search).get('page');
    return INITIAL_PAGES.some((page) => page.id === requestedPageId) ? requestedPageId! : INITIAL_PAGES[0].id;
  });
  const [creating, setCreating] = useState(false);
  const [newPlatform, setNewPlatform] = useState<Platform>('Facebook');
  const [newName, setNewName] = useState('');
  const [notice, setNotice] = useState('');

  const filteredPages = useMemo(() => pages.filter((page) => {
    const matchesPlatform = platformFilter === 'Tất cả' || page.platform === platformFilter;
    const searchText = `${page.name} ${page.handle} ${page.platform}`.toLocaleLowerCase('vi-VN');
    return matchesPlatform && searchText.includes(search.trim().toLocaleLowerCase('vi-VN'));
  }), [pages, platformFilter, search]);
  const selectedPage = filteredPages.find((page) => page.id === selectedPageId) ?? filteredPages[0] ?? null;
  const moderatorCount = new Set(pages.flatMap((page) => page.moderators.map((member) => member.name))).size;
  const authorCount = new Set(pages.flatMap((page) => page.authors.map((member) => member.name))).size;
  const totalWaiting = pages.reduce((sum, page) => sum + page.awaitingReview, 0);

  function choosePlatform(value: PlatformFilter) {
    setPlatformFilter(value);
    const first = pages.find((page) => value === 'Tất cả' || page.platform === value);
    if (first) setSelectedPageId(first.id);
  }

  function createPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    const page: DemoPage = {
      id: `demo-${Date.now()}`,
      platform: newPlatform,
      name: cleanName,
      handle: makeHandle(cleanName),
      sourceLabel: newPlatform === 'YouTube' ? 'YouTube Extension' : 'Bình luận trên Page',
      commentsToday: 0,
      awaitingReview: 0,
      moderators: [{ name: 'Linh Nguyễn', initials: 'LN', role: 'Chính' }],
      authors: newPlatform === 'YouTube' ? [] : [{ name: 'Mai Anh', initials: 'MA' }],
    };
    setPages((current) => [page, ...current]);
    setPlatformFilter('Tất cả');
    setSelectedPageId(page.id);
    setCreating(false);
    setNewName('');
    setNotice(`Đã thêm “${cleanName}” vào danh sách demo. Dữ liệu chỉ nằm trong phiên UI này.`);
  }

  return (
    <section className="page-directory" aria-labelledby="page-directory-title">
      <div className="page-heading page-directory-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> QUẢN LÝ CỘNG ĐỒNG</div>
          <h1 id="page-directory-title">Kênh &amp; Page</h1>
          <p>Một moderator có thể quản lý nhiều Page; mỗi Page có người phụ trách và người hỗ trợ.</p>
        </div>
        <button type="button" className="button-primary page-create-button" onClick={() => { setCreating((value) => !value); setNotice(''); }} aria-expanded={creating}>
          <Plus size={16} /> {creating ? 'Đóng form' : 'Tạo Page demo'}
        </button>
      </div>

      <div className="page-directory-disclosure" role="note">
        <ShieldCheck size={17} aria-hidden="true" />
        <div><strong>Chế độ demo · dữ liệu mẫu</strong><span>Các Page dưới đây chưa kết nối tài khoản YouTube, Facebook, Instagram hoặc TikTok. Thêm Page chỉ lưu tạm trên giao diện.</span></div>
      </div>

      {notice && <div className="page-directory-toast" role="status">{notice}</div>}

      {creating && <form className="page-create-form" onSubmit={createPage}>
        <div className="page-create-form-heading"><div><strong>Tạo Page mẫu</strong><span>Thử thêm một không gian cộng đồng vào danh sách.</span></div><button type="button" className="icon-button" aria-label="Đóng form tạo Page" onClick={() => setCreating(false)}>×</button></div>
        <label htmlFor="demo-page-platform">Nền tảng<select id="demo-page-platform" value={newPlatform} onChange={(event) => setNewPlatform(event.target.value as Platform)}>{PLATFORM_ORDER.slice(1).map((platform) => <option key={platform}>{platform}</option>)}</select></label>
        <label htmlFor="demo-page-name">Tên Page<input id="demo-page-name" value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={80} placeholder={newPlatform === 'YouTube' ? 'Ví dụ: SafeSpace Gaming' : 'Ví dụ: Cộng đồng SafeSpace'} required /></label>
        <button type="submit" className="button-primary" disabled={!newName.trim()}><Plus size={15} /> Thêm vào demo</button>
      </form>}

      <div className="page-directory-stats" aria-label="Tổng quan dữ liệu mẫu">
        <div><span><UsersRound size={16} /></span><strong>{pages.length}</strong><small>Page mẫu</small></div>
        <div><span className="stat-mod"><BadgeCheck size={16} /></span><strong>{moderatorCount}</strong><small>Moderator được chia sẻ</small></div>
        <div><span className="stat-author"><UsersRound size={16} /></span><strong>{authorCount}</strong><small>Author ở nhiều Page</small></div>
        <div><span className="stat-queue"><MessageCircle size={16} /></span><strong>{totalWaiting}</strong><small>Comment chờ · số liệu mẫu</small></div>
      </div>

      <div className="page-directory-toolbar">
        <div className="page-platform-filters" role="group" aria-label="Lọc theo nền tảng">
          {PLATFORM_ORDER.map((platform) => {
            const count = platform === 'Tất cả' ? pages.length : pages.filter((page) => page.platform === platform).length;
            return <button type="button" key={platform} aria-pressed={platformFilter === platform} className={platformFilter === platform ? 'selected' : ''} onClick={() => choosePlatform(platform)}>{platform}<span>{count}</span></button>;
          })}
        </div>
        <label className="page-directory-search"><Search size={15} /><span className="sr-only">Tìm Page</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên Page hoặc tài khoản…" /></label>
      </div>

      <div className="page-directory-layout">
        <div className="page-directory-list" role="listbox" aria-label="Danh sách Page">
          {filteredPages.map((page) => {
            const meta = PLATFORM_META[page.platform];
            const Icon = meta.icon;
            return <button type="button" key={page.id} role="option" aria-selected={selectedPage?.id === page.id} className={`page-directory-card ${selectedPage?.id === page.id ? 'selected' : ''}`} onClick={() => setSelectedPageId(page.id)}>
              <span className={`page-platform-icon ${meta.className}`}><Icon size={19} aria-hidden="true" /></span>
              <span className="page-card-main"><span className="page-card-top"><strong>{page.name}</strong><span className={`platform-badge ${meta.className}`}>{page.platform}</span></span><span className="page-card-handle">{page.handle}</span><span className="page-card-meta"><span><MessageCircle size={13} /> {page.awaitingReview} chờ duyệt</span><span><UsersRound size={13} /> {page.moderators.length} moderator</span></span></span>
              <ArrowUpRight size={15} className="page-card-arrow" aria-hidden="true" />
            </button>;
          })}
          {filteredPages.length === 0 && <div className="page-directory-empty"><Search size={20} /><strong>Không tìm thấy Page</strong><span>Thử từ khóa khác hoặc chọn nền tảng khác.</span></div>}
        </div>

        {selectedPage ? <PageDetails page={selectedPage} /> : <div className="page-directory-detail page-directory-empty-detail"><UsersRound size={20} /><strong>Chọn Page để xem chi tiết</strong></div>}
      </div>
    </section>
  );
}

function PageDetails({ page }: { page: DemoPage }) {
  const meta = PLATFORM_META[page.platform];
  const Icon = meta.icon;
  const isYouTube = page.platform === 'YouTube';
  return (
    <aside className="page-directory-detail" aria-label={`Chi tiết ${page.name}`}>
      <div className="page-detail-top"><span className={`page-platform-icon large ${meta.className}`}><Icon size={21} aria-hidden="true" /></span><span className={`platform-badge ${meta.className}`}>{page.platform}</span><span className="page-demo-state"><i /> Đang hoạt động · demo</span></div>
      <h2>{page.name}</h2><p className="page-detail-handle">{page.handle}</p>
      <div className="page-detail-source"><span>Nguồn bình luận</span><strong>{page.sourceLabel}</strong></div>
      <div className="page-detail-metrics"><div><strong>{page.commentsToday}</strong><span>Comment hôm nay</span></div><div><strong>{page.awaitingReview}</strong><span>Đang chờ duyệt</span></div></div>

      <section className="page-team-section"><div className="page-detail-section-heading"><h3>Moderator phụ trách</h3><span>{page.moderators.length}</span></div><div className="page-team-list">{page.moderators.map((member) => <div className="page-team-member" key={member.name}><span className="page-member-avatar moderator">{member.initials}</span><span><strong>{member.name}</strong><small>{member.role === 'Chính' ? 'Moderator chính' : 'Moderator hỗ trợ'}</small></span>{member.role === 'Chính' && <span className="primary-role">Chính</span>}</div>)}</div><p className="page-team-note">Moderator có thể được phân công ở nhiều Page để chia sẻ tải và hỗ trợ nhau.</p></section>

      <section className="page-team-section"><div className="page-detail-section-heading"><h3>{isYouTube ? 'Nguồn tác giả bình luận' : 'Author tham gia Page'}</h3><span>{isYouTube ? 'YouTube' : page.authors.length}</span></div>{isYouTube ? <div className="page-author-empty"><MessageCircle size={15} /><span>Comment YouTube được lấy từ kênh qua Extension; không cần Author tham gia Page.</span></div> : <div className="page-author-chips">{page.authors.map((member) => <span className="page-author-chip" key={member.name}><span className="page-member-avatar author">{member.initials}</span>{member.name}</span>)}</div>}<p className="page-team-note">Author có thể tham gia nhiều Page và chọn nơi gửi bình luận.</p></section>

      <div className="page-flow-note"><span><ShieldCheck size={15} aria-hidden="true" /></span><div><strong>Luồng xử lý</strong><p>{isYouTube ? 'Extension thu comment → model → LLM nếu bị gắn cờ → moderator YouTube xem xét.' : 'Author chọn Page → gửi comment → model → LLM nếu bị gắn cờ → moderator của Page xem xét.'}</p></div></div>
      <p className="page-detail-footnote">Đây là bản minh họa. Chưa có phân quyền, tích hợp nền tảng hoặc lưu dữ liệu thật.</p>
    </aside>
  );
}
