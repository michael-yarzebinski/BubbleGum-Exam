"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const userStorageKey = "briefly-user-id";

export default function SettingsPage() {
  const [userId, setUserId] = useState("");
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [speakLike, setSpeakLike] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const savedId = localStorage.getItem(userStorageKey) ?? "";
    setUserId(savedId);
    if (!savedId) {
      setReady(true);
      return;
    }
    void fetch(`/api/users?id=${encodeURIComponent(savedId)}`)
      .then(async (response) => {
        const body = (await response.json()) as {
          user?: { name: string; speakLike: string | null };
          error?: string;
        };
        if (!response.ok || !body.user) {
          setError(body.error ?? "Could not load settings.");
          setReady(true);
          return;
        }
        setName(body.user.name);
        setSpeakLike(body.user.speakLike ?? "");
        setReady(true);
      })
      .catch(() => {
        setError("Could not load settings.");
        setReady(true);
      });
  }, []);

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setError("");
    const response = await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, name, speakLike }),
    });
    const body = (await response.json()) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(body.error ?? "Could not save settings.");
      return;
    }
    setSaved(true);
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex h-14 items-center justify-between border-b border-border/80 px-4">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
            B
          </span>
          <span className="text-sm font-semibold">Briefly</span>
        </Link>
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">
          Back to chat
        </Link>
      </header>
      <main className="mx-auto w-full max-w-lg flex-1 px-5 py-10">
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        {!ready ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading…</p>
        ) : !userId ? (
          <p className="mt-6 text-sm text-muted-foreground">
            Choose a name on the chat page first.
          </p>
        ) : (
          <form className="mt-8 space-y-6" onSubmit={(event) => void onSave(event)}>
            <label className="block text-sm">
              <span className="font-medium">Name</span>
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setSaved(false);
                }}
                className="field mt-2"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium">Speak to me like</span>
              <textarea
                value={speakLike}
                onChange={(event) => {
                  setSpeakLike(event.target.value);
                  setSaved(false);
                }}
                rows={3}
                placeholder="Speak to me like I'm a Roman warrior"
                className="field mt-2 resize-none"
              />
              <span className="mt-2 block text-xs text-muted-foreground">
                Briefly uses this in every website and Teams reply. Leave it blank for the usual voice.
              </span>
            </label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {saved && <p className="text-sm text-muted-foreground">Saved.</p>}
            <Button type="submit" disabled={saving || name.trim() === ""}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
