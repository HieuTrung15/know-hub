
import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Database, Download, Folder, Hash, Plus, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { bulkResultSchema, categoriesSchema, settingsPatchSchema, sorts } from "../../shared/contracts";
import type { Category } from "../../shared/contracts";
import { Button } from "@/components/ui/button";
import { AISettings } from "@/components/ai-settings";
import { api, withJson } from "@/lib/client";
import { CaptureBookmark } from "./capture";
import { sortNames, useCategories, useSettings, useTags } from "@/lib/library";

function CategoryRow({ item, categories, refresh }: { item: Category; categories: Category[]; refresh: () => void }) {
  const [mode, setMode] = useState<"rename" | "merge" | null>(null);
  const [name, setName] = useState(item.name);
  const [target, setTarget] = useState("");
  const write = useMutation({
    mutationFn: (action: "rename" | "merge" | "delete") => action === "delete"
      ? api("/categories/" + item.id, z.unknown(), { method: "DELETE" })
      : api("/categories/" + item.id, z.unknown(), withJson("PATCH", action === "merge" ? { target_id: target } : { name })),
    onSuccess: () => { setMode(null); refresh(); },
  });
  return <li className="management-row">
    <div className="management-row-main"><Link to={"/library?category=" + item.id}><Folder size={18} />{item.name}</Link>
      <div className="actions"><Button variant="ghost" size="sm" onClick={() => { setName(item.name); setMode("rename"); }}>Đổi tên</Button>
        <Button variant="ghost" size="sm" disabled={categories.length < 2} onClick={() => { setTarget(""); setMode("merge"); }}>Hợp nhất</Button>
        <Button variant="ghost" size="sm" className="danger-text" disabled={write.isPending} onClick={() => { if (window.confirm("Xóa danh mục này nếu không còn bài viết?")) write.mutate("delete"); }}>Xóa</Button></div>
    </div>
    {mode && <form className="compact-form" onSubmit={(e) => { e.preventDefault(); write.mutate(mode); }}>
      {mode === "rename" ? <label>Tên mới<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        : <label>Chuyển bài viết vào<select required value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Chọn danh mục đích</option>{categories.filter((category) => category.id !== item.id).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>}
      <Button disabled={write.isPending} type="submit">{mode === "rename" ? "Lưu tên" : "Hợp nhất danh mục"}</Button><Button variant="outline" type="button" onClick={() => setMode(null)}>Hủy</Button>
    </form>}
    {write.error && <p className="feedback error" role="alert">{write.error.message}</p>}
  </li>;
}

export function Categories() {
  const categories = useCategories();
  const cache = useQueryClient();
  const [name, setName] = useState("");
  function refresh() {
    void cache.invalidateQueries({ queryKey: ["categories"] });
    void cache.invalidateQueries({ queryKey: ["articles"] });
    void cache.invalidateQueries({ queryKey: ["article"] });
  }
  const add = useMutation({ mutationFn: () => api("/categories", categoriesSchema, withJson("POST", { name })), onSuccess: () => { setName(""); refresh(); } });
  return <>
    <div className="page-heading"><h1>Danh mục</h1><p>Nhóm bài viết theo những chủ đề bạn quan tâm.</p></div>
    <section className="panel management">
      <form className="compact-form" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <label>Tên danh mục mới<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="Ví dụ: Thiết kế" /></label>
        <Button type="submit" disabled={add.isPending}><Plus />Thêm danh mục</Button>
      </form>
      {add.error && <p className="feedback error" role="alert">{add.error.message}</p>}
      {categories.isPending ? <p className="loading" role="status">Đang tải danh mục…</p> : categories.error ? <p className="feedback error" role="alert">{categories.error.message}</p>
        : categories.data.length ? <ul className="management-list">{categories.data.map((item) => <CategoryRow key={item.id} item={item} categories={categories.data} refresh={refresh} />)}</ul>
          : <p className="loading">Chưa có danh mục.</p>}
    </section>
  </>;
}

export function Tags() {
  const tags = useTags();
  return <>
    <div className="page-heading"><h1>Hashtag</h1><p>Duyệt các hashtag được gắn cho bài viết của bạn.</p></div>
    <section className="panel management">
      {tags.isPending ? <p className="loading" role="status">Đang tải hashtag…</p> : tags.error ? <p className="feedback error" role="alert">{tags.error.message}</p>
        : tags.data.length ? <div className="topic-grid">{tags.data.map((tag) => <Link to={"/library?tag=" + tag.id} key={tag.id}><Hash size={17} />{tag.name}<ArrowUpRight size={14} /></Link>)}</div>
          : <p>Chưa có hashtag. Bạn có thể thêm hashtag khi chỉnh sửa bài viết.</p>}
    </section>
  </>;
}

function importLinks(text: string) {
  const trimmed = text.trim();
  let urls: string[];
  if (/^[{[]/.test(trimmed)) {
    const data: unknown = JSON.parse(trimmed);
    const entries = Array.isArray(data) ? data : (data as { articles?: unknown[] })?.articles;
    if (!Array.isArray(entries)) throw new Error("JSON phải chứa danh sách URL hoặc bản xuất Knowledge Hub.");
    urls = entries.flatMap((entry) => typeof entry === "string" ? [entry] : typeof entry?.original_url === "string" ? [entry.original_url] : []);
  } else if (/^\s*</.test(trimmed)) {
    const template = document.createElement("template");
    template.innerHTML = trimmed;
    urls = [...template.content.querySelectorAll("a[href]")].map((anchor) => anchor.getAttribute("href") ?? "");
  } else {
    urls = trimmed.match(/(?:https?:\/\/)[^\s<>"']+/gi) ?? [];
  }
  return [...new Set(urls.map((link) => link.trim()).filter(Boolean))];
}

export function SettingsPage() {
  const settings = useSettings(15000);
  const cache = useQueryClient();
  const [raw, setRaw] = useState("");
  const [fileError, setFileError] = useState("");
  const preference = useMutation({
    mutationFn: (default_sort: typeof sorts[number]) => api("/settings", settingsPatchSchema, withJson("PATCH", { default_sort })),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ["settings"] }); },
  });
  const backup = useMutation({ mutationFn: async (archive: boolean) => {
    const data = await api(archive ? "/export?format=archive" : "/export", z.unknown());
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url;
    link.download = archive ? "knowledge-hub-library.v2.json" : "knowledge-hub.json"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } });
  const upload = useMutation({
    mutationFn: (urls: string[]) => api("/articles/bulk", bulkResultSchema, withJson("POST", { urls })),
    onSuccess: (result, inputs) => {
      const remaining = importLinks(raw).slice(inputs.length);
      setRaw([...result.invalid.map((item) => item.url), ...remaining].join("\n"));
      void cache.invalidateQueries({ queryKey: ["articles"] });
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFileError("");
    try {
      const links = importLinks(raw);
      if (links.length === 0) throw new Error("Không tìm thấy URL trong nội dung đã nhập.");
      upload.mutate(links.slice(0, 50));
    } catch (error) {
      setFileError(error instanceof Error && !(error instanceof SyntaxError) ? error.message : "Tệp JSON không hợp lệ.");
    }
  }
  if (!settings.data) return null;
  const { email, default_sort } = settings.data;
  return <>
    <div className="page-heading"><h1>Cài đặt</h1><p>Tùy chỉnh thư viện và quản lý dữ liệu cá nhân.</p></div>
    <div className="settings-grid">
      <CaptureBookmark />
      <section className="panel management"><h2><Database size={19} />Thư viện</h2><p>{email}</p>
        <label>Sắp xếp mặc định<select defaultValue={default_sort} onChange={(e) => preference.mutate(e.target.value as typeof sorts[number])} disabled={preference.isPending}>{sorts.map((value) => <option key={value} value={value}>{sortNames[value]}</option>)}</select></label>
        {preference.error && <p className="feedback error" role="alert">{preference.error.message}</p>}
      </section>
      <AISettings data={settings.data} />
      <section className="panel management"><h2><Upload size={19} />Nhập link</h2>
        <p>Dán link, hoặc chọn một tệp TXT, bookmark HTML hay JSON. Mỗi lượt nhập tối đa 50 link.</p>
        <form className="edit-form source-form" onSubmit={submit}>
          <label>Tệp nguồn<input type="file" accept=".txt,.html,.htm,.json" onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setFileError("");
            if (file.size > 5_000_000) { setFileError("Tệp phải nhỏ hơn 5 MB."); return; }
            try { setRaw(await file.text()); } catch { setFileError("Không đọc được tệp."); }
          }} /></label>
          <label>Nội dung cần nhập<textarea value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="https://…" rows={5} required /></label>
          <Button type="submit" disabled={upload.isPending}>Nhập link</Button>
        </form>
        {upload.data && <p className="feedback" role="status">{upload.data.message}</p>}
        {!!upload.data?.invalid.length && <ul className="feedback error">{upload.data.invalid.map((item, index) => <li key={index}>{item.url} — {item.message}</li>)}</ul>}
        {(fileError || upload.error) && <p className="feedback error" role="alert">{fileError || upload.error?.message}</p>}
      </section>
      <section className="panel management"><h2><Download size={19} />Xuất thư viện</h2><p>Tải JSON gồm bài viết, ghi chú, tóm tắt, nội dung đã lưu, danh mục và hashtag.</p>
        <div className="actions mt-3">
          <Button variant="outline" disabled={backup.isPending} onClick={() => backup.mutate(false)}><Download />Tải JSON</Button>
          <Button variant="outline" disabled={backup.isPending} onClick={() => backup.mutate(true)}><Download />Tải sao lưu đầy đủ</Button>
        </div>
        {backup.error && <p className="feedback error" role="alert">{backup.error.message}</p>}
      </section>
    </div>
  </>;
}
