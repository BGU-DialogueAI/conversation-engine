import { useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code,
  Copy,
  Eye,
  FileText,
  Trash2,
  Upload,
} from "lucide-react";
import { extractPdfFile, type ExtractedPdfResult } from "./pdf";

type Props = {
  onApplyText: (text: string, mode: "replace" | "append") => void;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function PdfUploadInspector({ onApplyText }: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docs, setDocs] = useState<ExtractedPdfResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedPage, setSelectedPage] = useState<number | "all">("all");
  const [viewMode, setViewMode] = useState<"rtl" | "raw">("rtl");
  const [includePageMarkers, setIncludePageMarkers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const activeDoc = docs[activeIndex] ?? null;

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setError(null);

    const extracted: ExtractedPdfResult[] = [];
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      try {
        extracted.push(await extractPdfFile(file));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    if (extracted.length > 0) {
      setDocs((prev) => {
        const next = [...prev, ...extracted];
        setActiveIndex(prev.length);
        return next;
      });
      setSelectedPage("all");
    }

    if (errors.length > 0) {
      setError(errors.join(" | "));
    }

    setBusy(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removeDoc(index: number) {
    setDocs((prev) => {
      const next = prev.filter((_, i) => i !== index);
      setActiveIndex((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
    setSelectedPage("all");
  }

  function getDocText(doc: ExtractedPdfResult): string {
    return includePageMarkers ? doc.combined_text : doc.plain_text;
  }

  function getDisplayedText(): string {
    if (!activeDoc) return "";
    if (selectedPage === "all") return getDocText(activeDoc);
    return activeDoc.pages.find((p) => p.page === selectedPage)?.text ?? "";
  }

  async function copyDisplayed() {
    const text = getDisplayedText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  function applyAllDocs(mode: "replace" | "append") {
    if (docs.length === 0) return;
    const merged = docs
      .map((doc) =>
        docs.length > 1
          ? `=== קובץ: ${doc.filename} ===\n${getDocText(doc)}`
          : getDocText(doc),
      )
      .join("\n\n");
    onApplyText(merged, mode);
  }

  const displayedText = getDisplayedText();

  return (
    <div
      dir="rtl"
      className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <FileText size={18} className="text-blue-600" />
            העלאת PDF ובדיקת פלט קריאה (PDF Inspector)
          </h3>
          <p className="text-xs text-slate-500">
            חילוץ מקומי באמצעות pypdfium2 — מאפשר לבדוק את הטקסט שחולץ עמוד-אחר-עמוד לפני הוספה לחומר הלימוד.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Upload size={16} />
            {busy ? "מפוענח..." : "העלאת קובץ PDF"}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {docs.length > 0 && activeDoc && (
        <div className="space-y-4">
          {/* File selector tabs */}
          <div className="flex flex-wrap items-center gap-2">
            {docs.map((doc, idx) => (
              <div
                key={`${doc.filename}-${idx}`}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${
                  idx === activeIndex
                    ? "border-blue-500 bg-blue-50 font-medium text-blue-900"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveIndex(idx);
                    setSelectedPage("all");
                  }}
                >
                  {doc.filename} ({doc.page_count} עמ׳)
                </button>
                <button
                  type="button"
                  aria-label={`הסר ${doc.filename}`}
                  onClick={() => removeDoc(idx)}
                  className="text-slate-400 hover:text-red-600"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          {/* Stats strip */}
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-6">
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">עמודים</div>
              <div className="font-semibold text-slate-900">{activeDoc.page_count}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">מילים</div>
              <div className="font-semibold text-slate-900">{activeDoc.total_words.toLocaleString()}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">תווים</div>
              <div className="font-semibold text-slate-900">{activeDoc.total_chars.toLocaleString()}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">עברית / אנגלית</div>
              <div className="font-semibold text-slate-900" dir="ltr">
                {activeDoc.hebrew_chars} / {activeDoc.latin_chars}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">זמן חילוץ</div>
              <div className="font-semibold text-slate-900" dir="ltr">
                {activeDoc.extraction_ms} ms
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="text-slate-500">גודל קובץ</div>
              <div className="font-semibold text-slate-900" dir="ltr">
                {formatBytes(activeDoc.size_bytes)}
              </div>
            </div>
          </div>

          {/* Warnings */}
          {activeDoc.warnings.length > 0 && (
            <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              {activeDoc.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Inspector toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-medium text-slate-600">
                תצוגת עמוד:
                <select
                  value={selectedPage}
                  onChange={(e) =>
                    setSelectedPage(
                      e.target.value === "all" ? "all" : Number(e.target.value),
                    )
                  }
                  className="ms-2 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                >
                  <option value="all">כל העמודים ({activeDoc.page_count})</option>
                  {activeDoc.pages.map((p) => (
                    <option key={p.page} value={p.page}>
                      עמוד {p.page} ({p.word_count} מילים)
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={includePageMarkers}
                  onChange={(e) => setIncludePageMarkers(e.target.checked)}
                />
                כלול סימוני עמוד
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode("rtl")}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewMode === "rtl"
                    ? "bg-slate-800 text-white"
                    : "border border-slate-300 bg-white text-slate-700"
                }`}
              >
                <Eye size={14} /> תצוגת RTL
              </button>
              <button
                type="button"
                onClick={() => setViewMode("raw")}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewMode === "raw"
                    ? "bg-slate-800 text-white"
                    : "border border-slate-300 bg-white text-slate-700"
                }`}
              >
                <Code size={14} /> Raw שורות
              </button>
              <button
                type="button"
                onClick={() => void copyDisplayed()}
                className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {copied ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
                {copied ? "הועתק" : "העתק"}
              </button>
            </div>
          </div>

          {/* Output preview box */}
          {viewMode === "rtl" ? (
            <pre
              dir="rtl"
              className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-sans text-sm leading-relaxed text-slate-900"
            >
              {displayedText || "(אין טקסט בעמוד זה)"}
            </pre>
          ) : (
            <div
              dir="ltr"
              className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-xs text-slate-100"
            >
              {displayedText ? (
                displayedText.split("\n").map((line, i) => (
                  <div key={i} className="flex gap-3">
                    <span className="w-8 shrink-0 select-none text-right text-slate-500">
                      {i + 1}
                    </span>
                    <span dir="auto" className="whitespace-pre-wrap break-words">
                      {line || " "}
                    </span>
                  </div>
                ))
              ) : (
                <span className="text-slate-400">(empty)</span>
              )}
            </div>
          )}

          {/* Transfer buttons into ExamPlanner */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onApplyText(getDocText(activeDoc), "replace")}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
            >
              טען קובץ זה לחומר הלימוד (החלף)
            </button>
            <button
              type="button"
              onClick={() => onApplyText(getDocText(activeDoc), "append")}
              className="rounded-lg border border-emerald-600 bg-white px-3 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50"
            >
              הוסף לסוף חומר הלימוד
            </button>
            {docs.length > 1 && (
              <button
                type="button"
                onClick={() => applyAllDocs("replace")}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                טען את כל {docs.length} הקבצים יחד
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
