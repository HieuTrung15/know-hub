
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListRestart, Play, Sparkles } from "lucide-react";
import { bulkProcessingResultSchema, settingsPatchSchema, settingsSchema, successSchema } from "../../shared/contracts";
import type { z } from "zod";
import { api, withJson } from "@/lib/client";
import { aiNames } from "@/lib/library";
import { Button } from "./ui/button";

const providerName = { openai: "OpenAI", anthropic: "Anthropic Claude", cloudflare: "Cloudflare Workers AI" };
const contentProviderName: Record<string, string> = { existing: "Trích xuất công khai", skimming: "Skimming AI", manual: "Nội dung bổ sung" };
const healthLabel = {
  unconfigured: "Chưa cấu hình", unchecked: "Chưa kiểm tra", ok: "Kết nối thành công",
  error: "Lần gọi gần nhất có lỗi", quota: "Đang chờ quota",
};
const time = (value: string) => new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));

export function AISettings({ data }: { data: z.infer<typeof settingsSchema> }) {
  const cache = useQueryClient();
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ["settings"] });
    void cache.invalidateQueries({ queryKey: ["articles"] });
  };
  const preference = useMutation({
    mutationFn: (value: z.infer<typeof settingsPatchSchema>) =>
      api("/settings", settingsPatchSchema, withJson("PATCH", value)),
    onSuccess: refresh,
  });
  const connection = useMutation({
    mutationFn: () => api("/settings/test-ai", successSchema, { method: "POST" }),
    onSettled: refresh,
  });
  const skimmingConnection = useMutation({
    mutationFn: () => api("/settings/test-skimming", successSchema, { method: "POST" }),
    onSettled: refresh,
  });
  const bulk = useMutation({
    mutationFn: (action: "pending" | "failed") =>
      api("/processing/bulk", bulkProcessingResultSchema, withJson("POST", { action, limit: 25 })),
    onSettled: refresh,
  });
  const busy = preference.isPending || connection.isPending || skimmingConnection.isPending || bulk.isPending;
  const stats = data.ai_overview;
  const quota = data.quota_resume_at && Date.parse(data.quota_resume_at) > Date.now() ? data.quota_resume_at : null;
  const provider = providerName[data.provider as keyof typeof providerName] ?? data.provider;
  const automation = data.automation;
  const summaryQuota = automation ? automation.summary_quota_resume_at : quota;
  const skimming = automation?.skimming;
  const canQueue = data.ai_configured || skimming?.enabled;
  const history = [
    ...(skimming?.history ?? []).map((item) => ({
      ...item, operation: "Skimming AI · " + (item.operation === "chat" ? "Tóm tắt" : "Nhận nguồn"),
    })),
    ...(automation?.summary_history ?? []),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return <section className="panel management">
    <h2><Sparkles size={20} />Cấu hình và xử lý AI</h2>
    <dl className="settings-facts">
      <dt>Môi trường</dt><dd>{data.environment === "development" ? "Local / phát triển" : "Production"}</dd>
      <dt>Nhà cung cấp</dt><dd>{provider}</dd>
      <dt>Mô hình</dt><dd>{data.model || "Chưa chọn"}</dd>
      <dt>Kết nối</dt><dd>{healthLabel[data.connection_status]}</dd>
      <dt>Lần xử lý gần nhất</dt><dd>{stats.last_processed_at ? time(stats.last_processed_at) : "Chưa có"}</dd>
      <dt>Bài đã tóm tắt hôm nay (UTC)</dt><dd>{stats.processed_today}</dd>
      <dt>Bài xử lý lỗi</dt><dd>{stats.failed_articles}</dd>
      <dt>Job đang chờ hoặc đang chạy</dt><dd>{stats.pending_jobs}</dd>
      <dt>Lượt gọi của ứng dụng hôm nay (UTC)</dt><dd>{data.daily_usage} / {data.daily_limit}</dd>
    </dl>
    {data.environment === "development" && data.available_providers.length > 0 && <label className="mt-3">Nhà cung cấp local
      <select aria-label="Nhà cung cấp local" disabled={busy} value={data.ai_provider_override ?? ""} onChange={(event) => {
        const selected = event.target.value;
        preference.mutate({ ai_provider_override: selected === "openai" || selected === "anthropic" || selected === "cloudflare" ? selected : null });
      }}>
        <option value="">Theo cấu hình máy chủ</option>
        {data.available_providers.map((value) => <option key={value} value={value}>{providerName[value]}</option>)}
      </select>
    </label>}
    {!data.ai_configured && <p>Chưa cấu hình nhà cung cấp được phép trên máy chủ.</p>}
    {data.provider === "cloudflare" && <p>Cloudflare tính hạn mức theo neurons. Số lượt trên chỉ là giới hạn của ứng dụng.</p>}
    {quota && <p className="feedback" role="status">Đang chờ hạn mức. {stats.waiting_jobs} job sẽ xử lý lại từ {time(quota)}.</p>}
    <div className="actions mt-3">
      <Button variant="outline" disabled={busy || !data.ai_configured || Boolean(summaryQuota)} onClick={() => connection.mutate()}>
        {connection.isPending ? "Đang kiểm tra…" : "Kiểm tra kết nối AI"}
      </Button>
      <Button variant="outline" disabled={busy || !canQueue} onClick={() => {
        if (window.confirm("Xếp hàng tối đa 25 bài chưa có tóm tắt? Việc xử lý sẽ dùng hạn mức của các nhà cung cấp đang bật.")) bulk.mutate("pending");
      }}><Play />Xử lý bài đang chờ</Button>
      <Button variant="outline" disabled={busy || !canQueue || stats.failed_articles === 0} onClick={() => {
        if (window.confirm("Thử lại tối đa 25 bài lỗi chưa có tóm tắt? Việc xử lý sẽ dùng hạn mức của các nhà cung cấp đang bật.")) bulk.mutate("failed");
      }}><ListRestart />Thử lại bài lỗi</Button>
    </div>
    {automation && skimming && <div className="mt-4 space-y-3">
      <h3>Nhà cung cấp và tự động hóa</h3>
      <label className="flex items-center gap-2"><input type="checkbox" checked={automation.free_only}
        disabled={busy || automation.free_only_required} onChange={(event) => preference.mutate({ ai_free_only: event.target.checked })} />
        Chỉ dùng hạn mức miễn phí</label>
      <p>Thứ tự nguồn tự động {automation.priority.filter((name) => name !== "manual").map((name) => contentProviderName[name]).join(" → ")}. Bạn có thể bổ sung nội dung trực tiếp.</p>
      <p>Chép lời TikTok tự động {automation.tiktok_transcription_enabled ? "đã bật" : "chưa cấu hình"}. Tóm tắt từ lời thoại dùng Workers AI.</p>
      <fieldset className="space-y-1">
        <legend>Nhà cung cấp tóm tắt</legend>
        {automation.summary_providers.map((item) => <label className="flex items-center gap-2" key={item.name}>
          <input type="checkbox" checked={item.enabled && item.allowed && item.configured} disabled={busy || !item.configured || !item.allowed}
            onChange={(event) => preference.mutate({ disabled_summary_providers: event.target.checked
              ? automation.disabled_summary_providers.filter((name) => name !== item.name)
              : [...automation.disabled_summary_providers, item.name] })} />
          {providerName[item.name]}{!item.allowed ? " · Ngoài chế độ miễn phí" : !item.configured ? " · Chưa cấu hình" : ""}
        </label>)}
      </fieldset>
      <label className="flex items-center gap-2"><input type="checkbox" checked={skimming.enabled}
        disabled={busy || !skimming.permitted || !skimming.configured}
        onChange={(event) => preference.mutate({ skimming_enabled: event.target.checked })} />
        Skimming AI dự phòng</label>
      <p>{healthLabel[skimming.status]} · {skimming.monthly_used} / {skimming.monthly_budget} lượt theo ngân sách ứng dụng tháng này (UTC).</p>
      {skimming.resume_at && <p>Thử lại Skimming từ {time(skimming.resume_at)}.</p>}
      <Button variant="outline" disabled={busy || !skimming.enabled || Boolean(skimming.resume_at)} onClick={() => {
        if (window.confirm("Kiểm tra Skimming AI bằng một nguồn công khai? Lượt kiểm tra dùng tối đa hai lượt API.")) skimmingConnection.mutate();
      }}>{skimmingConnection.isPending ? "Đang kiểm tra…" : "Kiểm tra Skimming AI"}</Button>
      <details>
        <summary>Lịch sử nhà cung cấp</summary>
        {history.length === 0
          ? <p>Chưa có lượt gọi.</p>
          : <ul>{history.map((item, index) =>
            <li key={item.created_at + index}>{time(item.created_at)} · {item.operation} · {item.status === "ok" ? "Thành công" : item.status === "reserved" ? "Đã giữ lượt" : item.error_code ?? "Lỗi"}</li>)}</ul>}
      </details>
      <details>
        <summary>Lịch sử xử lý bài</summary>
        {automation.processing_history.length === 0 ? <p>Chưa có job.</p> : <ul>
          {automation.processing_history.map((entry, index) => <li key={entry.created_at + index}>
            {time(entry.created_at)} · {aiNames[entry.status as keyof typeof aiNames] ?? entry.status}
            {entry.error_message ? " · " + entry.error_message : ""}
          </li>)}
        </ul>}
      </details>
    </div>}
    {(bulk.data || connection.data || skimmingConnection.data) && <p className="feedback" role="status">{bulk.data?.message ?? connection.data?.message ?? skimmingConnection.data?.message}</p>}
    {(bulk.error || connection.error || skimmingConnection.error || preference.error) && <p className="feedback error" role="alert">{(bulk.error ?? connection.error ?? skimmingConnection.error ?? preference.error)?.message}</p>}
  </section>;
}
