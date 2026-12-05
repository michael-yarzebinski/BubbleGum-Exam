"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type DraftSheet = {
  name: string;
  columns: string[];
  rows: string[][];
};

type FileDetail = {
  id: string;
  filename: string;
  updatedAt: string;
  description: string | null;
  sheets: DraftSheet[];
};

export type SavedFile = {
  id: string;
  filename: string;
  updatedAt: string;
  description: string | null;
};

export function FileDialog({
  userId,
  fileId,
  mode,
  onClose,
  onSaved,
}: {
  userId: string;
  fileId: string;
  mode: "view" | "edit";
  onClose: () => void;
  onSaved: (file: SavedFile) => void;
}) {
  const [filename, setFilename] = useState("");
  const [sheets, setSheets] = useState<DraftSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const editing = mode === "edit";
  const sheet = sheets[sheetIndex];

  useEffect(() => {
    let ignore = false;
    void fetch(`/api/sheet?userId=${encodeURIComponent(userId)}&id=${encodeURIComponent(fileId)}`)
      .then(async (response) => {
        const body = (await response.json()) as FileDetail & { error?: string };
        if (ignore) return;
        if (!response.ok) {
          setError(body.error ?? "Could not open that file.");
          setLoading(false);
          return;
        }
        setFilename(body.filename);
        setSheets(body.sheets);
        setSheetIndex(0);
        setLoading(false);
      })
      .catch(() => {
        if (ignore) return;
        setError("Could not open that file.");
        setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [fileId, userId]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function updateSheet(next: DraftSheet) {
    setSheets((current) => current.map((item, index) => (index === sheetIndex ? next : item)));
  }

  async function onSave() {
    setSaving(true);
    setError("");
    const response = await fetch("/api/sheet", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, id: fileId, filename, sheets }),
    });
    const body = (await response.json()) as SavedFile & { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(body.error ?? "Could not save that file.");
      return;
    }
    onSaved(body);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "Edit file" : "View file"}
        className="flex max-h-[85vh] w-full max-w-5xl flex-col rounded-2xl border border-border bg-card shadow-2xl shadow-black/50"
      >
        <div className="flex items-center gap-3 border-b border-border/80 px-4 py-3">
          {editing ? (
            <input
              value={filename}
              onChange={(event) => setFilename(event.target.value)}
              aria-label="File name"
              className="field min-w-0 flex-1"
            />
          ) : (
            <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{filename || "File"}</h2>
          )}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="icon-btn"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
          {loading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {sheet && sheets.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {sheets.map((item, index) => (
                <button
                  key={`${item.name}-${index}`}
                  type="button"
                  onClick={() => setSheetIndex(index)}
                  className={
                    index === sheetIndex
                      ? "rounded-md bg-primary/15 px-2 py-1 text-xs font-medium text-foreground"
                      : "rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
                  }
                >
                  {item.name || `Sheet ${index + 1}`}
                </button>
              ))}
            </div>
          )}
          {sheet && sheets.length === 1 && (
            <p className="text-xs text-muted-foreground">{sheet.name}</p>
          )}
          {sheet && (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b border-border/80">
                    {editing && <th className="w-8" />}
                    {sheet.columns.map((column, columnIndex) => (
                      <th key={columnIndex} className="px-1 py-1 font-medium">
                        {editing ? (
                          <input
                            value={column}
                            aria-label={`Column ${columnIndex + 1}`}
                            onChange={(event) =>
                              updateSheet({
                                ...sheet,
                                columns: sheet.columns.map((item, index) =>
                                  index === columnIndex ? event.target.value : item,
                                ),
                              })
                            }
                            className="field min-w-28 px-1.5 py-1 font-medium"
                          />
                        ) : (
                          column
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-b border-border/60">
                      {editing && (
                        <td className="px-1 py-1">
                          <button
                            type="button"
                            aria-label={`Delete row ${rowIndex + 1}`}
                            onClick={() =>
                              updateSheet({
                                ...sheet,
                                rows: sheet.rows.filter((_, index) => index !== rowIndex),
                              })
                            }
                            className="danger-icon"
                          >
                            <X className="size-3" />
                          </button>
                        </td>
                      )}
                      {sheet.columns.map((_, columnIndex) => (
                        <td key={columnIndex} className="px-1 py-1">
                          {editing ? (
                            <input
                              value={row[columnIndex] ?? ""}
                              aria-label={`Row ${rowIndex + 1}, ${sheet.columns[columnIndex] || `column ${columnIndex + 1}`}`}
                              onChange={(event) =>
                                updateSheet({
                                  ...sheet,
                                  rows: sheet.rows.map((item, index) =>
                                    index === rowIndex
                                      ? item.map((cell, cellIndex) =>
                                          cellIndex === columnIndex ? event.target.value : cell,
                                        )
                                      : item,
                                  ),
                                })
                              }
                              className="field min-w-28 px-1.5 py-1"
                            />
                          ) : (
                            row[columnIndex]
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {editing && sheet && (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                updateSheet({
                  ...sheet,
                  rows: [...sheet.rows, sheet.columns.map(() => "")],
                })
              }
            >
              Add row
            </Button>
          )}
        </div>
        {editing && (
          <div className="flex justify-end gap-2 border-t border-border/80 px-4 py-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void onSave()} disabled={saving || filename.trim() === ""}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
