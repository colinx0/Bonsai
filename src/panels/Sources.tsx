import { ClipboardText, FileText, GlobeSimple, GoogleDriveLogo, LinkSimple, MagnifyingGlass, Trash, UploadSimple, WarningCircle, YoutubeLogo, BookOpenText } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState, type DragEvent, type FormEvent } from "react";
import type { Project, Source } from "../../shared/types.ts";
import { Dialog, Field, Problem, TypePicker } from "../components/ui.tsx";
import { api, useAct, useMe } from "../lib/api.ts";

const ICON = { file: FileText, text: ClipboardText, web: GlobeSimple, youtube: YoutubeLogo, drive: GoogleDriveLogo, wikipedia: BookOpenText };
const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.csv,.json,.ipynb,.html,.py,.java,.js,.ts,.tsx,.c,.h,.cpp,.cs,.go,.rs,.rb,.sql,.kt,.swift,.png,.jpg,.jpeg,.webp,.heic,.mp3,.wav,.m4a,.ogg,.flac";
const LIMIT = 18 * 1024 * 1024;

export function Sources({ project, go }: { project: Project; go: (t: "stats") => void }) {
  const { data: me } = useMe();
  const [open, setOpen] = useState<"text" | "link" | "search" | null>(null);
  const [view, setView] = useState<Source | null>(null);
  const [over, setOver] = useState(false);
  const [skipped, setSkipped] = useState<string | null>(null);
  const url = `/projects/${project.id}`;
  const upload = useAct(project.id, async (files: File[]) => {
    const failed: string[] = [];
    for (const f of files) {
      if (f.size > LIMIT) { failed.push(`${f.name} is over 18 MB.`); continue; }
      const form = new FormData();
      form.set("file", f);
      await api("POST", `${url}/sources/file`, form).catch((e: Error) => failed.push(`${f.name}: ${e.message}`));
    }
    setSkipped(failed.join(" ") || null);
  });
  const type = useAct(project.id, (t: "exam" | "skill") => api("PATCH", url, { type: t }));
  const build = useAct(project.id, () => api("POST", `${url}/map`), { onDone: () => go("stats") });
  const remove = useAct(project.id, (id: string) => api("DELETE", `${url}/sources/${id}`));
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) upload.mutate(f); };
  const ready = project.sources.filter((s) => s.status === "ready").length;
  const reading = project.sources.some((s) => s.status === "processing");
  const needsMap = ready > 0 && (project.mapStale || !project.topics.length);

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-6">
        <label
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
          className={`flex cursor-pointer flex-col items-center rounded-panel border-2 border-dashed px-6 py-12 text-center transition-colors has-focus-visible:border-leaf ${over ? "border-leaf bg-leaf/10" : "border-line hover:border-dim"}`}
        >
          <UploadSimple size={32} className="text-leaf" />
          <span className="mt-3 font-display text-xl font-semibold">{upload.isPending ? "Uploading..." : "Drop files here, or browse"}</span>
          <span className="mt-1 max-w-sm text-[15px] text-dim">PDF, Word, PowerPoint, text, code, photos and audio. Up to 18 MB each.</span>
          <input type="file" multiple accept={ACCEPT} className="sr-only" disabled={upload.isPending} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) upload.mutate(f); }} />
        </label>
        <Problem error={skipped ?? upload.error} />
        <div className="grid gap-2 sm:grid-cols-3">
          <button type="button" className="btn btn-soft" onClick={() => setOpen("link")}><LinkSimple size={18} /> Link</button>
          <button type="button" className="btn btn-soft" onClick={() => setOpen("text")}><ClipboardText size={18} /> Paste text</button>
          <button type="button" className="btn btn-soft" onClick={() => setOpen("search")}><MagnifyingGlass size={18} /> Find sources</button>
        </div>
        <TypePicker value={project.type} onChange={(t) => type.mutate(t)} />
        <Problem error={type.error} />
        {me?.ai.provider === "gemini" && <p className="text-sm leading-relaxed text-dim">Your sources and lessons are sent to Google's free Gemini tier, which may use them to improve its products. Leave out anything private or anything you aren't allowed to share.</p>}
      </div>

      <section aria-label="Your sources" className="min-w-0">
        <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{project.sources.length ? `${project.sources.length} ${project.sources.length === 1 ? "source" : "sources"}` : "Your sources"}</h2>
          {needsMap && <button type="button" className="btn btn-main" disabled={reading || build.isPending || project.mapStatus === "building"} onClick={() => build.mutate()}>{reading ? "Still reading..." : project.topics.length ? "Update my map" : "Build my map"}</button>}
        </div>
        <Problem error={build.error ?? remove.error} />
        {!project.sources.length && <p className="rounded-panel bg-soil px-6 py-12 text-center text-dim">Lecture slides, a textbook chapter, last year's exam, a photo of your notes. Whatever you study from goes here.</p>}
        <ul className="mt-2 space-y-1.5">
          {project.sources.map((s) => {
            const Icon = s.status === "error" ? WarningCircle : ICON[s.kind];
            return (
              <li key={s.id} className="flex items-center gap-1 rounded-ctl bg-soil pr-1">
                <button type="button" disabled={s.status !== "ready"} onClick={() => setView(s)} className="flex min-w-0 flex-1 items-center gap-3 rounded-ctl px-4 py-3 text-left enabled:hover:bg-stone disabled:cursor-default">
                  <Icon size={22} className={`shrink-0 ${s.status === "error" ? "text-bad" : s.status === "processing" ? "animate-pulse text-warn" : "text-leaf"}`} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.title}</span>
                    <span className={`block text-sm ${s.status === "error" ? "text-bad" : "text-dim"}`}>{s.status === "processing" ? "Reading..." : s.status === "error" ? s.error : `${Math.max(1, Math.round(s.chars / 6)).toLocaleString()} words`}</span>
                  </span>
                </button>
                <button type="button" className="icon-btn" aria-label={`Remove ${s.title}`} disabled={remove.isPending} onClick={() => confirm(`Remove "${s.title}" from this project?`) && remove.mutate(s.id)}><Trash size={18} /></button>
              </li>
            );
          })}
        </ul>
      </section>

      {open === "text" && <PasteText project={project} onClose={() => setOpen(null)} />}
      {open === "link" && <AddLink project={project} onClose={() => setOpen(null)} />}
      {open === "search" && <Search project={project} onClose={() => setOpen(null)} />}
      {view && <Reader project={project} source={view} onClose={() => setView(null)} />}
    </div>
  );
}

function PasteText({ project, onClose }: { project: Project; onClose: () => void }) {
  const [title, setTitle] = useState(""), [text, setText] = useState("");
  const add = useAct(project.id, () => api("POST", `/projects/${project.id}/sources/text`, { title, text }), { onDone: onClose });
  return (
    <Dialog title="Paste text" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate(); }}>
        <Field label="Title (optional)"><input className="field" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Text"><textarea className="field min-h-56" required value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Problem error={add.error} />
        <button className="btn btn-main" disabled={add.isPending || text.trim().length < 20}>Add source</button>
      </form>
    </Dialog>
  );
}

function AddLink({ project, onClose }: { project: Project; onClose: () => void }) {
  const [link, setLink] = useState("");
  const add = useAct(project.id, () => api("POST", `/projects/${project.id}/sources/link`, { url: link }), { onDone: onClose });
  return (
    <Dialog title="Add a link" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Field label="Web address" hint="Works with web pages, online PDFs, YouTube videos, and Google Docs, Slides or Sheets shared as Anyone with the link."><input className="field" type="url" required placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} /></Field>
        <Problem error={add.error} />
        <button className="btn btn-main" disabled={add.isPending || !link}>Add source</button>
      </form>
    </Dialog>
  );
}

function Search({ project, onClose }: { project: Project; onClose: () => void }) {
  const [q, setQ] = useState(""), [asked, setAsked] = useState("");
  const [added, setAdded] = useState<number[]>([]);
  const url = `/projects/${project.id}`;
  const hits = useQuery({ queryKey: ["wiki", asked], enabled: !!asked, queryFn: () => api<{ pageId: number; title: string; snippet: string }[]>("GET", `${url}/wikipedia?q=${encodeURIComponent(asked)}`) });
  const add = useAct(project.id, (h: { pageId: number; title: string }) => api("POST", `${url}/sources/wikipedia`, h).then(() => setAdded((a) => [...a, h.pageId])));
  return (
    <Dialog title="Find sources" onClose={onClose} wide>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }}>
        <div className="flex-1"><Field label="Search Wikipedia"><input className="field" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} /></Field></div>
        <button className="btn btn-main" disabled={q.trim().length < 2 || hits.isFetching}>Search</button>
      </form>
      <div className="mt-4 space-y-2">
        <Problem error={hits.error ?? add.error} />
        {hits.isFetching && <p className="py-6 text-center text-dim">Searching...</p>}
        {hits.data?.length === 0 && <p className="py-6 text-center text-dim">No articles matched. Try fewer words.</p>}
        {hits.data?.map((h) => (
          <div key={h.pageId} className="flex items-center gap-4 rounded-ctl bg-stone/60 px-4 py-3">
            <div className="min-w-0 flex-1"><h3 className="font-sans font-medium tracking-normal">{h.title}</h3><p className="line-clamp-2 text-sm text-dim">{h.snippet}</p></div>
            <button type="button" className="btn btn-soft" disabled={added.includes(h.pageId) || add.isPending} onClick={() => add.mutate(h)}>{added.includes(h.pageId) ? "Added" : "Add"}</button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function Reader({ project, source, onClose }: { project: Project; source: Source; onClose: () => void }) {
  const q = useQuery({ queryKey: ["source", source.id], queryFn: () => api<{ title: string; text: string }>("GET", `/projects/${project.id}/sources/${source.id}`) });
  return (
    <Dialog title={source.title} onClose={onClose} wide>
      {source.origin && /^https?:/.test(source.origin) && <a href={source.origin} target="_blank" rel="noreferrer noopener" className="mb-4 inline-block break-all text-[15px] text-leaf underline underline-offset-4">Open the original</a>}
      <Problem error={q.error} />
      <div className="whitespace-pre-wrap break-words leading-relaxed">{q.data?.text ?? "Loading..."}</div>
    </Dialog>
  );
}
