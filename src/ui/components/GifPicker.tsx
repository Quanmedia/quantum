import { useState, useEffect, useRef, useCallback } from "react";
import { searchGifs, trendingGifs, type GifItem } from "@/gif/api";

type Props = {
  onSelect: (url: string) => void;
  onClose: () => void;
};

export function GifPicker({ onSelect, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GifItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  const doSearch = useCallback(async (q: string) => {
    setLoading(true);
    setError("");
    try {
      const items = q.trim() ? await searchGifs(q) : await trendingGifs();
      setResults(items);
    } catch (e: any) {
      setError(e.message || "błąd wyszukiwania");
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load — trending GIFs
  useEffect(() => {
    doSearch("");
    inputRef.current?.focus();
  }, [doSearch]);

  // Debounced search on query change
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => doSearch(query), 350);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [query, doSearch]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="border border-terminal-border bg-[#0a0a0a] absolute bottom-full left-0 right-0 mb-1 flex flex-col z-50"
      style={{ height: "340px" }}
    >
      {/* Search bar */}
      <div className="p-2 border-b border-terminal-border flex items-center gap-2 shrink-0">
        <input
          ref={inputRef}
          className="input flex-1 text-sm"
          placeholder="szukaj GIFów…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          onClick={onClose}
          className="text-terminal-dim hover:text-terminal-fg px-1 text-sm"
        >
          ✕
        </button>
      </div>

      {/* Results grid */}
      <div className="flex-1 min-h-0 overflow-y-auto p-1">
        {loading && results.length === 0 && (
          <div className="text-center text-terminal-dim text-xs py-8">
            ładowanie…
          </div>
        )}
        {error && (
          <div className="text-center text-red-400 text-xs py-8">{error}</div>
        )}
        {!loading && !error && results.length === 0 && (
          <div className="text-center text-terminal-dim text-xs py-8">
            brak wyników
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
          {results.map((gif) => (
            <button
              key={gif.id}
              type="button"
              className="border border-transparent hover:border-terminal-accent overflow-hidden cursor-pointer bg-transparent p-0"
              onClick={() => onSelect(gif.url)}
              title={gif.title}
            >
              <img
                src={gif.previewUrl}
                alt={gif.title}
                className="w-full h-24 object-cover"
                loading="lazy"
              />
            </button>
          ))}
        </div>
      </div>

      {/* GIPHY attribution (required by ToS) */}
      <div className="text-[9px] text-terminal-dim text-center py-1 border-t border-terminal-border shrink-0">
        powered by GIPHY
      </div>
    </div>
  );
}
