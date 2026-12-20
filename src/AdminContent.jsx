import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Pencil, Trash2, LoaderCircle, ImagePlus, X, Eye, RotateCcw, ChevronUp, ChevronDown, GraduationCap } from "lucide-react";
import { contentEndpoint, getPortfolioContent } from "./usePortfolioContent";
import { skillIconOptions, skillThemeOptions, projectVisualOptions, sortContent, moveContent } from "./content-model";
import { SkillCard, ProjectCard, EducationCard, skillIcons } from "./Portfolio";
import { contentCache } from "./content-cache";

const lines = value => [...new Set(value.split("\n").map(item => item.trim()).filter(Boolean))];
const blankDraft = (type, sortOrder) => type === "skills"
  ? { title: "", text: "", items: "", icon: "brain", theme: 0, sortOrder }
  : type === "education" ? { title: "", period: "", institution: "", detail: "", status: "", badge: "", sortOrder }
  : { title: "", category: "", description: "", tags: "", languages: "", visual: 0, imageUrl: "", imageAlt: "", sortOrder };
const toDraft = (item, type) => ({ ...item, ...(type === "skills"
  ? { items: item.items.join("\n") }
  : type === "projects" ? { tags: item.tags.join("\n"), languages: item.languages.join("\n") } : {}) });
const toItem = (draft, type) => ({ ...draft, sortOrder: Number(draft.sortOrder), ...(type === "skills"
  ? { items: lines(draft.items), theme: Number(draft.theme) }
  : type === "projects" ? { tags: lines(draft.tags), languages: lines(draft.languages), visual: Number(draft.visual) } : {}) });

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "Could not update content."), { status: response.status });
  return data;
}

export default function AdminContent({ type }) {
  const navigate = useNavigate();
  const isSkill = type === "skills";
  const isEducation = type === "education";
  const singular = isSkill ? "skill" : isEducation ? "education entry" : "project";
  const itemLabel = isSkill ? "Skill" : isEducation ? "Education entry" : "Project";
  const publicPath = isEducation ? "/about#education" : `/${type}`;
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [preview, setPreview] = useState(false);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ loading: true, busy: "", error: "", message: "" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, busy: "", error: "", message: "" });
    getPortfolioContent(type, controller.signal, { force: true }).then(result => {
      setItems(result);
      setLoaded(true);
      setState(old => ({ ...old, loading: false }));
    }).catch(error => {
      if (error.name !== "AbortError") setState(old => ({ ...old, loading: false, error: error.message }));
    });
    return () => controller.abort();
  }, [type, reload]);

  useEffect(() => {
    if (loaded) contentCache.write(type, items);
  }, [items, loaded, type]);

  function failed(error) {
    if (error.status === 401) navigate("/admin", { replace: true });
    setState(old => ({ ...old, busy: "", error: error.message }));
  }

  function start(item) {
    setEditingId(item?.id || null);
    setDraft(item ? toDraft(item, type) : blankDraft(type, Math.max(0, ...items.map(entry => entry.sortOrder)) + 1));
    setPreview(false);
    setState(old => ({ ...old, error: "", message: "" }));
  }

  async function save(event) {
    event.preventDefault();
    setState(old => ({ ...old, busy: "save", error: "", message: "" }));
    try {
      const data = await request(`${contentEndpoint}?type=${type}${editingId ? `&id=${encodeURIComponent(editingId)}` : ""}`, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toItem(draft, type)),
      });
      setItems(current => sortContent(editingId ? current.map(item => item.id === editingId ? data.item : item) : [...current, data.item]));
      setDraft(null);
      setState(old => ({ ...old, busy: "", message: `${itemLabel} ${editingId ? "updated" : "published"}.` }));
    } catch (error) { failed(error); }
  }

  async function remove(item) {
    if (!window.confirm(`Delete “${item.title}”? This will remove it from the website.`)) return;
    setState(old => ({ ...old, busy: item.id, error: "", message: "" }));
    try {
      await request(`${contentEndpoint}?type=${type}&id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
      setItems(current => current.filter(entry => entry.id !== item.id));
      setState(old => ({ ...old, busy: "", message: `${itemLabel} deleted.` }));
    } catch (error) { failed(error); }
  }

  async function move(item, position) {
    if (state.busy || items.findIndex(entry => entry.id === item.id) + 1 === position) return;
    const ordered = moveContent(items, item.id, position);
    setState(old => ({ ...old, busy: "reorder", error: "", message: "" }));
    try {
      const data = await request(`${contentEndpoint}?type=${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reorder", ids: ordered.map(entry => entry.id) }),
      });
      setItems(data[type]);
      contentCache.write(type, data[type]);
      setState(old => ({ ...old, busy: "", message: `${item.title} moved to position ${position}. Order saved.` }));
    } catch (error) { failed(error); }
  }

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type) || file.size > 4 * 1024 * 1024) {
      setState(old => ({ ...old, error: "Choose a JPG, PNG, WebP, GIF, or AVIF image smaller than 4 MB." }));
      return;
    }
    setState(old => ({ ...old, busy: "upload", error: "", message: "" }));
    try {
      const image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Could not read the image. Please try again."));
        reader.onabort = () => reject(new Error("Image upload was interrupted."));
        reader.readAsDataURL(file);
      });
      const data = await request("/.netlify/functions/upload-image", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image }),
      });
      setDraft(old => ({ ...old, imageUrl: data.url }));
      setState(old => ({ ...old, busy: "", message: "Image uploaded. Save the project to publish it." }));
    } catch (error) { failed(error); }
  }

  const field = (name, label, { multiline = false, hint = "", ...props } = {}) => <label className="block text-sm font-semibold">
    {label}{multiline
      ? <textarea {...props} rows={props.rows || 4} value={draft[name]} onChange={event => setDraft(old => ({ ...old, [name]: event.target.value }))} className="post-input mt-2 w-full resize-y font-normal"/>
      : <input {...props} value={draft[name]} onChange={event => setDraft(old => ({ ...old, [name]: event.target.value }))} className="post-input mt-2 w-full font-normal"/>}
    {hint && <span className="mt-2 block text-sm font-normal text-black/50">{hint}</span>}
  </label>;

  return <>
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div><p className="eyebrow">{draft ? editingId ? "Update published content" : "Create something new" : "Published content"}</p><h2 className="mt-3 text-4xl font-semibold tracking-[-.045em] md:text-5xl">{draft ? `${editingId ? "Edit" : "Create"} ${singular}` : `Manage ${type}`}</h2></div>
      {!draft && <div className="flex flex-wrap gap-3"><Link to={publicPath} className="button-secondary"><Eye size={17}/>View {type}</Link><button type="button" disabled={state.loading || !!state.busy || !!state.error} onClick={() => start()} className="button-primary disabled:opacity-50"><Plus size={17}/>New {singular}</button></div>}
    </div>
    {state.error && <div role="alert" className="mb-6 rounded-2xl bg-red-50 px-5 py-4 text-sm text-red-600">{state.error}{!draft && <button type="button" className="ml-3 inline-flex items-center gap-1 underline" onClick={() => setReload(old => old + 1)}><RotateCcw size={14}/>Retry</button>}</div>}
    {state.message && <p role="status" className="mb-6 rounded-2xl bg-green-50 px-5 py-4 text-sm text-green-700">{state.message}</p>}
    {!draft && loaded && <p role="status" className="mb-5 text-sm text-black/50">{state.busy === "reorder" ? "Saving display order…" : "Move cards up or down, or choose any position. Changes save automatically."}</p>}
    {isEducation && !draft && loaded && <p className="mb-5 text-sm text-black/50">The first entry is featured at the top of the education section on About.</p>}
    {state.loading ? <div role="status" className="flex items-center gap-2 text-sm text-black/50"><LoaderCircle className="animate-spin text-blue" size={20}/>Loading {type}…</div> : draft ? <>
      <form onSubmit={save} className="rounded-[2rem] bg-white p-6 shadow-sm md:p-8">
        <fieldset disabled={!!state.busy} className="min-w-0 space-y-6 disabled:opacity-70">
          {field("title", isEducation ? "Qualification / course" : "Title", { required: true, maxLength: 160, placeholder: isSkill ? "Development & data" : isEducation ? "Higher National Diploma in Computer System Design" : "Project title" })}
          {isEducation ? <>
            {field("period", "Period", { required: true, maxLength: 160, placeholder: "Mar 2023 – Sep 2024" })}
            {field("institution", "Institution", { required: true, maxLength: 300, placeholder: "NIBM" })}
            {field("detail", "Description", { multiline: true, maxLength: 3000, hint: "Optional details about this qualification or course." })}
            <div className="grid gap-6 sm:grid-cols-2">
              {field("status", "Study status", { maxLength: 100, placeholder: "Fourth year", hint: "Optional. Shown when this is the first, featured entry." })}
              {field("badge", "Badge", { maxLength: 200, placeholder: "NIBM × Coventry University", hint: "Optional. Shown on the featured entry." })}
            </div>
          </> : <>
          {!isSkill && field("category", "Category", { required: true, maxLength: 160, placeholder: "Booking & scheduling" })}
          {field(isSkill ? "text" : "description", "Description", { required: true, multiline: true, maxLength: isSkill ? 3000 : 5000 })}
          {isSkill ? <>
            {field("items", "Skills", { required: true, multiline: true, placeholder: "SQL\nJava\nC#", hint: "One skill per line. Up to 50 values, 100 characters each." })}
            <div className="grid gap-6 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Icon<select value={draft.icon} onChange={event => setDraft(old => ({ ...old, icon: event.target.value }))} className="post-input mt-2 w-full font-normal">{skillIconOptions.map(icon => <option key={icon} value={icon}>{icon[0].toUpperCase() + icon.slice(1)}</option>)}</select></label>
              <label className="block text-sm font-semibold">Card color<select value={draft.theme} onChange={event => setDraft(old => ({ ...old, theme: Number(event.target.value) }))} className="post-input mt-2 w-full font-normal">{skillThemeOptions.map((theme, index) => <option key={theme} value={index}>{theme}</option>)}</select></label>
            </div>
          </> : <>
            <div className="grid gap-6 sm:grid-cols-2">{field("tags", "Tags", { multiline: true, hint: "One tag per line; up to 50 values." })}{field("languages", "Programming languages", { multiline: true, hint: "One language per line. Optional." })}</div>
            <div>
              <span className="text-sm font-semibold">Project image</span>
              {draft.imageUrl && <div className="relative mt-2 overflow-hidden rounded-2xl bg-mist"><img src={draft.imageUrl} alt={draft.imageAlt || "Project preview"} className="max-h-80 w-full object-cover"/><button type="button" onClick={() => setDraft(old => ({ ...old, imageUrl: "", imageAlt: "" }))} className="absolute right-3 top-3 rounded-full bg-black/70 p-2 text-white" aria-label="Remove project image"><X size={16}/></button></div>}
              <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-8 text-sm font-medium text-black/50 transition hover:border-blue hover:text-blue focus-within:ring-2 focus-within:ring-blue">
                {state.busy === "upload" ? <LoaderCircle size={20} className="animate-spin"/> : <ImagePlus size={20}/>}{state.busy === "upload" ? "Uploading…" : `${draft.imageUrl ? "Replace" : "Choose"} image (max 4 MB)`}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={upload} className="sr-only"/>
              </label>
            </div>
            {field("imageUrl", "Image URL", { type: "url", maxLength: 2000, placeholder: "https://…", hint: "Upload an image above or paste an HTTPS image URL." })}
            {field("imageAlt", "Image description", { maxLength: 300, placeholder: "Describe what the project image shows" })}
            <label className="block text-sm font-semibold">Illustration when no image is set<select value={draft.visual} onChange={event => setDraft(old => ({ ...old, visual: Number(event.target.value) }))} className="post-input mt-2 w-full font-normal">{projectVisualOptions.map((visual, index) => <option key={visual} value={index}>{visual}</option>)}</select><span className="mt-2 block text-sm font-normal text-black/50">The original illustration remains available when you remove the image.</span></label>
          </>}
          </>}
          {field("sortOrder", "Display order", { type: "number", required: true, min: 0, max: 100000, step: 1, hint: "Lower numbers appear first." })}
          <div className="flex flex-wrap gap-3">
            <button type="submit" className="button-primary">{state.busy === "save" ? <LoaderCircle className="animate-spin" size={17}/> : editingId ? <Pencil size={16}/> : <Plus size={17}/>} {state.busy === "save" ? "Saving…" : editingId ? "Save changes" : `Publish ${singular}`}</button>
            <button type="button" onClick={() => setPreview(old => !old)} className="button-secondary" aria-expanded={preview}><Eye size={16}/>{preview ? "Hide preview" : "Preview"}</button>
            <button type="button" onClick={() => { setDraft(null); setState(old => ({ ...old, error: "", message: "" })); }} className="button-secondary">Cancel</button>
          </div>
        </fieldset>
      </form>
      {preview && <section className="admin-content-preview mt-6 rounded-[2rem] bg-white p-6 md:p-8" aria-label="Content preview"><p className="mb-5 text-sm font-semibold">Live preview</p>{isEducation ? <><EducationCard item={{ ...toItem(draft, type), title: draft.title || "Qualification / course" }} featured/><div className="education-grid"><EducationCard item={{ ...toItem(draft, type), title: draft.title || "Qualification / course" }}/></div></> : isSkill ? <SkillCard group={{ ...toItem(draft, type), title: draft.title || "Skill title" }}/>: <ProjectCard project={{ ...toItem(draft, type), title: draft.title || "Project title" }}/>}</section>}
    </> : (!state.error || loaded) && (items.length === 0 ? <div className="rounded-[2rem] bg-white p-10 text-center text-black/50">No {type} yet. Create your first {singular} to get started.</div> : <div className="overflow-hidden rounded-[2rem] bg-white shadow-sm" aria-busy={state.busy === "reorder"}>
      {items.map((item, index) => {
        const Icon = isSkill ? skillIcons[item.icon] || skillIcons.brain : isEducation ? GraduationCap : ImagePlus;
        return <div key={item.id} className={`flex flex-col gap-4 p-5 sm:flex-row sm:items-center ${index ? "border-t" : ""}`}>
          {!isSkill && item.imageUrl ? <img src={item.imageUrl} alt={item.imageAlt || ""} className="h-20 w-full rounded-xl object-cover sm:w-28"/> : <div className={`flex h-20 w-full shrink-0 items-center justify-center rounded-xl bg-mist text-black/40 sm:w-28 ${isSkill ? `skill-theme-${item.theme}` : ""}`}><Icon size={24}/></div>}
          <div className="min-w-0 flex-1"><h3 className="break-words font-semibold">{item.title}</h3><p className="mt-1 text-sm text-black/50">Position {index + 1} of {items.length} · {isSkill ? `${item.items.length} skills` : isEducation ? item.period : item.category}</p>{isEducation && <p className="mt-1 text-sm text-black/50">{item.institution}{index === 0 ? " · Featured" : ""}</p>}<p className="mt-1 line-clamp-2 text-sm text-black/50">{isSkill ? item.text : isEducation ? item.detail : item.description}</p></div>
          <div className="flex shrink-0 flex-col gap-2 sm:items-end">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Display order for ${item.title}`}>
              <button type="button" disabled={!!state.busy || index === 0} onClick={() => move(item, index)} className="rounded-full border border-black/10 p-2 text-black/60 transition hover:bg-mist disabled:cursor-not-allowed disabled:opacity-30" title="Move up" aria-label={`Move ${item.title} up`}><ChevronUp size={18}/></button>
              <button type="button" disabled={!!state.busy || index === items.length - 1} onClick={() => move(item, index + 2)} className="rounded-full border border-black/10 p-2 text-black/60 transition hover:bg-mist disabled:cursor-not-allowed disabled:opacity-30" title="Move down" aria-label={`Move ${item.title} down`}><ChevronDown size={18}/></button>
              <label className="flex items-center gap-2 text-sm text-black/50">Position<select value={index + 1} disabled={!!state.busy || items.length < 2} onChange={event => move(item, Number(event.target.value))} aria-label={`Position for ${item.title}`} className="rounded-full border border-black/10 bg-white py-2 pl-3 pr-7 text-sm text-ink disabled:cursor-not-allowed disabled:opacity-50">{items.map((entry, target) => <option key={entry.id} value={target + 1}>{target + 1}{target === 0 ? " · Top" : target === items.length - 1 ? " · Bottom" : ""}</option>)}</select></label>
            </div>
            <div className="flex gap-2"><button type="button" disabled={!!state.busy} onClick={() => start(item)} className="button-secondary px-4 py-2 text-sm disabled:opacity-50"><Pencil size={14}/>Edit</button><button type="button" disabled={!!state.busy} onClick={() => remove(item)} className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-4 py-2 text-sm font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50">{state.busy === item.id ? <LoaderCircle className="animate-spin" size={14}/> : <Trash2 size={14}/>}Delete</button></div>
          </div>
        </div>;
      })}
    </div>)}
  </>;
}
