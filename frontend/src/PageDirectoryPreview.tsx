import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { PageDirectoryDemo } from './PageDirectoryDemo';

export function PageDirectoryPreview() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.localStorage.getItem('safespace-theme') === 'light' ? 'light' : 'dark');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('safespace-theme', theme);
  }, [theme]);

  return <div className="app-shell page-preview-shell">
    <main className="main-area">
      <header className="topbar page-preview-topbar">
        <div className="breadcrumbs"><span>SafeSpace Studio</span><span className="crumb-slash">/</span><strong>Bản xem trước · Kênh &amp; Page</strong></div>
        <button type="button" className="theme-toggle" aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'} aria-pressed={theme === 'light'} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          <span>{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
        </button>
      </header>
      <div className="page-content"><PageDirectoryDemo /></div>
    </main>
  </div>;
}
