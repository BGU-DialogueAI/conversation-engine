export type ExtractedPdfPage = {
  page: number;
  text: string;
  char_count: number;
  word_count: number;
};

export type ExtractedPdfResult = {
  filename: string;
  size_bytes: number;
  engine: string;
  extraction_ms: number;
  page_count: number;
  empty_pages: number[];
  total_chars: number;
  total_words: number;
  hebrew_chars: number;
  latin_chars: number;
  warnings: string[];
  pages: ExtractedPdfPage[];
  combined_text: string;
  plain_text: string;
};

export async function extractPdfFile(file: File): Promise<ExtractedPdfResult> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch("/pdf/extract", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(`${file.name}: ${detail}`);
  }

  return (await response.json()) as ExtractedPdfResult;
}
