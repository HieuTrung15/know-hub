
import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { AudioLines } from "lucide-react";
import type { Article, ArticleEdit } from "../../shared/contracts";
import { transcriptResponseSchema } from "../../shared/contracts";
import { maxMediaBytes, mediaExtensions } from "../../shared/content";
import { api } from "@/lib/client";
import { Button } from "./ui/button";

const kinds = { text: "Văn bản bài viết", caption: "Phụ đề hoặc caption", transcript: "Bản chép lời" } as const;

export function ArticleSourceForm({ article, canTranscribe, saving, save }: {
  article: Article; canTranscribe: boolean; saving: boolean; save: (changes: ArticleEdit) => void;
}) {
  const manual = article.contents?.find((entry) => entry.content_origin === "manual");
  const method = manual?.extraction_method ?? "text";
  const [kind, setKind] = useState<keyof typeof kinds>(() => method in kinds ? method as keyof typeof kinds : "text");
  const [draft, setDraft] = useState(manual?.extracted_text ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const transcribe = useMutation({
    mutationFn: (media: File) => {
      const form = new FormData();
      form.set("media", media);
      return api("/articles/" + article.id + "/transcribe", transcriptResponseSchema, { method: "POST", body: form });
    },
    onSuccess: ({ text }) => { setKind("transcript"); setDraft(text); },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save({ manual_content: draft, manual_kind: kind });
  }

  return <section className="panel reading-panel">
    <h2>Bổ sung nội dung</h2>
    <p>Dán văn bản, phụ đề hoặc bản chép lời của nguồn để AI phân tích.</p>
    {canTranscribe && <div className="source-form edit-form">
      <label>Tệp âm thanh hoặc video (tối đa 4 MB)
        <input type="file" accept={mediaExtensions.map((item) => "." + item).join(",")} onChange={(e) => {
          transcribe.reset();
          const selected = e.target.files?.[0];
          const tooLarge = selected && selected.size > maxMediaBytes;
          setFileError(tooLarge ? "Tệp phải nhỏ hơn hoặc bằng 4 MB." : "");
          setFile(tooLarge ? null : selected ?? null);
        }} />
      </label>
      <p className="text-sm">Chỉ chọn tệp bạn được phép sử dụng. Khi bấm chép lời, tệp sẽ được gửi đến OpenAI.</p>
      <Button variant="outline" type="button" disabled={!file || transcribe.isPending || saving} onClick={() => { if (file) transcribe.mutate(file); }}>
        <AudioLines />{transcribe.isPending ? "Đang chép lời…" : "Chép lời từ tệp"}
      </Button>
      {(fileError || transcribe.error) && <p className="feedback error" role="alert">{fileError || transcribe.error?.message}</p>}
      {transcribe.isSuccess && <p className="feedback" role="status">Bản chép lời đã điền bên dưới. Kiểm tra lại trước khi lưu.</p>}
    </div>}
    <form className="edit-form source-form" onSubmit={submit}>
      <label>Loại nội dung<select aria-label="Loại nội dung" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof kinds)}>
        {Object.entries(kinds).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select></label>
      <label>Nội dung bổ sung<textarea value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80_000} rows={5} placeholder="Dán nội dung tại đây…" required={!manual} /></label>
      <Button type="submit" disabled={saving || transcribe.isPending}>Lưu nội dung và xử lý</Button>
    </form>
  </section>;
}
