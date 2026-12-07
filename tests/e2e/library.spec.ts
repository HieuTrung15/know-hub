
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { text } from "../fixtures";
import { aiFailure, captionedVideo, hydratedPost, previewOnly, privatePost, publicArticle, retryUrl, sharedPost, skimmingArticle, uncaptionedVideo } from "../extraction-fixtures";

const localUrl = process.env.SUPABASE_URL ?? "";
const db = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(localUrl)
  ? createClient(localUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

test.afterAll(async () => {
  const url = process.env.SUPABASE_URL!;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) return;
  const client = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.admin.listUsers({ perPage: 100 });
  const user = data?.users.find((candidate) => candidate.email === process.env.HUB_E2E_EMAIL);
  if (!error && user) await client.auth.admin.deleteUser(user.id);
});

test("keeps a cited Skimming summary in Free Only Mode when regular extraction has no text", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Email").fill(process.env.HUB_E2E_EMAIL!);
  await page.getByLabel("Mật khẩu").fill(process.env.HUB_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  const toggle = page.getByRole("checkbox", { name: "Chỉ dùng hạn mức miễn phí" });
  const settings = page.waitForResponse((res) => res.request().method() === "PATCH" && new URL(res.url()).pathname === "/api/settings");
  await toggle.click();
  expect((await settings).status()).toBe(200);
  await expect(toggle).toBeChecked();
  const confirmation = page.waitForEvent("dialog").then((dialog) => dialog.accept());
  await page.getByRole("button", { name: "Kiểm tra Skimming AI" }).click();
  await confirmation;
  await expect(page.getByText("Skimming AI đã đọc và tóm tắt nguồn thử.")).toBeVisible();

  await page.goto("/");
  const response = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/articles");
  await page.getByLabel("Link cần lưu").fill(skimmingArticle);
  await page.getByRole("button", { name: "Lưu link" }).click();
  const { id } = await (await response).json() as { id: string };
  await page.goto("/articles/" + id);
  await expect(page.getByText("AI đã xử lý", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Tóm tắt của nhà cung cấp · chưa xác minh toàn văn")).toBeVisible();
  await expect(page.getByRole("link", { name: "Nguồn 1" })).toHaveAttribute("href", skimmingArticle);
  expect((await db!.from("article_summaries").select("provider,source_quality").eq("article_id", id).single()).data)
    .toMatchObject({ provider: "skimming", source_quality: "provider_summary" });

  await page.goto("/settings");
  const restored = page.waitForResponse((res) => res.request().method() === "PATCH" && new URL(res.url()).pathname === "/api/settings");
  await toggle.click();
  expect((await restored).status()).toBe(200);
  await expect(toggle).not.toBeChecked();
});

test("auth, responsive navigation, library, saved link and background reprocess", async ({ page }, info) => {
  await page.goto("/");
  await page.getByLabel("Email").fill(process.env.HUB_E2E_EMAIL!);
  await page.getByLabel("Mật khẩu").fill(process.env.HUB_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByRole("heading", { name: "Lưu link mới" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("dashboard-desktop.png"), fullPage: true });

  await page.getByLabel("Link cần lưu").fill("https://example.org/browser-check?id=42&utm_medium=demo");
  await page.getByRole("button", { name: "Lưu link" }).click();
  await expect(page.getByText("Đã lưu vào thư viện. AI đang xử lý nội dung.")).toBeVisible();
  const recent = page.getByRole("heading", { name: "Lưu gần đây" }).locator("..").locator("..");
  await expect(recent.getByRole("link", { name: "Bài đọc thử" })).toBeVisible({ timeout: 15000 });
  await recent.getByRole("link", { name: "Bài đọc thử" }).click();
  await expect(page).toHaveURL(/\/articles\//);
  await expect(page.getByRole("link", { name: "Mở nguồn gốc" })).toHaveAttribute("href", /\/browser-check/);
  await page.getByRole("button", { name: "Sửa bài" }).click();
  await page.getByLabel("Ghi chú cá nhân", { exact: true }).fill("Ôn lại kiến thức đã đọc.");
  await page.getByLabel("Trạng thái đọc", { exact: true }).selectOption("read_later");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("paragraph").filter({ hasText: "Ôn lại kiến thức đã đọc." })).toBeVisible();

  await page.getByLabel("Loại nội dung").selectOption("transcript");
  await page.getByLabel("Nội dung bổ sung").fill(text);
  await page.getByRole("button", { name: "Lưu nội dung và xử lý" }).click();
  await expect(page.getByText("Nhóm phát triển viết ghi chú rõ ràng", { exact: false })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Bản chép lời", { exact: true }).last()).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  expect((await db!.from("articles").select("extraction_status,ai_status,user_notes").eq("id", id).single()).data)
    .toMatchObject({ extraction_status: "metadata_only", ai_status: "completed", user_notes: "Ôn lại kiến thức đã đọc." });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Mở menu" }).click();
  await page.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link", { name: "Đọc sau", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Đọc sau" })).toBeVisible();
  await page.getByLabel("Từ khóa").fill("on lai kien thuc");
  await page.getByRole("button", { name: "Tìm kiếm", exact: true }).click();
  await expect(page.getByRole("link", { name: "Bài đọc thử" })).toBeVisible();
  await page.getByLabel("Nền tảng").selectOption("youtube");
  await expect(page.getByText("Không tìm thấy bài viết")).toBeVisible();
  await page.getByLabel("Nền tảng").selectOption("web");
  await expect(page.getByRole("link", { name: "Bài đọc thử" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("library-mobile.png"), fullPage: true });

  await page.goto("/share?text=" + encodeURIComponent("Xem https://example.org/browser-check?id=42"));
  await expect(page.getByText("Link này đã có trong thư viện.")).toBeVisible();
  await expect(page).toHaveURL(/\/articles\//);
});

test("extraction results and AI failures agree between Supabase and article detail", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await page.getByLabel("Email").fill(process.env.HUB_E2E_EMAIL!);
  await page.getByLabel("Mật khẩu").fill(process.env.HUB_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByRole("heading", { name: "Lưu link mới" })).toBeVisible();

  const fixtures = [
    [publicArticle, "success_full", "completed", "Đã trích xuất", "full_article"],
    [sharedPost, "success_partial", "completed", "Trích xuất một phần", "verified_post"],
    [hydratedPost, "success_partial", "completed", "Trích xuất một phần", "verified_post"],
    [previewOnly, "metadata_only", "needs_input", "Chỉ có metadata", null],
    [privatePost, "blocked", "needs_input", "Hạn chế truy cập", null],
    [captionedVideo, "success_partial", "completed", "Trích xuất một phần", "transcript"],
    [uncaptionedVideo, "metadata_only", "needs_input", "Chỉ có metadata", null],
    [retryUrl, "metadata_only", "needs_input", "Chỉ có metadata", null],
    [aiFailure, "success_full", "failed", "Đã trích xuất", null],
  ] as const;

  const response = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/articles/bulk");
  await page.getByLabel("Link cần lưu").fill(fixtures.map(([link]) => link).join("\n"));
  await page.getByRole("button", { name: "Lưu link" }).click();
  const saved = await (await response).json() as { items: { url: string; id: string }[] };
  expect(saved.items).toHaveLength(fixtures.length);
  const idFor = (url: string) => saved.items.find((item) => item.url === url)!.id;

  for (const [link, extraction, ai, label, quality] of fixtures) {
    const id = idFor(link);
    await test.step(link, async () => {
      await page.goto("/articles/" + id);
      await expect(page.getByText(label, { exact: true })).toBeVisible({ timeout: 20000 });
      const aiLabel = ai === "completed" ? "AI đã xử lý" : ai === "failed" ? "Lỗi xử lý" : "Cần nội dung";
      await expect(page.getByText(aiLabel, { exact: true })).toBeVisible({ timeout: 20000 });
      const article = await db!.from("articles").select("extraction_status,ai_status,category_id").eq("id", id).single();
      expect(article.data).toMatchObject({ extraction_status: extraction, ai_status: ai });
      const summary = await db!.from("article_summaries").select("source_quality,key_points").eq("article_id", id).maybeSingle();
      expect(summary.error).toBeNull();
      if (quality) {
        expect(summary.data?.source_quality).toBe(quality);
        expect(summary.data?.key_points.length).toBeGreaterThanOrEqual(3);
        expect(article.data?.category_id).toBeTruthy();
        expect(await db!.from("article_tags").select("tag_id").eq("article_id", id).then(({ data }) => data?.length)).toBe(3);
        await expect(page.getByRole("heading", { name: "Ý chính" })).toBeVisible();
        await expect(page.getByRole("link", { name: "#Ghichú", exact: false })).toBeVisible();
      } else {
        expect(summary.data).toBeNull();
        await expect(page.getByText("Chưa có bản tóm tắt cho bài này.")).toBeVisible();
      }
    });
  }

  await expect(page.getByText("Khóa API AI không hợp lệ hoặc thiếu quyền.")).toBeVisible();
  const failedId = idFor(aiFailure);
  const failedJob = await db!.from("processing_jobs").select("error_stage").eq("article_id", failedId).single();
  expect(failedJob.data?.error_stage).toBe("ai");
  await page.getByRole("button", { name: "Tạo tóm tắt", exact: true }).click();
  await expect(page.getByText("AI đã xử lý", { exact: true })).toBeVisible({ timeout: 12000 });
  expect((await db!.from("articles").select("extraction_status,ai_status").eq("id", failedId).single()).data)
    .toMatchObject({ extraction_status: "success_full", ai_status: "completed" });

  const retryId = idFor(retryUrl);
  await page.goto("/articles/" + retryId);
  await page.getByRole("button", { name: "Sửa bài" }).click();
  await page.getByLabel("Ghi chú cá nhân", { exact: true }).fill("Ghi chú cần giữ.");
  await page.getByLabel("Tóm tắt", { exact: true }).fill("Bản tóm tắt đã chỉnh sửa.");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByText("Đã lưu thay đổi.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Thử trích xuất lại", exact: true }).click();
  await expect(page.getByText("AI đã xử lý", { exact: true })).toBeVisible({ timeout: 12000 });
  await expect(page.getByRole("paragraph").filter({ hasText: "Bản tóm tắt đã chỉnh sửa." })).toBeVisible();
  expect((await db!.from("articles").select("extraction_status,ai_status,user_notes").eq("id", retryId).single()).data)
    .toMatchObject({ extraction_status: "success_full", ai_status: "completed", user_notes: "Ghi chú cần giữ." });
  expect((await db!.from("article_summaries").select("short_summary,is_user_edited").eq("article_id", retryId).single()).data)
    .toMatchObject({ short_summary: "Bản tóm tắt đã chỉnh sửa.", is_user_edited: true });

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Nhà cung cấp và tự động hóa" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Skimming AI dự phòng" })).toBeChecked();
  const bookmark = await page.getByRole("link", { name: "Lưu vào Knowledge Hub" }).getAttribute("href");
  expect(bookmark).toMatch(/^javascript:/);
  const source = await page.context().newPage();
  await source.route(previewOnly + "*", (route) => route.fulfill({
    contentType: "text/html", body: '<title>Đoạn đã chọn trên Facebook</title><p id="source"></p>',
  }));
  await source.goto(previewOnly + "?access_token=fixture#session=fixture");
  await source.evaluate(({ code, text }) => {
    const node = document.getElementById("source")!;
    node.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()?.addRange(range);
    const link = document.createElement("a");
    link.href = code;
    link.textContent = "Chạy dấu trang";
    link.addEventListener("mousedown", (event) => event.preventDefault());
    document.body.append(link);
  }, { code: bookmark!, text });
  const popup = source.context().waitForEvent("page");
  await source.getByRole("link", { name: "Chạy dấu trang" }).click();
  const capture = await popup;
  await expect(capture.getByRole("heading", { name: "Lưu đoạn đã chọn" })).toBeVisible();
  await expect(capture).toHaveURL(/\/capture$/);
  await expect(capture.getByLabel("URL nguồn")).toHaveValue(previewOnly);
  await expect(capture.getByLabel("Đoạn trích")).toHaveValue(text);
  await capture.getByRole("button", { name: "Lưu đoạn trích và xử lý" }).click();
  const previewId = idFor(previewOnly);
  await expect(capture).toHaveURL(new RegExp("/articles/" + previewId + "$"));
  await expect(capture.getByText("AI đã xử lý", { exact: true })).toBeVisible({ timeout: 12000 });
  expect((await db!.from("article_contents").select("extraction_method,extracted_text").eq("article_id", previewId).eq("content_origin", "manual").single()).data)
    .toMatchObject({ extraction_method: "browser_selection", extracted_text: text });
  await capture.close();
  await source.close();

  const videoId = idFor(uncaptionedVideo);
  await page.goto("/articles/" + videoId);
  await page.getByLabel("Tệp âm thanh hoặc video", { exact: false }).setInputFiles({ name: "recording.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("ID3fixture") });
  await page.getByRole("button", { name: "Chép lời từ tệp" }).click();
  await expect(page.getByLabel("Nội dung bổ sung")).toHaveValue(text);
  expect((await db!.from("article_contents").select("id").eq("article_id", videoId).eq("content_origin", "manual").maybeSingle()).data).toBeNull();
  await page.getByRole("button", { name: "Lưu nội dung và xử lý" }).click();
  await expect(page.getByText("AI đã xử lý", { exact: true })).toBeVisible({ timeout: 12000 });
  expect((await db!.from("article_summaries").select("source_quality").eq("article_id", videoId).single()).data?.source_quality).toBe("transcript");
});
