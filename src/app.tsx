
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Bookmark, BookOpen, ChevronRight, Folder, Hash, Inbox, LayoutGrid, LogOut, Menu, Search, Settings, X } from "lucide-react";
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Button } from "./components/ui/button";
import { configurationMessage, supabase } from "./lib/client";
import { useSettings } from "./lib/library";
import { Home, Library } from "./pages/library";
import { ArticleDetail } from "./pages/detail";
import { CapturePage } from "./pages/capture";
import { Categories, SettingsPage, Tags } from "./pages/manage";

const nav = [
  { label: "Tổng quan", icon: LayoutGrid, path: "/" }, { label: "Hộp đến", icon: Inbox, path: "/inbox" },
  { label: "Tất cả bài viết", icon: BookOpen, path: "/library" }, { label: "Danh mục", icon: Folder, path: "/categories" },
  { label: "Hashtag", icon: Hash, path: "/tags" }, { label: "Đọc sau", icon: Bookmark, path: "/read-later" },
  { label: "Lưu trữ", icon: Archive, path: "/archive" }, { label: "Cài đặt", icon: Settings, path: "/settings" },
];

function Brand() {
  return <Link to="/" className="brand"><img src="/icons/mark.svg" width="40" height="40" alt="" /><span>Knowledge <b>Hub</b></span></Link>;
}

function SignIn() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const values = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const result = await supabase.auth.signInWithPassword({ email: String(values.get("email")).trim(), password: String(values.get("password")) });
      if (result.error) setError(result.error.status === 429 ? "Quá nhiều lần thử. Vui lòng đợi rồi thử lại." : "Đăng nhập thất bại. Kiểm tra email, mật khẩu và kết nối Supabase.");
    } catch { setError("Không kết nối được với dịch vụ đăng nhập."); }
    finally { setPending(false); }
  }
  return <main className="signin">
    <section className="signin-card">
      <Brand />
      <h1>Thư viện của bạn</h1>
      <p>Đăng nhập để lưu, đọc và tìm lại kiến thức đã lưu.</p>
      {!supabase && <p className="feedback error" role="alert">{configurationMessage}</p>}
      <form onSubmit={signIn}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" required /></label>
        <Button type="submit" size="lg" disabled={pending || !supabase}>{pending ? "Đang đăng nhập…" : "Đăng nhập"}</Button>
        {error && <p role="alert" className="feedback error">{error}</p>}
      </form>
    </section>
  </main>;
}

function Layout({ session }: { session: Session }) {
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState("");
  const loc = useLocation();
  const navigate = useNavigate();
  const settings = useSettings();
  const active = nav.find(({ path }) => path === loc.pathname);
  const email = session.user.email ?? "";
  useEffect(() => { setMenu(false); }, [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);
  function searchLibrary(event: FormEvent) {
    event.preventDefault();
    if (search.trim()) navigate("/library?q=" + encodeURIComponent(search.trim()));
  }
  return <div className="workspace">
    <a className="skip-link" href="#main-content">Đến nội dung</a>
    {menu && <button className="drawer-backdrop" aria-label="Đóng điều hướng" onClick={() => setMenu(false)} />}
    <aside className={"sidebar" + (menu ? " open" : "")}>
      <div className="sidebar-heading"><Brand /><Button className="mobile-only" size="icon" variant="ghost" aria-label="Đóng menu" onClick={() => setMenu(false)}><X /></Button></div>
      <nav aria-label="Điều hướng chính">
        {nav.map(({ label, icon: Icon, path }, index) => <NavLink key={path} to={path} end={path === "/"} className={index === nav.length - 1 ? "nav-item nav-separator" : "nav-item"}><Icon size={19} /><span>{label}</span></NavLink>)}
      </nav>
      <div className="profile"><div className="avatar">{email.charAt(0).toUpperCase()}</div><div className="profile-text"><strong>Tài khoản cá nhân</strong><span title={email}>{email}</span></div><Button variant="ghost" size="icon" title="Đăng xuất" aria-label="Đăng xuất" onClick={() => { void supabase?.auth.signOut({ scope: "local" }); }}><LogOut /></Button></div>
    </aside>
    <div className="main-frame">
      <header className="topbar">
        <div className="breadcrumbs"><Button className="mobile-only" size="icon" variant="ghost" aria-label="Mở menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu /></Button>
          <span className="crumb-root">Không gian cá nhân</span><ChevronRight className="crumb-divider" size={14} /><strong>{active?.label ?? (loc.pathname === "/capture" ? "Lưu đoạn đã chọn" : "Chi tiết bài viết")}</strong></div>
        <form className="top-search" onSubmit={searchLibrary}>
          <Search size={17} /><input aria-label="Tìm trong thư viện" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={150} placeholder="Tìm trong thư viện…" />
        </form>
      </header>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {settings.isError ? <div className="panel error-screen" role="alert"><h1>Không thể mở thư viện</h1><p>{settings.error.message}</p><Button onClick={() => { void settings.refetch(); }}>Thử lại</Button></div>
          : settings.isPending ? <p className="loading" role="status">Đang mở thư viện…</p> : <Outlet />}
      </main>
    </div>
  </div>;
}

export function App() {
  const query = useQueryClient();
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);
  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "SIGNED_OUT") query.clear();
      setSession(next);
    });
    return () => subscription.unsubscribe();
  }, [query]);
  if (session === undefined) return <p className="initial" role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!session) return <SignIn />;
  return <Routes>
    <Route element={<Layout session={session} />}>
      <Route index element={<Home />} />
      <Route path="library" element={<Library key="all" />} />
      <Route path="inbox" element={<Library key="inbox" mode="unread" />} />
      <Route path="read-later" element={<Library key="later" mode="read_later" />} />
      <Route path="archive" element={<Library key="archive" mode="archived" />} />
      <Route path="articles/:id" element={<ArticleDetail />} />
      <Route path="capture" element={<CapturePage />} />
      <Route path="categories" element={<Categories />} />
      <Route path="tags" element={<Tags />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate replace to="/" />} />
    </Route>
  </Routes>;
}
